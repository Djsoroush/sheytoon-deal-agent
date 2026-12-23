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
