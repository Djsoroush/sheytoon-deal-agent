import { test } from "node:test";
import assert from "node:assert/strict";
import { startBot, person, FORUM, OWNER } from "./fakes.js";

const NIGHT = "2026-12-23T08:00:00Z"; // 3 AM in Montreal
const MORNING = "2026-12-23T13:05:00Z"; // 8:05 AM in Montreal
const deals = (n, title = "Costco deal") => Array.from({ length: n }, (_, i) => ({ id: "d" + i, title: `${title} ${i}` }));

// ------------------------------------------------------------------ price
const PRICES = [
  ["Save $100 on this TV, now $499", "$499"],
  ["TV was $899 now $599", "$599"],
  ["$20 off $100", ""],
  ["Tires $150 off a set of 4", ""],
  ["$50 gift card for $40", "$40"],
  ["iPhone 17 $0 down, $45/month", "$45/month"],
  ["Office chair 129.99$", "129.99$"],
  ["Sofa 1 299,99 $", "1 299,99 $"],
  ["Mattress $1 299", ""],
  ["Laptop $1,299.99", "$1,299.99"],
  ["iPhone 15 $999", "$999"],
  ["Sonos ARC or Sub (Gen 3) Black - Clearance $499.97!", "$499.97"],
  ["Ecoflow Delta 3 Plus portable power station - $650 + tax", "$650"],
  ["Inline Skates - $90 (reg. $140)", "$90"],
  ["(Reg. $140) Inline Skates $90", "$90"],
  ["Baseball Bat - $199.97 (reg $469.99) YMMV", "$199.97"],
  ["SSD - 4TB for $293 (Buy 2 to get the deal) + 5% Cashback", "$293"],
  ["Watch 8 Sign Up For July 9th Get $100 Voucher (NO CODE REQUEST)", ""],
  ["Deposit bonuses (up to $10k) + Referral bonus up to $3k + $200", ""],
  ["Visa offers: 45k-60k points, FYF, $3000-$5000 MSR in 4 months", ""],
  ["Win-back: $20 - 30GB + Unlimited Calling", "$20"],
  ["Yearly Plan - $12.99USD *NEW CODE*", "$12.99USD"],
  ["Jackets $50-$80", "$50-$80"],
  ["Free coffee", ""],
];
for (const [title, price] of PRICES) {
  test(`price of "${title}" is ${price || "not shown"}`, async () => {
    const bot = startBot({ users: { 2: person({ keywords: [title.split(" ").find((w) => /^[a-z]{3,}$/i.test(w)) || title], exclude: [] }) } });
    bot.feed = [{ id: "a", title }];
    await bot.minute();
    const [card] = bot.sentTo(2);
    assert.ok(card, "the deal was sent");
    assert.equal((card.text.match(/💰 <b>(.*)<\/b>/) || ["", ""])[1], price);
  });
}

// ------------------------------------------------------------------ matching
const MATCHES = [
  ["towel", "Bath towels", true], ["run", "Running shoes", true], ["battery", "AA Batteries", true], ["knife", "Kitchen Knives", true],
  ["hoodie", "Nike hoodies", true], ["hoodies", "Nike hoodie", true], ["cookie", "Cookies 2 for 1", true], ["movie", "4K movies", true],
  ["glove", "Winter gloves", true], ["stove", "Camping stoves", true], ["speed", "Speeds", true], ["lens", "Camera lenses", true],
  ["shoe", "Shoes", true], ["tv", "TVs on sale", true], ["game", "Gaming chair", true], ["glasses", "Glass", true],
  ["ps5", "Sony PS 5 console", true], ["airpods", "Air Pods Pro", true], ["best buy", "BestBuy TV", true], ["tele", "Télé 55 pouces", true],
  ["news", "New laptop", false], ["bed", "Bedding set", false], ["art", "Smart TV", false], ["tv", "T shirt V neck", false],
  ["free", "Laptop with free shipping", false], ["free", "Free coffee, free shipping", true], ["free shipping", "Free shipping at Nike", true],
  ["red dead", "Red Dead Redemption 2", true], ["dead sea", "Dead Sea salt", true],
  ["nike", "[Dead] Nike shoes", false], ["nike", "DEAD: Nike shoes", false], ["nike", "Nike shoes - dead", false], ["nike", "[Expired] Nike shoes", false],
];
for (const [interest, title, expected] of MATCHES) {
  test(`"${interest}" ${expected ? "finds" : "ignores"} "${title}"`, async () => {
    const bot = startBot({ users: { 2: person({ keywords: [interest] }) } });
    bot.feed = [{ id: "a", title }];
    await bot.minute();
    assert.equal(bot.deals(2).length, expected ? 1 : 0);
  });
}

test("special characters in titles are shown correctly", async () => {
  const bot = startBot({ users: { 2: person() } });
  bot.feed = [{ id: "a", raw: "<![CDATA[Costco &#x27;Best&#x27; &#128293; caf&eacute;&nbsp;A &amp; B]]>" }];
  await bot.minute();
  assert.deepEqual(bot.deals(2), ["Costco 'Best' 🔥 café A &amp; B"]);
});

// ------------------------------------------------------------------ sending
test("a deal is sent once", async () => {
  const bot = startBot({ users: { 2: person() } });
  bot.feed = deals(1);
  await bot.minute(); await bot.minute();
  assert.equal(bot.deals(2).length, 1);
});

test("a new feed is remembered, not sent", async () => {
  const bot = startBot({ users: { 2: person() }, kv: { state: { seen: [], feeds: [], version: 2 } } });
  bot.feed = deals(3);
  await bot.minute();
  assert.equal(bot.deals(2).length, 0);
});

for (const [name, answer] of [["is busy", { ok: false, error_code: 429 }], ["is offline", null]]) {
  test(`when Telegram ${name}, the deal is sent a minute later`, async () => {
    const bot = startBot({ users: { 2: person() } });
    bot.feed = deals(1);
    bot.telegram = () => { if (answer) return answer; throw new Error("offline"); };
    await bot.minute();
    assert.equal(bot.deals(2).length, 0);
    bot.telegram = () => ({ ok: true });
    await bot.minute(); await bot.minute();
    assert.equal(bot.deals(2).length, 1);
    assert.equal(bot.stored("q:2"), null);
  });
}

test("a message Telegram can never accept is dropped, and the next ones still arrive", async () => {
  const bot = startBot({ users: { 2: person() } });
  bot.feed = deals(3);
  bot.telegram = (m) => (/deal 1/.test(m.text) ? { ok: false, error_code: 400 } : { ok: true });
  await bot.minute();
  assert.deepEqual(bot.deals(2), ["Costco deal 0", "Costco deal 2"]);
  assert.equal(bot.stored("q:2"), null);
});

test("someone who blocked the bot is paused, and others still get their deals", async () => {
  const bot = startBot({ users: { 2: person(), 3: person() } });
  bot.feed = deals(2);
  bot.telegram = (m) => (String(m.chat_id) === "2" ? { ok: false, error_code: 403 } : { ok: true });
  await bot.minute();
  assert.equal(bot.stored("u:2").status, "stopped");
  assert.equal(bot.deals(3).length, 2);
});

test("a deal without a link is still a valid message", async () => {
  const bot = startBot({ users: { 2: person() } });
  bot.feed = [{ id: "a", title: "Costco", link: "" }];
  await bot.minute();
  assert.equal(bot.sentTo(2)[0].reply_markup, undefined);
});

// ------------------------------------------------------------------ quiet hours
test("deals wait during quiet hours and arrive as a morning summary", async () => {
  const bot = startBot({ users: { 2: person() }, time: NIGHT });
  bot.feed = deals(2);
  await bot.minute();
  assert.equal(bot.sentTo(2).length, 0);
  bot.at(MORNING); await bot.minute();
  assert.match(bot.sentTo(2)[0].text, /Good morning.*<b>2<\/b> deals/);
  assert.equal(bot.deals(2).length, 2);
  assert.equal(bot.stored("q:2"), null);
});

for (const how of ["/quiet off", "/quiet 5 2", "button"]) {
  test(`changing quiet hours at night (${how}) sends the waiting deals within a minute`, async () => {
    const bot = startBot({ users: { 2: person() }, time: NIGHT });
    bot.feed = deals(1);
    await bot.minute();
    await (how === "button" ? bot.taps(2, "qtoggle") : bot.says(2, how));
    await bot.minute();
    assert.equal(bot.deals(2).length, 1);
  });
}

test("pausing at night: resuming soon sends waiting deals, resuming days later does not", async () => {
  for (const [resume, expected] of [["2026-12-23T15:00:00Z", 1], ["2026-12-27T15:00:00Z", 0]]) {
    const bot = startBot({ users: { 2: person() }, time: NIGHT });
    bot.feed = deals(1);
    await bot.minute();
    await bot.says(2, "/stop");
    bot.at(resume); await bot.says(2, "/start"); await bot.minute();
    assert.equal(bot.deals(2).length, expected);
    assert.equal(bot.stored("q:2"), null);
  }
});

test("long summaries for many users stay under 50 requests per run and nothing is lost", async () => {
  const ids = [2, 3, 4, 5, 6, 7, 8];
  const bot = startBot({ users: Object.fromEntries(ids.map((id) => [id, person()])), time: NIGHT });
  bot.feed = deals(15);
  await bot.minute();
  bot.at(MORNING);
  for (let i = 0; i < 5; i++) { await bot.minute(); assert.ok(bot.requests <= 50, `${bot.requests} requests`); }
  for (const id of ids) {
    assert.equal(new Set(bot.deals(id)).size, 15);
    assert.equal(bot.sentTo(id).length, 16); // one header + 15 deals, no repeats
  }
});

test("quiet hours are read correctly", async () => {
  const bot = startBot({ users: { 2: person() } });
  for (const [text, start, end] of [["/quiet 22 7", 22, 7], ["/quiet 23:00-8:00", 23, 8], ["/quiet 1:00 9:00", 1, 9]]) {
    await bot.says(2, text);
    assert.deepEqual(bot.stored("u:2").quiet, { on: true, start, end });
  }
  for (const text of ["/quiet 22:30 7", "/quiet 25 7", "/quiet 8 8", "/quiet maybe"]) {
    await bot.says(2, text);
    assert.deepEqual(bot.stored("u:2").quiet, { on: true, start: 1, end: 9 }, text);
  }
});

// ------------------------------------------------------------------ deleting data
test("delete my data erases everything, also waiting deals and the old backup", async () => {
  const bot = startBot({ users: { 2: person() }, kv: { users: { 2: person(), 3: person() } }, time: NIGHT });
  bot.feed = deals(1);
  await bot.minute();
  assert.ok(bot.stored("q:2"));
  await bot.taps(2, "delyes");
  assert.deepEqual(bot.keys().filter((k) => k.endsWith(":2")), []);
  assert.deepEqual(bot.stored("ids"), [OWNER]);
  assert.deepEqual(Object.keys(bot.stored("users")), ["3"]);
});

test("removing a user erases their waiting deals too", async () => {
  const bot = startBot({ users: { 2: person() }, time: NIGHT });
  bot.feed = deals(1);
  await bot.minute();
  await bot.says(OWNER, "/kick_2");
  assert.deepEqual(bot.keys().filter((k) => k.endsWith(":2")), []);
});

test("someone waiting for approval can delete their data", async () => {
  const bot = startBot({ users: { 2: person({ status: "pending" }) } });
  await bot.says(2, "/deleteme");
  assert.match(bot.sentTo(2)[0].text, /Delete all your data/);
  await bot.taps(2, "delyes");
  assert.equal(bot.stored("u:2"), null);
});

test("someone who was denied can delete their data, but not ask again", async () => {
  const bot = startBot({ users: { 2: person({ status: "denied" }) } });
  await bot.taps(2, "delyes");
  assert.ok(!JSON.stringify(bot.stored("u:2")).includes("Alex"));
  await bot.says(2, "/start");
  assert.equal(bot.sentTo(OWNER).length, 0);
});

test("waiting deals of people who are gone are cleaned up", async () => {
  const bot = startBot({ kv: { "q:99": [{ title: "old" }] } });
  await bot.minute();
  assert.equal(bot.stored("q:99"), null);
});

// ------------------------------------------------------------------ interests
test("a double tap on ❌ removes only one interest", async () => {
  const bot = startBot({ users: { 2: person({ keywords: ["sony", "lego", "nike"] }) } });
  await bot.says(2, "/list");
  const button = bot.sentTo(2)[0].reply_markup.inline_keyboard[0][0].callback_data;
  await bot.taps(2, button); await bot.taps(2, button);
  assert.deepEqual(bot.stored("u:2").keywords, ["lego", "nike"]);
  await bot.taps(2, "rm:0"); // a button from before the update
  assert.deepEqual(bot.stored("u:2").keywords, ["lego", "nike"]);
});

test("adding interests skips repeats and words that could never match", async () => {
  const bot = startBot({ users: { 2: person({ keywords: [] }) } });
  await bot.says(2, "ps5, PS5, !!!, lego");
  assert.deepEqual(bot.stored("u:2").keywords, ["ps5", "lego"]);
  await bot.says(2, "x".repeat(41));
  assert.match(bot.sentTo(2).at(-1).text, /up to 40 characters/);
});

test("very long lists still fit in one Telegram message", async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => String(i).padEnd(40, "x"));
  const bot = startBot({ users: { 2: person({ keywords: many(200), exclude: many(100) }) } });
  await bot.says(2, "/list");
  assert.ok(bot.sentTo(2)[0].text.length <= 4096);
  await bot.says(2, "one more");
  assert.equal(bot.stored("u:2").keywords.length, 200);
});

test("two people changing things at the same moment don't undo each other", async () => {
  const bot = startBot({ users: { 2: person(), 3: person() }, kvDelay: 5 });
  await Promise.all([bot.taps(2, "delyes"), bot.says(3, "/block refurbished")]);
  assert.equal(bot.stored("u:2"), null);
  assert.ok(bot.stored("u:3").exclude.includes("refurbished"));
});

test("a refused storage write is tried again", async () => {
  const bot = startBot({ users: { 2: person() } });
  bot.failPuts = 1;
  await bot.says(2, "/block refurbished");
  assert.ok(bot.stored("u:2").exclude.includes("refurbished"));
});

// ------------------------------------------------------------------ joining and safety
test("joining: request, approval, first alert", async () => {
  const bot = startBot();
  await bot.says(5, "hello");
  assert.equal(bot.sentTo(5).length, 0);
  await bot.says(5, "/start");
  assert.match(bot.sentTo(OWNER)[0].text, /New join request/);
  await bot.taps(5, "ap:5"); // only the owner can approve
  assert.equal(bot.stored("u:5").status, "pending");
  await bot.taps(OWNER, "ap:5");
  bot.feed = deals(1);
  await bot.minute();
  assert.equal(bot.deals(5).length, 1);
});

test("requests that are not from Telegram are refused, and setup connects the bot to its own address", async () => {
  const bot = startBot({ users: { 2: person() } });
  assert.equal((await bot.post({ message: {} }, "wrong")).status, 403);
  assert.equal(bot.messages.length, 0);
  assert.match(await (await bot.open("/setup")).text(), /✅ Connected/);
  assert.equal(bot.messages.find((m) => m.method === "setWebhook").url, "https://bot.example/telegram");
});

test("a lost connection is reported to the owner once a day", async () => {
  const bot = startBot({ users: { 2: person() } });
  let url = "";
  bot.telegram = (m) => (m.method === "getWebhookInfo" ? { ok: true, result: { url } } : { ok: true });
  await bot.minute(); await bot.minute();
  assert.equal(bot.sentTo(OWNER).filter((m) => /can't hear/.test(m.text)).length, 1);
  assert.equal(bot.sentTo(2).length, 0);
  url = "https://bot.example/telegram";
  bot.at("2026-12-24T18:00:00Z"); await bot.minute();
  assert.equal(bot.sentTo(OWNER).length, 1);
});

test("when RedFlagDeals can't be read, the test search says so", async () => {
  const bot = startBot({ users: { 2: person() } });
  bot.feed = "down";
  await bot.says(2, "/test costco");
  assert.match(bot.sentTo(2)[0].text, /couldn't read RedFlagDeals/);
});

// ------------------------------------------------------------------ upgrade from the old storage
test("upgrade keeps every user, their settings and last night's deals, and drops old stuck ones", async () => {
  const now = Date.parse(MORNING);
  const old = { 1: person({ name: "Owner" }), 2: person({ keywords: ["lego"] }), 3: person({ status: "stopped", quiet: { on: false, start: 23, end: 8 } }) };
  const waiting = (title, hoursAgo) => ({ id: title, title, link: "https://example.com", kind: "hot", time: now - hoursAgo * 3600e3 });
  const bot = startBot({ upgraded: false, time: MORNING, kv: {
    users: old, state: { seen: ["d0"], feeds: [FORUM] },
    "q:2": [waiting("Old lego", 200), waiting("Lego last night", 5)], "q:99": [waiting("gone", 5)],
  } });
  await bot.says(2, "/block refurbished"); // a message that arrives just before the upgrade
  bot.feed = deals(1); // already seen
  await bot.minute();
  assert.deepEqual(bot.stored("ids").sort(), ["1", "2", "3"]);
  assert.deepEqual(bot.stored("u:3"), old[3]);
  assert.deepEqual(bot.stored("u:2").keywords, ["lego"]);
  assert.ok(bot.stored("u:2").exclude.includes("refurbished"));
  assert.deepEqual(bot.deals(2), ["Lego last night"]);
  assert.equal(bot.deals(1).length, 0);
  assert.equal(bot.stored("q:99"), null);
});

test("a brand-new copy starts with the owner", async () => {
  const bot = startBot({ upgraded: false });
  await bot.minute();
  await bot.says(5, "/start");
  await bot.taps(OWNER, "ap:5");
  bot.feed = deals(1);
  await bot.minute(); // first read of a feed is only remembered
  bot.feed = [{ id: "new", title: "Costco new" }];
  await bot.minute();
  assert.deepEqual(bot.deals(5), ["Costco new"]);
  assert.deepEqual(bot.deals(OWNER), ["Costco new"]);
});

// ------------------------------------------------------------------ budgets
const BUDGETS = [
  // what the user typed, deal title, sent?, with a note?
  ["airpods under 150", "[Costco] AirPods 4 $149.99", true, false],
  ["airpods under 150", "[Costco] AirPods 4 $150", true, false],
  ["airpods under 150", "[Costco] AirPods Pro $199.99", false],
  ["airpods under 150", "AirPods Pro save $100, now $199", false],
  ["airpods under 150", "AirPods Pro $199 + $20 shipping", false],
  ["airpods under 150", "AirPods Pro $199 ($5 shipping)", false],
  ["airpods under 150", "AirPods Pro, great price", true, true],
  ["airpods under 150", "AirPods Pro $120 USD", true, true],
  ["airpods under 150", "AirPods Pro US$120", true, true],
  ["airpods $80-$150", "AirPods $59", false],
  ["airpods 80-150", "AirPods $99", true, false],
  ["airpods 80 to 150", "AirPods $151", false],
  ["laptop under 1,200", "Laptop $1,199.99", true, false],
  ["laptop under 1.2k", "Laptop $1,299.99", false],
  ["laptop <1200", "Laptop 1 299,99 $", false],
  ["jacket up to 60", "Jackets $50-$80", true, false],
  ["ps5 under 500", "PlayStation 5 console $649", false],
];
for (const [typed, title, sent, note = false] of BUDGETS) {
  test(`"${typed}" ${sent ? "gets" : "skips"} "${title}"${note ? " with a note" : ""}`, async () => {
    const bot = startBot({ users: { 2: person({ keywords: [] }) } });
    await bot.says(2, typed);
    bot.messages = [];
    bot.feed = [{ id: "a", title }];
    await bot.minute();
    assert.equal(bot.deals(2).length, sent ? 1 : 0);
    if (sent) assert.equal(bot.sentTo(2)[0].text.includes("Your budget for"), note);
  });
}

test("typing a budget saves the word without the budget", async () => {
  const bot = startBot({ users: { 2: person({ keywords: ["nike"] }) } });
  await bot.says(2, "Airpods under 1,150, nike 50-80, lego");
  assert.deepEqual(bot.stored("u:2").keywords, ["nike", "airpods", "lego"]);
  assert.deepEqual(bot.stored("u:2").limits, { airpods: { max: 1150 }, nike: { min: 50, max: 80 } });
  await bot.says(2, "airpods any price");
  assert.deepEqual(bot.stored("u:2").limits, { nike: { min: 50, max: 80 } });
});

test("model numbers, sizes and brand names are not budgets", async () => {
  const bot = startBot({ users: { 2: person({ keywords: [] }) } });
  const typed = ["iphone 15-17", "shoes 8-10", "nike under armour", "playstation 5", "windows 11"];
  for (const w of typed) await bot.says(2, w);
  assert.deepEqual(bot.stored("u:2").keywords, typed);
  assert.deepEqual(bot.stored("u:2").limits || {}, {});
});

test("a budget without a product is not saved as an interest", async () => {
  const bot = startBot({ users: { 2: person({ keywords: [] }) } });
  await bot.says(2, "under 150");
  assert.deepEqual(bot.stored("u:2").keywords, []);
});

test("a budget wins over a store the user follows", async () => {
  const bot = startBot({ users: { 2: person({ keywords: ["amazon", "airpods"], limits: { airpods: { max: 150 } } }) } });
  bot.feed = [{ id: "a", title: "[Amazon] AirPods $199" }, { id: "b", title: "[Amazon] Towels $19" }];
  await bot.minute();
  assert.deepEqual(bot.deals(2), ["Towels $19"]);
});

test("an interest without a budget works as before, whatever its name", async () => {
  const bot = startBot({ users: { 2: person({ keywords: ["constructor"], limits: {} }) } });
  bot.feed = [{ id: "a", title: "Constructor set $900" }];
  await bot.minute();
  assert.equal(bot.deals(2).length, 1);
});

test("the main menu has a Budgets button, and a budget can be set and removed with taps", async () => {
  const bot = startBot({ users: { 2: person({ keywords: ["airpods"] }) } });
  const buttons = (m) => m.reply_markup.inline_keyboard.flat();
  const last = () => bot.messages.filter((m) => m.method === "editMessageText").at(-1);
  await bot.says(2, "/menu");
  const open = buttons(bot.sentTo(2)[0]).find((b) => /Budgets/.test(b.text));
  await bot.taps(2, open.callback_data);
  await bot.taps(2, buttons(last()).find((b) => /airpods/.test(b.text)).callback_data);
  const options = buttons(last());
  await bot.taps(2, options.find((b) => b.text === "$150").callback_data);
  assert.deepEqual(bot.stored("u:2").limits, { airpods: { max: 150 } });
  assert.match(JSON.stringify(last()), /airpods · up to \$150/);
  await bot.taps(2, options.find((b) => /Any price/.test(b.text)).callback_data);
  assert.deepEqual(bot.stored("u:2").limits, {});
});

test("another amount can be typed as an answer", async () => {
  const bot = startBot({ users: { 2: person({ keywords: ["m&m's"] }) } });
  await bot.says(2, "/budget");
  await bot.taps(2, bot.sentTo(2)[0].reply_markup.inline_keyboard[0][0].callback_data.replace("bd:", "bt:"));
  const question = { text: bot.sentTo(2).at(-1).text.replace("&amp;", "&") };
  await bot.says(2, "cheap", question);
  assert.equal(bot.stored("u:2").limits, undefined);
  await bot.says(2, "$12.50", question);
  assert.deepEqual(bot.stored("u:2").limits, { "m&m's": { max: 12.5 } });
  assert.deepEqual(bot.stored("u:2").keywords, ["m&m's"]);
});

test("deals without a clear price can be skipped", async () => {
  const bot = startBot({ users: { 2: person({ keywords: ["airpods", "lego"], limits: { airpods: { max: 150 } } }) } });
  await bot.taps(2, "bnp");
  bot.feed = [{ id: "a", title: "AirPods sale" }, { id: "b", title: "Lego sale" }];
  await bot.minute();
  assert.deepEqual(bot.deals(2), ["Lego sale"]);
  await bot.taps(2, "bnp");
  assert.equal(bot.stored("u:2").noPrice, "send");
});

test("the note stays on a deal held during quiet hours", async () => {
  const bot = startBot({ time: NIGHT, users: { 2: person({ keywords: ["airpods"], limits: { airpods: { max: 150 } } }) } });
  bot.feed = [{ id: "a", title: "AirPods sale" }];
  await bot.minute();
  assert.equal(bot.sentTo(2).length, 0);
  assert.match(bot.stored("q:2")[0].note, /up to \$150/);
});

test("removing an interest removes its budget", async () => {
  const user = () => person({ keywords: ["airpods"], limits: { airpods: { max: 150 } } });
  const bot = startBot({ users: { 2: user(), 3: user() } });
  await bot.says(2, "/remove airpods");
  await bot.says(3, "/list");
  await bot.taps(3, bot.sentTo(3)[0].reply_markup.inline_keyboard[0][0].callback_data);
  for (const id of [2, 3]) { assert.deepEqual(bot.stored("u:" + id).keywords, []); assert.deepEqual(bot.stored("u:" + id).limits, {}); }
});

test("/test accepts a budget and does not save it", async () => {
  const bot = startBot({ users: { 2: person({ keywords: ["costco"] }) } });
  bot.feed = [{ id: "a", title: "AirPods $99" }, { id: "b", title: "AirPods Max $599" }];
  await bot.says(2, "/test airpods under 150");
  assert.deepEqual(bot.deals(2), ["AirPods $99"]);
  assert.equal(bot.stored("u:2").limits, undefined);
});

test("the longest list and budget screen fit in one Telegram message", async () => {
  const keywords = Array.from({ length: 100 }, (_, i) => ("&".repeat(1) + "w".repeat(36) + i).slice(0, 40));
  const limits = Object.fromEntries(keywords.map((w) => [w, { min: 100000, max: 900000 }]));
  const bot = startBot({ users: { 2: person({ keywords, limits, exclude: Array.from({ length: 50 }, (_, i) => "x".repeat(37) + i) }) } });
  await bot.says(2, "/list");
  await bot.says(2, "/budget");
  for (const m of bot.sentTo(2)) assert.ok(m.text.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").length <= 4096);
});

// ------------------------------------------------------------------ same product, other name
const NAMES = [
  ["ps5", "PlayStation 5 Slim", true], ["playstation 5", "PS5 Slim", true], ["ps 5 controller", "PlayStation 5 DualSense Controllers", false],
  ["ps5 controller", "PlayStation 5 Controllers", true], ["ps5", "PlayStation 4", false], ["ps5", "PlayStation gift card", false],
  ["tv", "55 inch Television", true], ["fridge", "Samsung Refrigerators", true], ["cellphone", "Mobile phone plans", true],
  ["hard drive", "Seagate HDD 8TB", true], ["graphics card", "RTX GPU", true], ["bbq", "Weber Barbecues", true], ["couch", "Leather sofas", true],
  ["type c cable", "USB-C cables", true], ["electric bike", "E-Bike sale", true], ["ssd", "Hard drive", false], ["jewelry", "Jewellery sale", true],
];
for (const [word, title, sent] of NAMES) {
  test(`"${word}" ${sent ? "finds" : "does not find"} "${title}"`, async () => {
    const bot = startBot({ users: { 2: person({ keywords: [word] }) } });
    bot.feed = [{ id: "a", title }];
    await bot.minute();
    assert.equal(bot.deals(2).length, sent ? 1 : 0);
  });
}

test("an ignored word also covers the other names", async () => {
  const bot = startBot({ users: { 2: person({ keywords: ["costco"], exclude: ["tv"] }) } });
  bot.feed = [{ id: "a", title: "Costco television $300" }];
  await bot.minute();
  assert.equal(bot.deals(2).length, 0);
});

// ------------------------------------------------------------------ a photo for everyone
const HELLO = "🎄 Merry Christmas";
test("a photo from the owner is only previewed until the button is tapped", async () => {
  const bot = startBot({ users: { 2: person(), 3: person({ status: "stopped" }), 4: person({ status: "pending" }), 5: person({ status: "denied" }) } });
  await bot.sendsPhoto(OWNER, HELLO);
  assert.equal(bot.messages.length, 1);
  const [preview] = bot.photosTo(OWNER);
  assert.equal(preview.photo, "big"); assert.equal(preview.caption, HELLO);
  assert.match(preview.reply_markup.inline_keyboard[0][0].text, /everyone \(3\)/);
  await bot.tapsPhoto(OWNER, "news:0", HELLO);
  assert.equal(bot.photosTo(2)[0].caption, HELLO);
  assert.equal(bot.photosTo(2)[0].disable_notification, false);
  assert.equal(bot.photosTo(3)[0].disable_notification, true); // paused: no sound
  assert.equal(bot.photosTo(4).length + bot.photosTo(5).length, 0);
  assert.match(bot.sentTo(OWNER)[0].text, /3 of 3/);
});

test("only the owner can send a photo to everyone", async () => {
  const bot = startBot({ users: { 2: person(), 3: person() } });
  await bot.sendsPhoto(2, HELLO); await bot.tapsPhoto(2, "news:0", HELLO);
  assert.equal(bot.photosTo(2).length + bot.photosTo(3).length + bot.photosTo(OWNER).length, 0);
});

test("a double tap sends the photo once", async () => {
  const bot = startBot({ users: { 2: person() } });
  let edits = 0;
  bot.telegram = (m) => (m.method === "editMessageReplyMarkup" && ++edits > 1 ? { ok: false, error_code: 400, description: "message is not modified" } : { ok: true });
  await Promise.all([bot.tapsPhoto(OWNER, "news:0", HELLO), bot.tapsPhoto(OWNER, "news:0", HELLO)]);
  assert.equal(bot.photosTo(2).length, 1);
});

test("the photo is silent in quiet hours, and someone who blocked the bot is reported", async () => {
  const bot = startBot({ users: { 2: person(), 3: person({ name: "Sam" }) }, time: NIGHT });
  bot.telegram = (m) => (String(m.chat_id) === "3" ? { ok: false, error_code: 403 } : { ok: true });
  await bot.tapsPhoto(OWNER, "news:0", HELLO);
  assert.equal(bot.photosTo(2)[0].disable_notification, true);
  assert.match(bot.sentTo(OWNER)[0].text, /2 of 3[\s\S]*Sam \(blocked the bot\)/);
});

test("a long list is sent in parts, under 50 requests each, and everyone gets the photo once", async () => {
  const ids = Array.from({ length: 58 }, (_, i) => String(i + 2));
  const bot = startBot({ users: Object.fromEntries(ids.map((id) => [id, person()])) });
  await bot.tapsPhoto(OWNER, "news:0", HELLO);
  assert.ok(bot.requests <= 50);
  const next = bot.photosTo(OWNER).at(-1).reply_markup.inline_keyboard[0][0];
  assert.match(next.text, /next 19/);
  await bot.tapsPhoto(OWNER, next.callback_data, HELLO);
  for (const id of ids) assert.equal(bot.photosTo(id).length, 1);
});
