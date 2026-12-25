/**
 * Sheytoon Deal Agent - Cloudflare Worker
 *
 * HOW IT WORKS
 *  - fetch():     Telegram "rings the doorbell" (webhook) -> instant replies, buttons.
 *  - scheduled(): Cloudflare's timer wakes the bot every minute -> check deal feeds, send alerts.
 *
 * SETTINGS (Cloudflare dashboard -> your Worker -> Settings)
 *  - TELEGRAM_TOKEN : bot token from BotFather (keep it as a Secret)
 *  - OWNER_ID       : your Telegram chat ID (the owner / admin)
 *  - KV binding DB  : storage for users and seen deals
 *  - Cron trigger   : every minute
 *
 * ONE-TIME LINKS (open in a browser after deploying)
 *  - /setup    -> connects the bot to Telegram, sets the menu and the welcome card
 *
 * STORAGE (KV)
 *  - u:<id>   one user (name, status, interests, budgets, ignored words, quiet hours)
 *  - ids      list of user ids, so the timer can find everyone without a slow "list" call
 *  - q:<id>   deals waiting for a user (quiet hours, or Telegram refused the message)
 *  - state    seen deals, known feeds, and which users have a q:<id>
 */

const BOT_NAME = "Sheytoon Deal Agent";
const FEEDS = [
  { url: "https://forums.redflagdeals.com/feed/forum/9", kind: "hot" },       // RFD forum: Hot Deals
  { url: "https://www.redflagdeals.com/rss/deals.php?city=montreal&content_type=editorial", kind: "pick" }, // RFD editors' picks
];
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

// Popular interests shown as one-tap buttons: [emoji, label, keyword]
const PICKS = [
  ["🎧", "AirPods", "airpods"], ["📱", "iPhone", "iphone"],
  ["💻", "Laptop", "laptop"], ["🎮", "PS5", "ps5"],
  ["📺", "TV", "tv"], ["👟", "Nike", "nike"],
  ["🏃", "Running shoes", "running shoes"], ["🛒", "Costco", "costco"],
  ["🔵", "Best Buy", "best buy"], ["🏬", "Walmart", "walmart"],
  ["✈️", "Flights", "flight"], ["🎁", "Freebies", "free"],
];

// ---------------------------------------------------------------- texts

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------------------------------------------------------------- quiet hours
const TZ = "America/Toronto";
const QUIET_DEFAULT = { on: true, start: 23, end: 8 };
const QUIET_PRESETS = [[22, 7], [23, 8], [0, 9], [1, 10]];
const quietOf = (u) => u.quiet || QUIET_DEFAULT;
const hourNow = () => +new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date());
const dayNow = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const fmtH = (h) => `${String(h).padStart(2, "0")}:00`;
function inQuiet(u, h = hourNow()) {
  const q = quietOf(u);
  if (!q.on || q.start === q.end) return false;
  return q.start > q.end ? (h >= q.start || h < q.end) : (h >= q.start && h < q.end);
}
const quietLabel = (u) => { const q = quietOf(u); return q.on ? `${fmtH(q.start)} – ${fmtH(q.end)}` : "Off"; };

// Telegram refuses messages over 4096 characters, so long lists are shortened.
const SHOW_WORDS = 35, SHOW_IGNORED = 30;
const more = (list, shown, sep) => (list.length > shown ? `${sep}<i>…and ${list.length - shown} more</i>` : "");

const SHOW_BUTTONS = 30;
const ASK_BUDGET = "💰 Budget for "; // also used to recognise the reply

const T = {
  quiet: (u) => {
    const q = quietOf(u);
    return `🌙 <b>Quiet hours</b>\n\n` +
      (q.on ? `Now: <b>${fmtH(q.start)} – ${fmtH(q.end)}</b> (Montreal time)\n\nDuring these hours I won't send alerts. ` +
              `Deals I find are saved and sent as a ☀️ <b>summary</b> when quiet hours end.`
            : `Now: <b>Off</b> — I send alerts any time, day or night.`) +
      `\n\nPick new hours below, or type your own, e.g. <code>/quiet 22 7</code>`;
  },
  welcomeNew: (name) =>
    `👋 <b>Hey ${esc(name)}, welcome to ${BOT_NAME}!</b> 😎\n\n` +
    `I'm your personal <b>deal hunter</b> for Canada 🇨🇦\n` +
    `I watch <b>RedFlagDeals</b> 24/7 and ping you the <b>moment</b> a deal matches what <i>you</i> love.\n\n` +
    `✨ <b>How it works</b>\n` +
    `1️⃣  Pick your interests — AirPods, Nike, PS5, Costco…\n` +
    `2️⃣  I check new deals <b>every minute</b>\n` +
    `3️⃣  You get an instant alert with the link 🔥\n\n` +
    `🔐 <i>This bot is invite-only.</i> Your request was sent to the owner — ` +
    `I'll message you as soon as you're approved. ⏳`,
  stillPending: "⏳ <b>Almost there!</b>\nYour request is still waiting for the owner's approval. I'll message you the moment you're in. 🙌",
  approved: (name) =>
    `🎉 <b>You're in, ${esc(name)}!</b>\n\n` +
    `Let's set up your <b>deal radar</b> 📡\n` +
    `I've started you with <b>Amazon, Walmart, Best Buy and Costco</b> — remove any you don't want in 📋 <b>My interests</b>.\n\n` +
    `• Tap <b>⭐ Quick picks</b> to choose popular interests\n` +
    `• Or tap <b>➕ Add interest</b> and type anything — a product, brand or store\n\n` +
    `<i>Tip: you can also just send me a word, like</i> <code>sony</code>`,
  menu: (u) =>
    `😎 <b>${BOT_NAME}</b>\n\n` +
    `📡 Status: ${u.status === "stopped" ? "⏸ <b>Paused</b>" : "🟢 <b>Hunting deals</b>"}\n` +
    `🎯 Following: <b>${u.keywords.length}</b> interest${u.keywords.length === 1 ? "" : "s"}\n` +
    `💰 Budgets: <b>${budgetCount(u) || "none yet"}</b>\n` +
    `🌙 Quiet hours: <b>${quietLabel(u)}</b>\n\n` +
    `What would you like to do?`,
  picks: "⭐ <b>Quick picks</b>\nTap to turn interests <b>on ✅ / off</b>:",
  askAdd: "✍️ <b>Type what you want to follow</b>\nA product, brand or store — e.g. <code>ps5</code>, <code>nike</code>, <code>costco</code>\n\n💰 With a budget: <code>airpods under 150</code>",
  list: (u) =>
    `📋 <b>Your interests</b>\n` +
    (u.keywords.length ? u.keywords.slice(0, SHOW_WORDS).map((w) => `• ${esc(w)}${limitOf(u, w) ? " — " + limitLabel(u.limits[w]) : ""}`).join("\n") + more(u.keywords, SHOW_WORDS, "\n")
                       : "<i>None yet — add some to start getting alerts!</i>") +
    `\n\n🚫 <b>Ignored words:</b> ${u.exclude.length ? u.exclude.slice(0, SHOW_IGNORED).map(esc).join(", ") + more(u.exclude, SHOW_IGNORED, " ") : "<i>none</i>"}\n\n` +
    (u.keywords.length ? "<i>Tap ❌ to remove an interest, or send</i> <code>/remove word</code>" : ""),
  budgets: (u) =>
    `💰 <b>Your budgets</b>\n\n` +
    `Tap an interest to choose the most you want to pay, or type it, e.g. <code>airpods under 150</code> or <code>airpods 80-150</code>.\n\n` +
    `A budget always counts: a deal for that product outside your price is not sent, even if you also follow the store.\n\n` +
    `Many deal titles don't show a clear price. For products with a budget, I ` +
    (u.noPrice === "skip" ? `<b>skip</b> those deals.` : `<b>send them with a note</b>.`) +
    (u.keywords.length > SHOW_BUTTONS ? `\n\n<i>Only your first ${SHOW_BUTTONS} interests have a button. Type the budget for the others.</i>` : "") +
    (u.keywords.length ? "" : "\n\n<i>Add an interest first.</i>"),
  budget: (u, w) => `💰 <b>${esc(w)}</b>\n\nBudget now: <b>${limitLabel(limitOf(u, w))}</b>\n\nWhat is the most you want to pay?`,
  askBudget: (w) => `${ASK_BUDGET}${esc(w)}\n\nReply with the most you want to pay, e.g. <code>150</code>, or a range, e.g. <code>80-150</code>.`,
  help:
    `❓ <b>How to use ${BOT_NAME}</b>\n\n` +
    `<b>Buttons</b> — tap /menu anytime to open the main menu.\n\n` +
    `<b>Commands</b> (if you prefer typing)\n` +
    `/add <i>word</i> — follow an interest\n` +
    `/budget — set the most you want to pay (or type <code>airpods under 150</code>)\n` +
    `/remove <i>word</i> — stop following it\n` +
    `/list — your interests\n` +
    `/block <i>word</i> — ignore deals with this word\n` +
    `/unblock <i>word</i> — stop ignoring it\n` +
    `/test <i>word</i> — search current deals now\n` +
    `/stop · /start — pause or resume alerts\n` +
    `/quiet — set your quiet hours (e.g. <code>/quiet 23 8</code>, or <code>/quiet off</code>)\n` +
    `/deleteme — erase all your data\n\n` +
    `💡 <b>Tip:</b> deal titles use <b>brand and store names</b> — add those for more alerts (sony, asics, costco…).`,
  ownerHelp:
    `\n\n👑 <b>Owner</b>\n/users — everyone and their status\n/approve_ID · /deny_ID · /kick_ID\n📣 Send me a photo with a caption to share it with everyone`,
  feedDown: "⚠️ I couldn't read RedFlagDeals just now. Please try again in a few minutes.",
  disconnected: "⚠️ <b>I can't hear anyone.</b>\nDeal alerts still work, but Telegram isn't passing on messages or button taps. Open <code>/setup</code> on the Worker's address to connect me again.",
  confirmDelete: "⚠️ <b>Delete all your data?</b>\nThis removes your interests, waiting deals and your access to the bot.",
  deleted: `🗑 <b>All your data was deleted.</b>\nThanks for trying ${BOT_NAME}! Send /start anytime to come back. 👋`,
  deletedDenied: "🗑 <b>Your data was deleted.</b>\nI only keep your Telegram ID, so that a declined request isn't sent again.",
  privacy:
    `🔐 <b>Your privacy</b>\n\n` +
    `I only save:\n• your Telegram ID, name and @username\n• your interests, budgets, ignored words and quiet hours\n• deals waiting to be sent to you (24 hours at most)\n\n` +
    `No phone number, email or location. Only the bot owner can see the user list.\n` +
    `You can erase everything anytime with /deleteme.`,
};

// ---------------------------------------------------------------- keyboards

// Short id for a word. Buttons carry this instead of a position in the list, so a double tap
// (or a tap on an old message) can never remove a different interest.
function wordId(w) {
  let h = 2166136261;
  for (const c of w) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0;
  return h.toString(36);
}

const btn = (text, data) => ({ text, callback_data: data });
const BUDGETS = [25, 50, 100, 150, 200, 300, 500, 1000];
const KB = {
  quiet: (u) => {
    const q = quietOf(u);
    const rows = [];
    for (let i = 0; i < QUIET_PRESETS.length; i += 2) {
      rows.push(QUIET_PRESETS.slice(i, i + 2).map(([a, b], j) =>
        btn(`${q.on && q.start === a && q.end === b ? "✅ " : ""}${fmtH(a)}–${fmtH(b)}`, `qh:${i + j}`)));
    }
    rows.push([btn(q.on ? "🔔 Turn off (alerts 24/7)" : "🌙 Turn on", "qtoggle"), btn("⬅️ Menu", "menu")]);
    return { inline_keyboard: rows };
  },
  menu: (u) => ({
    inline_keyboard: [
      [btn("⭐ Quick picks", "picks"), btn("➕ Add interest", "add")],
      [btn("📋 My interests", "list"), btn("💰 Budgets", "budgets")],
      [btn("🧪 Test now", "test"), btn("❓ Help", "help")],
      [btn(u.status === "stopped" ? "▶️ Resume alerts" : "⏸ Pause alerts", "toggle"), btn("🌙 Quiet hours", "quiet")],
    ],
  }),
  picks: (u) => {
    const rows = [];
    for (let i = 0; i < PICKS.length; i += 2) {
      rows.push(PICKS.slice(i, i + 2).map(([e, label, kw], j) =>
        btn(`${u.keywords.includes(kw) ? "✅" : e} ${label}`, `pk:${i + j}`)));
    }
    rows.push([btn("➕ Add my own", "add"), btn("✔️ Done", "menu")]);
    return { inline_keyboard: rows };
  },
  list: (u) => {
    const rows = [];
    const kws = u.keywords.slice(0, SHOW_BUTTONS);
    for (let i = 0; i < kws.length; i += 2) {
      rows.push(kws.slice(i, i + 2).map((w) => btn(`❌ ${w}`.slice(0, 40), `rx:${wordId(w)}`)));
    }
    rows.push([btn("➕ Add", "add"), btn("💰 Budgets", "budgets"), btn("⬅️ Menu", "menu")]);
    return { inline_keyboard: rows };
  },
  budgets: (u) => {
    const rows = [], kws = u.keywords.slice(0, SHOW_BUTTONS);
    for (let i = 0; i < kws.length; i += 2) {
      rows.push(kws.slice(i, i + 2).map((w) => btn(`${w}${limitOf(u, w) ? " · " + limitLabel(u.limits[w]) : ""}`.slice(0, 60), `bd:${wordId(w)}`)));
    }
    rows.push([btn(u.noPrice === "skip" ? "🔕 No clear price: skip" : "🔔 No clear price: send with a note", "bnp")]);
    rows.push([btn("⬅️ Menu", "menu")]);
    return { inline_keyboard: rows };
  },
  budget: (u, w) => {
    const id = wordId(w), now = limitOf(u, w);
    const option = (n) => btn(`${now?.max === n && !now.min ? "✅ " : ""}${dollars(n)}`, `bs:${id}:${n}`);
    return { inline_keyboard: [
      BUDGETS.slice(0, 4).map(option), BUDGETS.slice(4).map(option),
      [btn("✍️ Another amount", `bt:${id}`), btn(`${now ? "" : "✅ "}Any price`, `bs:${id}:0`)],
      [btn("⬅️ Budgets", "budgets")],
    ] };
  },
  back: { inline_keyboard: [[btn("⬅️ Menu", "menu")]] },
  pending: { inline_keyboard: [[btn("🔐 What data do you keep?", "privacy")]] },
  approve: (cid) => ({ inline_keyboard: [[btn("✅ Approve", `ap:${cid}`), btn("🚫 Deny", `dn:${cid}`)]] }),
  confirmDelete: { inline_keyboard: [[btn("🗑 Yes, delete my data", "delyes"), btn("Cancel", "menu")]] },
};

// ---------------------------------------------------------------- helpers

async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function webhookSecret(env) {
  return (await sha256hex("webhook:" + env.TELEGRAM_TOKEN)).slice(0, 48);
}

async function tg(env, method, body) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (!j.ok && !/message is not modified/.test(j.description || "")) console.log(method, "error:", j.description);
    return j;
  } catch (e) {
    console.log(method, "error", e);
    return { ok: false };
  }
}
const send = (env, chatId, text, extra = {}) =>
  tg(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });
const edit = (env, chatId, messageId, text, markup) =>
  tg(env, "editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML",
    link_preview_options: { is_disabled: true }, reply_markup: markup });

const ENTITIES = { quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", trade: "™", reg: "®", amp: "&" };
const codePoint = (n, raw) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw);
function unescapeHtml(s) {
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  for (let i = 0; i < 2; i++) { // twice, because feeds sometimes escape a title two times
    s = s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (raw, hex, dec, name) =>
      hex ? codePoint(parseInt(hex, 16), raw) : dec ? codePoint(+dec, raw) : ENTITIES[name.toLowerCase()] ?? raw);
  }
  return s.replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------- matching

const KEEP = new Set(["news", "lens", "bedding"]); // look like plurals / -ing forms, but are not
// Light stemmer so "towel" = "towels", "run" = "running", "battery" = "batteries", "cookie" = "cookies"
function stem(w) {
  if (/\d/.test(w) || KEEP.has(w)) return w;
  if (w.length <= 3) return /^[a-z][a-z]s$/.test(w) && !/(ss|us|is|as|os)$/.test(w) ? w.slice(0, 2) : w; // tvs -> tv
  const cut = (s, n) => s.slice(0, s.length - n);
  const hasVowel = (s) => /[aeiouy]/.test(s);
  if (/ies$/.test(w) && w.length > 4) w = cut(w, 2);                                 // batteries, cookies
  else if (/(s|x|z|ch|sh)es$/.test(w)) w = cut(w, 2);
  else if (/[^su]s$/.test(w)) w = cut(w, 1);
  else if (/ing$/.test(w) && w.length >= 6 && hasVowel(cut(w, 3))) w = cut(w, 3);
  else if (/[^e]ed$/.test(w) && w.length >= 5 && hasVowel(cut(w, 2))) w = cut(w, 2); // but not "speed"
  if (/([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|ff|zz)$/.test(w)) w = cut(w, 1);  // runn -> run
  if (/ie$/.test(w) && w.length >= 4) return cut(w, 1);                              // cookie -> cooki
  if (/[^aeiou]y$/.test(w) && w.length >= 4) return cut(w, 1) + "i";                 // battery -> batteri
  if (/e$/.test(w) && w.length > 3) w = cut(w, 1);                                   // shoe/shoes, bake/baking
  if (/v$/.test(w) && w.length > 3) w = cut(w, 1) + "f";                             // knives = knife, gloves = glove
  return w;
}
const words = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/['’]s\b/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const stems = (s) => words(s).map(stem);
// Names that mean exactly the same product. Keep it short: near matches would bring wrong deals.
const SAME = [
  ["ps5", "ps 5", "playstation 5"], ["ps4", "ps 4", "playstation 4"], ["xsx", "xbox series x"], ["tv", "television"],
  ["fridge", "refrigerator"], ["cell phone", "cellphone", "mobile phone", "smartphone"], ["ssd", "solid state drive"], ["hdd", "hard drive", "hard disk"],
  ["gpu", "graphics card", "video card"], ["bbq", "barbecue", "barbeque"], ["sofa", "couch"], ["robot vacuum", "robovac", "robotic vacuum"],
  ["ebike", "e bike", "electric bike"], ["escooter", "e scooter", "electric scooter"], ["desktop pc", "desktop computer"], ["usb c", "type c"],
  ["pajamas", "pyjamas"], ["jewelry", "jewellery"], ["pants", "trousers"], ["diapers", "nappies"], ["shoppers drug mart", "sdm"],
].map((group) => group.map((name) => ({ name, stems: stems(name) })));
const find = (list, part) => list.findIndex((_, i) => part.every((x, j) => list[i + j] === x));
/** Remembers answers: the same interests are compared with every deal, and the same title with every interest. */
function remember(fn) {
  const known = new Map();
  return (key) => {
    if (!known.has(key)) { if (known.size >= 2000) known.clear(); known.set(key, fn(key)); }
    return known.get(key);
  };
}
/** The word itself, plus the same word with another name in it: "ps5 controller" -> "playstation 5 controller" */
const namesOf = remember((word) => {
  const w = words(word), k = w.map(stem), names = [w.join(" ")];
  for (const group of SAME) {
    const mine = group.find((g) => find(k, g.stems) >= 0);
    if (!mine) continue;
    const at = find(k, mine.stems);
    for (const g of group) if (g !== mine) names.push([...w.slice(0, at), g.name, ...w.slice(at + mine.stems.length)].join(" "));
  }
  return names.map((n) => ({ stems: stems(n), joined: stem(words(n).join("")) }));
});
const partsOf = remember((title) => { const raw = words(title); return { raw, stems: raw.map(stem) }; });
const containsWord = (title, word) => namesOf(word).some((name) => containsName(title, name));
function containsName(title, { stems: k, joined }) {
  if (!k.length) return false;
  // "free" means freebies, not every deal with free shipping
  if (k.length === 1 && k[0] === stem("free")) title = title.replace(/\bfree\s+(shipping|delivery|returns?)\b/gi, " ");
  const { raw, stems: t } = partsOf(title);
  if (find(t, k) >= 0) return true;
  // Same letters, different spacing: "ps5" = "PS 5", "airpods" = "Air Pods", "best buy" = "BestBuy"
  if (joined.length < 3) return false;
  for (let i = 0; i < raw.length; i++)
    for (let j = i, w = ""; j < raw.length && w.length <= joined.length; j++) { w += raw[j]; if (stem(w) === joined) return true; }
  return false;
}
// "dead" only counts as a label ("[Dead] ...", "DEAD: ...", "... - dead"), so Dead Sea and Red Dead still arrive.
const DEAD_LABEL = /[[(*]\s*dead\s*[\])*]|^\s*dead\s*[:|–-]|[:|–-]\s*dead\s*$/i;
const isIgnored = (title, list) => list.some((w) => (w === "dead" ? DEAD_LABEL.test(title) : containsWord(title, w)));
/** Does this user want the deal? Returns null, or { note } with a remark for the card (usually ""). */
function wants(user, title, interests = user.keywords, limits = user.limits) {
  if (!interests?.length) return null;
  if (user.exclude?.length && isIgnored(title, user.exclude)) return null;
  const found = interests.filter((w) => containsWord(title, w));
  if (!found.length) return null;
  let note = "";
  for (const w of found) {
    const limit = limitOf({ limits }, w);
    if (!limit) continue;
    const amounts = amountsOf(title);
    if (!amounts.length) {
      if (user.noPrice === "skip") return null;
      note ||= `ℹ️ <b>${priceOf(title) ? "Price hard to compare" : "Price not shown"}.</b> Your budget for ${esc(w)}: ${limitLabel(limit)}`;
    } else if (!amounts.some((n) => n <= limit.max && n >= (limit.min || 0))) return null;
  }
  return { note };
}
const DEFAULT_INTERESTS = ["amazon", "walmart", "best buy", "costco"];
const newUser = (name, status) => ({ name, status, keywords: [...DEFAULT_INTERESTS], exclude: ["expired", "dead"] });
function displayName(from = {}) {
  let n = `${from.first_name || ""} ${from.last_name || ""}`.trim() || "Someone";
  if (from.username) n += ` (@${from.username})`;
  return n;
}
const firstName = (u) => (u.name || "friend").split(" (")[0].split(" ")[0];

// ---------------------------------------------------------------- price

const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
const MONEY = new RegExp(
  String.raw`\$\s?(?:${NUM})(?:k\b)?(?:\s?(?:-|–|to)\s?\$\s?(?:${NUM})(?:k\b)?)?(?:\s?(?:usd|cad)\b|\s?\/\s?(?:month|mo|year|yr|each|ea)\b)?` + // $499, $50-$80, $45/month
  String.raw`|(?<![\d.,$])(?:\d{1,3}(?:[ ,]\d{3})+|\d+)(?:[.,]\d{2})?\s?\$(?!\s?\d)`, "gi");                              // 129.99$ (Quebec style)
// Words just before / after an amount that mean "this is not the price you pay".
const NOT_BEFORE = /(?:\b(?:save|saves|saving|savings|reg|regular|regularly|was|orig|originally|original|msrp|list|value|valued|valued at|worth|spend|over|earn|bonus|get|off|extra|up to|credit|deposit|minimum|min|before)(?: price)?|\+)[\s.:=~(]*$/i;
const NOT_AFTER = /^\+?[\s-]*(?:off|discount|savings?|rebate|vouchers?|coupons?|gift ?cards?|gc|credits?|value|msr|msrp|bonus|cash ?back|cheaper|down|minimum|min|less|reg|regular|shipping|delivery|orders?|purchase)\b/i;
const IS_PRICE = /(?:\b(?:now|only|just|for|at|to|sale|clearance|price|pay)|[@=])[\s:]*$/i;
/** Every amount in the title that can be the price to pay. No price is better than a wrong one. */
function pricesIn(title) {
  return [...title.matchAll(MONEY)].map((m) => ({ text: m[0].trim(), before: title.slice(0, m.index), after: title.slice(m.index + m[0].length) }))
    .filter((p) => !NOT_BEFORE.test(p.before) && !NOT_AFTER.test(p.after) && !/^ \d{3}(?!\w)/.test(p.after));
}
function priceOf(title) {
  const all = pricesIn(title);
  return (all.find((p) => IS_PRICE.test(p.before)) || all[0])?.text || "";
}
/** The same prices as numbers, to compare with a budget. US dollars and monthly prices can't be compared, so they are left out. */
function amountsOf(title) {
  return pricesIn(title)
    .filter((p) => !/usd|month|mo\b|year|yr/i.test(p.text) && !/\bUS\s?$/i.test(p.before) && !/^\s?(?:US\b|\(US|per (?:month|year)|a (?:month|year)|monthly)/i.test(p.after))
    .flatMap((p) => p.text.match(/\d(?:[\d.,]|\s(?=\d{3}))*k?/gi).map(toNumber));
}
function toNumber(text) {
  const n = text.replace(/\s|,(?=\d{3})/g, "").replace(",", "."); // 1,299.99 and 1 299,99
  return parseFloat(n) * (/k$/i.test(n) ? 1000 : 1);
}

// ---------------------------------------------------------------- budgets

const limitOf = (u, w) => (Object.hasOwn(u.limits || {}, w) ? u.limits[w] : undefined);
const dollars = (n) => "$" + n.toLocaleString("en-CA");
const limitLabel = (l) => (!l ? "any price" : l.min ? `${dollars(l.min)}–${dollars(l.max)}` : `up to ${dollars(l.max)}`);
const budgetCount = (u) => u.keywords.filter((w) => limitOf(u, w)).length;
const AMOUNT = String.raw`\$?\s?(\d{1,6}(?:\.\d{1,2})?)\s?\$?`;
const RANGE = new RegExp(String.raw`^${AMOUNT}\s*(?:-|–|to)\s*${AMOUNT}$`);
const UP_TO = new RegExp(String.raw`^(?:(?:under|below|up to|max|less than|<=?)\s*)?${AMOUNT}$`);
/** "150", "under 150", "1.2k" or "80-150" -> { max, min? }, or null */
function parseLimit(text) {
  text = text.trim().replace(/(\d),(?=\d{3}(?!\d))/g, "$1").replace(/(\d+(?:\.\d+)?)k\b/gi, (_, n) => String(Math.round(n * 1000)));
  const range = text.match(RANGE), one = text.match(UP_TO);
  if (range) return +range[1] < +range[2] ? { min: +range[1], max: +range[2] } : null;
  return one && +one[1] > 0 ? { max: +one[1] } : null;
}
const ONLY_BUDGET = /^(?:under|below|up to|max|less than|<)\s*\$?\d[\d.,]*k?\$?$/i; // a budget without a product
const WITH_BUDGET = /^(.+?)\s+((?:(?:under|below|up to|max|less than)\s|<).+|\$?\d[\d.,]*k?\$?\s*(?:-|–|to)\s*\$?\d[\d.,]*k?\$?)$/i;
/** "airpods under 150" -> { word: "airpods", limit: { max: 150 } }. "airpods any price" -> limit null. No budget typed -> no limit. */
function parseInterest(text) {
  const any = text.match(/^(.+?)\s+any price$/i);
  if (any) return { word: any[1], limit: null };
  const m = text.match(WITH_BUDGET), limit = m && parseLimit(m[2]);
  // "iphone 15-17" and "shoes 8-10" are models and sizes, not prices
  if (!limit || (limit.min !== undefined && limit.max < 20 && !m[2].includes("$"))) return { word: text };
  return { word: m[1], limit };
}
function setLimit(user, word, limit) {
  const { [word]: _, ...rest } = user.limits || {};
  user.limits = limit ? { ...rest, [word]: limit } : rest;
}
function removeInterest(user, word) {
  user.keywords.splice(user.keywords.indexOf(word), 1);
  setLimit(user, word, null);
}

// A nice-looking deal card with a "View deal" button and a link preview (image).
function dealCard(p) {
  let title = p.title, store = "";
  const m = title.match(/^\[([^\]]+)\]\s*(.+)$/);
  if (m) { store = m[1]; title = m[2]; }
  const price = priceOf(title);
  const head = p.kind === "hot" ? "🔥 <b>HOT DEAL</b>" : "📰 <b>RFD PICK</b>";
  const text = `${head}${store ? "  ·  🏷 " + esc(store) : ""}\n\n<b>${esc(title)}</b>` + (price ? `\n\n💰 <b>${esc(price)}</b>` : "") + (p.note ? `\n\n${p.note}` : "");
  if (!/^https?:\/\//.test(p.link || "")) return { text, extra: {} }; // Telegram refuses a button without a link
  return {
    text,
    extra: {
      reply_markup: { inline_keyboard: [[{ text: "🔗 View deal", url: p.link }]] },
      link_preview_options: { url: p.link, prefer_small_media: true, show_above_text: false },
    },
  };
}
const sendDeal = (env, cid, p) => { const c = dealCard(p); return send(env, cid, c.text, c.extra); };

// ---------------------------------------------------------------- storage (KV)

// Every user has their own key, so two people changing something at the same time can't overwrite each other.
const OLD_USERS_TTL = 14 * 24 * 3600; // the old all-in-one "users" key stays two weeks, in case of a rollback

// KV allows one write per second to the same key, so a refused write is tried again.
async function put(env, key, value, options) {
  for (let i = 0; ; i++) {
    try { return await env.DB.put(key, JSON.stringify(value), options); } catch (e) {
      if (i === 2) throw e;
      await new Promise((r) => setTimeout(r, 1100));
    }
  }
}
const ownerDefault = () => newUser("Owner", "approved");
async function loadUser(env, id) {
  const u = await env.DB.get("u:" + id, "json");
  if (u) return u;
  if (!(await env.DB.get("ids", "json"))) { // not upgraded yet (the timer does it within a minute)
    const old = (await env.DB.get("users", "json"))?.[id];
    if (old) return old;
  }
  return id === String(env.OWNER_ID) ? ownerDefault() : null;
}
async function saveUser(env, id, user) {
  await put(env, "u:" + id, user);
  const ids = await env.DB.get("ids", "json");
  if (ids && !ids.includes(id)) await put(env, "ids", [...ids, id]);
}
async function deleteUser(env, id) {
  await env.DB.delete("u:" + id);
  await env.DB.delete("q:" + id);
  const old = await env.DB.get("users", "json");
  if (old?.[id]) { delete old[id]; await put(env, "users", old, { expirationTtl: OLD_USERS_TTL }); }
  const ids = await env.DB.get("ids", "json");
  if (ids?.includes(id)) await put(env, "ids", ids.filter((x) => x !== id));
}
async function loadUsers(env) {
  const ids = (await env.DB.get("ids", "json")) || Object.keys((await env.DB.get("users", "json")) || {});
  const owner = String(env.OWNER_ID);
  const all = await Promise.all([...new Set([owner, ...ids])].map(async (id) => [id, await loadUser(env, id)]));
  return Object.fromEntries(all.filter(([, u]) => u));
}
async function listIds(env, prefix) {
  const ids = [];
  for (let cursor, done = false; !done;) {
    const page = await env.DB.list({ prefix, cursor });
    ids.push(...page.keys.map((k) => k.name.slice(prefix.length)));
    done = page.list_complete; cursor = page.cursor;
  }
  return ids;
}
// First run after the upgrade: copy everyone from the old "users" key to their own key.
async function upgradeStorage(env) {
  const old = await env.DB.get("users", "json");
  if (!old) return;
  for (const [id, u] of Object.entries(old)) if (!(await env.DB.get("u:" + id, "json"))) await put(env, "u:" + id, u);
  await put(env, "users", old, { expirationTtl: OLD_USERS_TTL });
}
// Once a day: repair the id list, and erase waiting deals of people who are gone.
async function tidyStorage(env, state) {
  const known = (await env.DB.get("ids", "json")) || [];
  const ids = [...new Set([...(await listIds(env, "u:")), ...known])];
  const alive = (await Promise.all(ids.map(async (id) => ((await env.DB.get("u:" + id, "json")) ? id : null)))).filter(Boolean);
  if (JSON.stringify(alive) !== JSON.stringify(known) || !known.length) await put(env, "ids", alive);
  for (const id of await listIds(env, "q:")) {
    if (alive.includes(id) || id === String(env.OWNER_ID)) state.queued = [...new Set([...(state.queued || []), id])];
    else await env.DB.delete("q:" + id);
  }
}
const loadState = async (env) => (await env.DB.get("state", "json")) || { seen: [], feeds: [] };
const saveState = (env, state) => { state.seen = state.seen.slice(-2000); return put(env, "state", state); };

// ---------------------------------------------------------------- feeds

function parseFeed(xml) {
  const posts = [];
  for (const b of xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/g) || []) {
    const title = unescapeHtml((b.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || "");
    const link = unescapeHtml((b.match(/<link[^>]*href="([^"]+)"/) || [])[1] || (b.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "");
    const id = unescapeHtml((b.match(/<(?:id|guid)[^>]*>([\s\S]*?)<\/(?:id|guid)>/) || [])[1] || link);
    const d = (b.match(/<(?:published|updated|pubDate|dc:date)[^>]*>([\s\S]*?)<\//) || [])[1];
    const time = d ? Date.parse(d.trim()) : NaN;
    if (title) posts.push({ id, title, link, time });
  }
  return posts;
}
async function fetchPosts() {
  const all = [];
  await Promise.all(FEEDS.map(async (f) => {
    try {
      const r = await fetch(f.url, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, */*" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      for (const p of parseFeed(await r.text())) all.push({ ...p, kind: f.kind, feed: f.url });
    } catch (e) { console.log("Could not read", f.url, String(e)); }
  }));
  return all;
}

// Show deals from the last few hours that match some words - instant proof the bot works.
const RECENT_HOURS = 3;
const firstOf = (hits, n) => (hits.length > n ? `. Here are the first ${n}` : "");
const withNotes = (user, posts, words, limits) => posts.map((p) => ({ ...p, ...wants(user, p.title, words, limits) })).filter((p) => p.note !== undefined);
async function showRecent(env, cid, user, words) {
  if (!words?.length) return;
  const posts = await fetchPosts();
  if (!posts.length) return send(env, cid, T.feedDown);
  const since = Date.now() - RECENT_HOURS * 3600 * 1000;
  const hits = withNotes(user, posts.filter((p) => isNaN(p.time) || p.time >= since), words);
  const label = words.map((w) => `<b>${esc(w)}</b>`).join(", ");
  if (!hits.length) {
    return send(env, cid, `🔎 I checked the last ${RECENT_HOURS} hours for ${label} — nothing yet.\n📡 I'll ping you the moment a deal appears!`);
  }
  await send(env, cid, `🔎 <b>Found ${hits.length} deal${hits.length > 1 ? "s" : ""}</b> from the last ${RECENT_HOURS} hours for ${label}${firstOf(hits, 5)}:`);
  for (const p of hits.slice(0, 5)) await sendDeal(env, cid, p);
}

async function runTest(env, cid, user, word) {
  const posts = await fetchPosts();
  const typed = word && parseInterest(word);
  const words = typed ? [typed.word] : user.keywords;
  const limits = typed?.limit ? { [typed.word]: typed.limit } : user.limits;
  const label = typed ? `“${esc(typed.word)}”${limitOf({ limits }, typed.word) ? ` (${limitLabel(limitOf({ limits }, typed.word))})` : ""}` : "your interests";
  if (!words.length) return send(env, cid, "🎯 Add some interests first, then I can search for you!", { reply_markup: KB.menu(user) });
  if (!posts.length) return send(env, cid, T.feedDown, { reply_markup: KB.back });
  const hits = withNotes(user, posts, words, limits);
  if (!hits.length) {
    return send(env, cid, `🧪 <b>Test search</b>\nI checked <b>${posts.length}</b> current deals — nothing matches ${label} right now.\n\n<i>Don't worry, I'll ping you the moment one appears!</i> 📡`, { reply_markup: KB.back });
  }
  await send(env, cid, `🧪 <b>Test search</b> — ${hits.length} current deal${hits.length > 1 ? "s" : ""} match${hits.length > 1 ? "" : "es"} ${label}${firstOf(hits, 10)}:`);
  for (const p of hits.slice(0, 10)) await sendDeal(env, cid, p);
}

// ---------------------------------------------------------------- messages (commands & text)

const ASK_REPLY = { force_reply: true, input_field_placeholder: "e.g. 150 or 80-150" };
const MAX_INTERESTS = 100, MAX_IGNORED = 50, MAX_LENGTH = 40;

async function handleMessage(env, msg) {
  if (msg?.chat?.type !== "private") return;
  const cid = String(msg.chat.id);
  const owner = String(env.OWNER_ID);
  if (cid === owner && msg.photo) return previewNews(env, msg);
  const text = (msg.text || "").trim();
  if (!text) return;
  const isCmd = text.startsWith("/");
  const sp = text.indexOf(" ");
  const cmd = isCmd ? (sp < 0 ? text : text.slice(0, sp)).split("@")[0].toLowerCase() : "";
  const arg = (isCmd ? (sp < 0 ? "" : text.slice(sp + 1)) : text).trim().toLowerCase();

  const user = await loadUser(env, cid);

  // ---- new or not-yet-approved people ----
  if (!user || user.status === "pending" || user.status === "denied") {
    if (user && cmd === "/deleteme") await send(env, cid, T.confirmDelete, { reply_markup: KB.confirmDelete });
    else if (user && cmd === "/privacy") await send(env, cid, T.privacy);
    else if (!user && cmd === "/start") {
      const fresh = newUser(displayName(msg.from), "pending");
      await saveUser(env, cid, fresh);
      await send(env, cid, T.welcomeNew(msg.from?.first_name || "there"), { reply_markup: KB.pending });
      await send(env, owner, `🆕 <b>New join request</b>\n\n👤 ${esc(fresh.name)}\n🆔 <code>${cid}</code>`, { reply_markup: KB.approve(cid) });
    } else if (user?.status === "pending") {
      await send(env, cid, T.stillPending, { reply_markup: KB.pending });
    }
    return;
  }

  // ---- owner-only commands ----
  if (cid === owner) {
    const m = cmd.match(/^\/(approve|deny|kick)_(-?\d+)$/);
    if (m) return ownerAction(env, m[1], m[2]);
    if (cmd === "/users") {
      const lines = Object.entries(await loadUsers(env)).map(([k, v]) =>
        `${k === owner ? "👑" : v.status === "pending" ? "⏳" : v.status === "approved" ? "🟢" : v.status === "stopped" ? "⏸" : "🚫"} ` +
        `<b>${esc(v.name)}</b> — ${v.keywords.length} interests` +
        (k !== owner ? `\n     /kick_${k}` : "") + (v.status === "pending" ? `  /approve_${k}` : ""));
      for (let i = 0; i < lines.length; i += 25) // several messages when the list is long
        await send(env, owner, (i ? "" : `👥 <b>Users (${lines.length})</b>\n\n`) + lines.slice(i, i + 25).join("\n"));
      return;
    }
  }

  // ---- approved users ----
  const kw = user.keywords, ex = user.exclude;
  let changed = false;
  const save = async () => { if (changed) await saveUser(env, cid, user); };

  // Plain text (no slash) = add it as an interest. Friendly and fast.
  if (!isCmd || cmd === "/add") {
    if (!arg) return send(env, cid, T.askAdd, { reply_markup: { force_reply: true, input_field_placeholder: "e.g. ps5, nike, costco" } });
    // Answer to "Budget for airpods": only an amount
    const asked = msg.reply_to_message?.from?.is_bot && (msg.reply_to_message.text || "").split("\n")[0];
    if (!isCmd && asked?.startsWith(ASK_BUDGET)) {
      const word = asked.slice(ASK_BUDGET.length).trim(), limit = parseLimit(arg);
      if (!kw.includes(word)) return send(env, cid, T.budgets(user), { reply_markup: KB.budgets(user) });
      if (!limit) return send(env, cid, T.askBudget(word), { reply_markup: ASK_REPLY });
      setLimit(user, word, limit); changed = true; await save();
      return send(env, cid, `✅ <b>${esc(word)}</b>: ${limitLabel(limit)}`, { reply_markup: KB.budgets(user) });
    }
    const list = arg.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").split(",").map((w) => w.trim()).filter(Boolean).slice(0, 10).map(parseInterest); // 1,200 is one number
    const usable = list.filter(({ word }) => word.length <= MAX_LENGTH && words(word).length && !ONLY_BUDGET.test(word));
    if (!usable.length) return send(env, cid, `🤔 Please send a word or short name with letters or numbers, up to ${MAX_LENGTH} characters.`, { reply_markup: KB.menu(user) });
    const wanted = [...new Set(usable.map(({ word }) => word).filter((w) => !kw.includes(w)))];
    const added = wanted.slice(0, Math.max(0, MAX_INTERESTS - kw.length));
    added.forEach((w) => kw.push(w));
    const budgets = usable.filter(({ word, limit }) => kw.includes(word) && (limit || (limit === null && limitOf(user, word))));
    budgets.forEach(({ word, limit }) => setLimit(user, word, limit));
    if (wanted.length && !added.length && !budgets.length) return send(env, cid, `📋 You already follow ${kw.length} interests, which is the maximum. Remove one first with /list.`);
    changed = added.length > 0 || budgets.length > 0;
    await save();
    const name = (w) => `${esc(w)}${limitOf(user, w) ? ` (${limitLabel(limitOf(user, w))})` : ""}`;
    const updated = budgets.filter(({ word }) => !added.includes(word)).map(({ word }) => word);
    await send(env, cid, [
      added.length && `✅ <b>Added:</b> ${added.map(name).join(", ")}\n🎯 You now follow <b>${kw.length}</b> interests. I'll ping you when a deal shows up!`,
      updated.length && `💰 <b>Budget saved:</b> ${updated.map(name).join(", ")}`,
      !changed && `👍 You already follow <b>${usable.map(({ word }) => esc(word)).join(", ")}</b>.`,
    ].filter(Boolean).join("\n"), { reply_markup: KB.menu(user) });
    if (changed) await showRecent(env, cid, user, [...added, ...updated]);
    return;
  }

  switch (cmd) {
    case "/start":
      if (user.status === "stopped") { user.status = "approved"; changed = true; }
      await save();
      return send(env, cid, T.menu(user), { reply_markup: KB.menu(user) });
    case "/menu":
      return send(env, cid, T.menu(user), { reply_markup: KB.menu(user) });
    case "/stop":
      user.status = "stopped"; changed = true; await save();
      return send(env, cid, "⏸ <b>Alerts paused.</b>\nTap ▶️ <b>Resume alerts</b> or send /start when you want them back.", { reply_markup: KB.menu(user) });
    case "/remove":
      if (arg && kw.includes(arg)) { removeInterest(user, arg); changed = true; await save(); return send(env, cid, `🗑 Removed <b>${esc(arg)}</b>.`, { reply_markup: KB.list(user) }); }
      return send(env, cid, T.list(user), { reply_markup: KB.list(user) });
    case "/list":
      return send(env, cid, T.list(user), { reply_markup: KB.list(user) });
    case "/budget":
    case "/budgets":
      return send(env, cid, T.budgets(user), { reply_markup: KB.budgets(user) });
    case "/block":
      if (arg.length > MAX_LENGTH || (arg && !words(arg).length)) return send(env, cid, `🤔 Please send one word or short name, up to ${MAX_LENGTH} characters.`);
      if (arg && !ex.includes(arg) && ex.length >= MAX_IGNORED) return send(env, cid, "🚫 Your list of ignored words is full. Remove one with <code>/unblock word</code> first.");
      if (arg && !ex.includes(arg)) { ex.push(arg); changed = true; await save(); }
      return send(env, cid, arg ? `🚫 Deals with <b>${esc(arg)}</b> will be ignored.` : "Send <code>/block word</code>, e.g. <code>/block refurbished</code>");
    case "/unblock":
      if (arg && ex.includes(arg)) { ex.splice(ex.indexOf(arg), 1); changed = true; await save(); }
      return send(env, cid, arg ? `👍 <b>${esc(arg)}</b> is no longer ignored.` : "Send <code>/unblock word</code>");
    case "/test":
      return runTest(env, cid, user, arg);
    case "/deleteme":
      if (cid === owner) return send(env, cid, "👑 You're the owner, so your data stays. Use /list to clear interests.");
      return send(env, cid, T.confirmDelete, { reply_markup: KB.confirmDelete });
    case "/quiet": {
      const hours = arg.match(/^(\d{1,2})(?::00)?(?:\s*(?:-|–|to)\s*|\s+)(\d{1,2})(?::00)?$/); // "23 8", "23:00-8:00"
      if (arg === "off") { user.quiet = { ...quietOf(user), on: false }; changed = true; }
      else if (arg === "on") { user.quiet = { ...quietOf(user), on: true }; changed = true; }
      else if (hours && +hours[1] < 24 && +hours[2] < 24 && +hours[1] !== +hours[2]) {
        user.quiet = { on: true, start: +hours[1], end: +hours[2] }; changed = true;
      } else if (arg) {
        return send(env, cid, "⏰ Please use two different hours from 0 to 23, e.g. <code>/quiet 23 8</code>, or <code>/quiet off</code>.", { reply_markup: KB.quiet(user) });
      }
      await save();
      return send(env, cid, (changed ? "✅ <b>Saved!</b>\n\n" : "") + T.quiet(user), { reply_markup: KB.quiet(user) });
    }
    case "/privacy":
      return send(env, cid, T.privacy, { reply_markup: KB.back });
    default:
      return send(env, cid, T.help + (cid === owner ? T.ownerHelp : ""), { reply_markup: KB.back });
  }
}

async function ownerAction(env, action, target, editRef) {
  const owner = String(env.OWNER_ID);
  const t = await loadUser(env, target);
  let note;
  if (!t || (t.erased && action !== "kick")) note = "⚠️ That user was not found.";
  else if (action === "approve" && (t.status === "approved" || t.status === "stopped")) note = `👍 ${esc(t.name)} is already approved.`;
  else if (action === "approve") {
    t.status = "approved";
    await saveUser(env, target, t);
    await send(env, target, T.approved(firstName(t)), { reply_markup: KB.menu(t) });
    await showRecent(env, target, t, t.keywords);
    note = `✅ <b>Approved</b> ${esc(t.name)}`;
  } else if (action === "deny" && target !== owner) {
    t.status = "denied"; await saveUser(env, target, t);
    note = `🚫 <b>Denied</b> ${esc(t.name)}`;
  } else if (action === "kick" && target !== owner) {
    await deleteUser(env, target);
    note = `👋 <b>Removed</b> ${esc(t.name)}`;
  }
  if (!note) return;
  return editRef ? edit(env, owner, editRef, note) : send(env, owner, note);
}

// ---------------------------------------------------------------- a photo for everyone (owner only)

// The owner sends a photo with a caption, sees exactly what people will get, and confirms with a button.
const photoOf = (msg) => ({ photo: msg.photo.at(-1).file_id, caption: msg.caption, caption_entities: msg.caption_entities });
/** People who get the photo, in a fixed order, so a long list can continue after the last ID. */
async function readers(env, after = 0) {
  const users = Object.entries(await loadUsers(env)).filter(([id, u]) => (u.status === "approved" || u.status === "stopped") && +id > after);
  return users.sort(([a], [b]) => a - b);
}
const newsButtons = (count, after = 0) => ({ inline_keyboard: [
  [btn(after ? `📣 Send to the next ${count}` : `📣 Send to everyone (${count})`, `news:${after}`)], [btn("Cancel", "newsno")],
] });

async function previewNews(env, msg) {
  return tg(env, "sendPhoto", { chat_id: String(env.OWNER_ID), ...photoOf(msg), reply_markup: newsButtons((await readers(env)).length) });
}

async function sendNews(env, cq, after) {
  const owner = String(env.OWNER_ID), message = cq.message;
  // Telegram removes the buttons only once, so a double tap can't send the photo twice.
  const first = await tg(env, "editMessageReplyMarkup", { chat_id: owner, message_id: message.message_id, reply_markup: { inline_keyboard: [] } });
  if (!first.ok) return "Not sent. If the buttons are gone, it was already sent.";
  const waiting = await readers(env, after), now = waiting.slice(0, MAX_SENDS), hour = hourNow();
  const missed = [];
  for (const [id, u] of now) {
    // Paused, or in quiet hours: the photo arrives without a sound.
    const r = await tg(env, "sendPhoto", { chat_id: id, ...photoOf(message), disable_notification: u.status === "stopped" || inQuiet(u, hour) });
    if (!r.ok) missed.push(`${esc(u.name)}${r.error_code === 403 ? " (blocked the bot)" : ""}`);
  }
  const left = waiting.length - now.length;
  await send(env, owner, `📣 <b>Sent to ${now.length - missed.length} of ${now.length}</b>` + (missed.length ? `\n\nNot delivered: ${missed.join(", ")}` : ""));
  if (left) await tg(env, "sendPhoto", { chat_id: owner, ...photoOf(message), reply_markup: newsButtons(left, now.at(-1)[0]) });
  return "📣 Done";
}

// ---------------------------------------------------------------- button taps

async function handleCallback(env, cq) {
  const cid = String(cq.message?.chat?.id);
  const mid = cq.message?.message_id;
  const data = cq.data || "";
  const owner = String(env.OWNER_ID);
  let toast = "";
  const user = await loadUser(env, cid);
  const save = () => saveUser(env, cid, user);

  try {
    if (cid === owner && /^(ap|dn):/.test(data)) {
      const [a, target] = data.split(":");
      await ownerAction(env, a === "ap" ? "approve" : "deny", target, mid);
      toast = a === "ap" ? "Approved ✅" : "Denied";
      return;
    }
    if (cid === owner && data.startsWith("news") && cq.message.photo) {
      if (data === "newsno") await tg(env, "deleteMessage", { chat_id: cid, message_id: mid });
      else toast = await sendNews(env, cq, +data.split(":")[1]);
      return;
    }
    if (data === "privacy") { await send(env, cid, T.privacy); return; }
    if (data === "delyes" && user && cid !== owner) {
      const denied = user.status === "denied";
      await deleteUser(env, cid);
      if (denied) await saveUser(env, cid, { name: "Erased user", status: "denied", erased: true, keywords: [], exclude: [] });
      await edit(env, cid, mid, denied ? T.deletedDenied : T.deleted);
      return;
    }
    if (!user || user.status === "pending" || user.status === "denied") { toast = "⏳ Waiting for approval"; return; }

    const kw = user.keywords;
    if (data === "menu") await edit(env, cid, mid, T.menu(user), KB.menu(user));
    else if (data === "picks") await edit(env, cid, mid, T.picks, KB.picks(user));
    else if (data.startsWith("pk:")) {
      const p = PICKS[+data.slice(3)];
      let recent = null;
      if (p) {
        const i = kw.indexOf(p[2]);
        if (i >= 0) { removeInterest(user, p[2]); toast = `Removed ${p[1]}`; } else { kw.push(p[2]); toast = `✅ ${p[1]} added`; recent = p[2]; }
        await save();
        await tg(env, "editMessageReplyMarkup", { chat_id: cid, message_id: mid, reply_markup: KB.picks(user) });
        if (recent) { await tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text: toast }); toast = null; await showRecent(env, cid, user, [recent]); }
      }
    } else if (data === "list") await edit(env, cid, mid, T.list(user), KB.list(user));
    else if (data.startsWith("rx:")) {
      const i = kw.findIndex((w) => wordId(w) === data.slice(3));
      if (i >= 0) { toast = `Removed ${kw[i]}`; removeInterest(user, kw[i]); await save(); }
      await edit(env, cid, mid, T.list(user), KB.list(user));
    } else if (data.startsWith("rm:")) { // button from before the update: it only knew a position, so refresh the list
      toast = "I refreshed this list. Please tap again.";
      await edit(env, cid, mid, T.list(user), KB.list(user));
    } else if (data === "budgets") await edit(env, cid, mid, T.budgets(user), KB.budgets(user));
    else if (data === "bnp") {
      user.noPrice = user.noPrice === "skip" ? "send" : "skip";
      toast = user.noPrice === "skip" ? "Deals without a clear price are skipped" : "Deals without a clear price are sent with a note";
      await save();
      await edit(env, cid, mid, T.budgets(user), KB.budgets(user));
    } else if (/^b[dst]:/.test(data)) {
      const [what, id, amount] = data.split(":"), w = kw.find((x) => wordId(x) === id);
      if (!w) { toast = "You no longer follow this."; await edit(env, cid, mid, T.budgets(user), KB.budgets(user)); return; }
      if (what === "bt") { await send(env, cid, T.askBudget(w), { reply_markup: ASK_REPLY }); return; }
      if (what === "bs") {
        setLimit(user, w, +amount > 0 ? { max: +amount } : null);
        toast = `💰 ${w}: ${limitLabel(limitOf(user, w))}`;
        await save();
        await edit(env, cid, mid, T.budgets(user), KB.budgets(user));
        return;
      }
      await edit(env, cid, mid, T.budget(user, w), KB.budget(user, w));
    } else if (data === "add") {
      await send(env, cid, T.askAdd, { reply_markup: { force_reply: true, input_field_placeholder: "e.g. ps5, nike, costco" } });
    } else if (data === "test") {
      toast = "🔎 Searching current deals…";
      await tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text: toast });
      toast = null;
      await runTest(env, cid, user, "");
    } else if (data === "toggle") {
      user.status = user.status === "stopped" ? "approved" : "stopped";
      toast = user.status === "stopped" ? "⏸ Alerts paused" : "▶️ Alerts on";
      await save();
      await edit(env, cid, mid, T.menu(user), KB.menu(user));
    } else if (data === "quiet") await edit(env, cid, mid, T.quiet(user), KB.quiet(user));
    else if (data.startsWith("qh:")) {
      const pr = QUIET_PRESETS[+data.slice(3)];
      if (pr) { user.quiet = { on: true, start: pr[0], end: pr[1] }; toast = `🌙 Quiet ${fmtH(pr[0])}–${fmtH(pr[1])}`; await save(); }
      await edit(env, cid, mid, T.quiet(user), KB.quiet(user));
    } else if (data === "qtoggle") {
      const q = quietOf(user); user.quiet = { ...q, on: !q.on };
      toast = user.quiet.on ? "🌙 Quiet hours on" : "🔔 Alerts 24/7";
      await save();
      await edit(env, cid, mid, T.quiet(user), KB.quiet(user));
    } else if (data === "help") await edit(env, cid, mid, T.help + (cid === owner ? T.ownerHelp : ""), KB.back);
  } finally {
    if (toast !== null) await tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text: toast || undefined });
  }
}

// ---------------------------------------------------------------- timer (every minute)

const MAX_SENDS = 40;       // Cloudflare's free plan allows 50 outside requests per run, and the feeds need some
const MAX_SENDS_EACH = 10;  // per user and run, so nobody waits behind someone with a long list
const MAX_WAITING = 15;     // deals kept for one user
const WAIT_LIMIT = 24 * 3600 * 1000; // a deal older than a day is not worth sending

async function checkDeals(env) {
  const hour = hourNow(), now = Date.now(), today = dayNow();
  const [state, posts] = await Promise.all([loadState(env), fetchPosts()]);
  let stateChanged = false;
  if (state.version !== 2) { await upgradeStorage(env); state.version = 2; stateChanged = true; }
  if (state.day !== today) { await tidyStorage(env, state); await warnIfDisconnected(env); state.day = today; stateChanged = true; }
  const users = await loadUsers(env);

  // 1. Which deals are new?
  const seen = new Set(state.seen);
  const known = new Set(state.feeds || []);
  const fresh = [];
  for (const p of posts) {
    if (!p.id || seen.has(p.id)) continue;
    seen.add(p.id); state.seen.push(p.id); stateChanged = true;
    if (known.has(p.feed)) fresh.push(p); // a brand-new feed is only remembered, not sent
  }
  for (const f of new Set(posts.map((p) => p.feed))) if (!known.has(f)) { known.add(f); stateChanged = true; }
  state.feeds = [...known];

  // 2. Put them in each user's queue, together with deals that are still waiting.
  const queues = {}, before = {};
  for (const cid of state.queued || []) {
    const saved = (await env.DB.get("q:" + cid, "json")) || [];
    before[cid] = JSON.stringify(saved);
    queues[cid] = users[cid] ? saved.filter((p) => (p.at ?? p.time ?? 0) > now - WAIT_LIMIT) : [];
  }
  for (const [cid, u] of Object.entries(users)) {
    if (u.status !== "approved") continue;
    const quiet = inQuiet(u, hour);
    const hits = withNotes(u, fresh);
    if (hits.length) queues[cid] = [...(queues[cid] || []), ...hits.map(({ title, link, kind, note }) => ({ title, link, kind, note, at: now, quiet }))].slice(-MAX_WAITING);
  }

  // 3. Send what can be sent now. Anything left stays in the queue for the next minute.
  const sent = await deliver(env, users, queues, hour);

  // 4. Save, only when something changed (free plan limit).
  for (const [cid, list] of Object.entries(queues)) {
    if (!list.length) { if (before[cid]) await env.DB.delete("q:" + cid); }
    else if (JSON.stringify(list) !== before[cid]) await put(env, "q:" + cid, list);
  }
  const queued = Object.keys(queues).filter((cid) => queues[cid].length);
  if (JSON.stringify(queued) !== JSON.stringify(state.queued || [])) { state.queued = queued; stateChanged = true; }
  if (stateChanged) await saveState(env, state);
  console.log(`Read ${posts.length} posts, ${fresh.length} new, ${sent} alert(s) sent, ${queued.length} user(s) waiting.`);
}

// Takes turns between users, one message each, until everything is sent or the limit is reached.
async function deliver(env, users, queues, hour) {
  let left = MAX_SENDS, sent = 0;
  const count = {};
  let ready = Object.keys(queues).filter((cid) => queues[cid].length && users[cid]?.status === "approved" && !inQuiet(users[cid], hour));
  while (ready.length && left > 0) {
    const next = [];
    for (const cid of ready) {
      if (left <= 0) break;
      const list = queues[cid], held = list.filter((p) => p.quiet).length;
      left--; count[cid] = (count[cid] || 0) + 1;
      const hello = hour >= 5 && hour < 12 ? "☀️ <b>Good morning!</b> " : "🌙 ";
      const r = held
        ? await send(env, cid, `${hello}While your quiet hours were on, I found <b>${held}</b> deal${held > 1 ? "s" : ""} for you:`)
        : await sendDeal(env, cid, list[0]);
      if (r.error_code === 403) { // the user blocked the bot: pause them until they send /start again
        queues[cid] = [];
        users[cid].status = "stopped";
        await saveUser(env, cid, users[cid]);
        continue;
      }
      if (!r.ok && r.error_code !== 400) continue; // busy or offline: keep the deals, try again next minute
      if (held) list.forEach((p) => { p.quiet = false; });
      else { list.shift(); if (r.ok) sent++; } // 400 = Telegram will never accept this message, so drop it
      if (list.length && count[cid] < MAX_SENDS_EACH) next.push(cid);
    }
    ready = next;
  }
  return sent;
}

// ---------------------------------------------------------------- setup

const connection = async (env) => (await tg(env, "getWebhookInfo", {})).result;

// Alerts keep working when Telegram stops passing on messages, so nobody would notice. Checked once a day.
async function warnIfDisconnected(env) {
  const info = await connection(env);
  if (info && !info.url) await send(env, String(env.OWNER_ID), T.disconnected);
}

// Safe for anyone to open: it only connects the bot to its own address. Details go to the private log.
async function setup(env, origin) {
  const results = [];
  const old = await connection(env); // read it before it is replaced, to see why messages stopped
  if (old) console.log(`Before setup: ${old.url || "not connected"}, ${old.pending_update_count || 0} waiting, last error: ${old.last_error_message || "none"}`);
  const hook = await tg(env, "setWebhook", {
    url: `${origin}/telegram`, secret_token: await webhookSecret(env), allowed_updates: ["message", "callback_query"],
  });
  results.push(hook.ok ? "✅ Connected to Telegram (instant replies + buttons)" : "❌ Webhook: " + hook.description);
  const cmds = await tg(env, "setMyCommands", { commands: [
    { command: "menu", description: "🏠 Main menu" },
    { command: "add", description: "➕ Follow an interest" },
    { command: "list", description: "📋 My interests" },
    { command: "budget", description: "💰 Set the most you want to pay" },
    { command: "test", description: "🧪 Search current deals now" },
    { command: "stop", description: "⏸ Pause alerts" },
    { command: "quiet", description: "🌙 Quiet hours (no alerts at night)" },
    { command: "help", description: "❓ How to use the bot" },
    { command: "privacy", description: "🔐 What data is kept" },
    { command: "deleteme", description: "🗑 Erase my data" },
  ] });
  results.push(cmds.ok ? "✅ Command menu set" : "❌ Commands: " + cmds.description);
  const d = await tg(env, "setMyDescription", { description:
    `${BOT_NAME} — your personal deal hunter for Canada 🇨🇦\n\n` +
    `🔥 Watches RedFlagDeals 24/7\n⚡ Instant alerts for the things YOU love\n` +
    `🎯 AirPods, Nike, PS5, Costco… you choose\n🔐 Invite-only & private\n\nTap START to join! 👇` });
  results.push(d.ok ? "✅ Welcome card (before Start) set" : "❌ Description: " + d.description);
  const sd = await tg(env, "setMyShortDescription", { short_description:
    "Your personal Canadian deal hunter 🔥 Instant RedFlagDeals alerts for the things you love." });
  results.push(sd.ok ? "✅ Profile description set" : "❌ Short description: " + sd.description);
  return results.join("\n");
}

// ---------------------------------------------------------------- entry points

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/telegram") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await webhookSecret(env))) {
        return new Response("forbidden", { status: 403 }); // not from Telegram
      }
      const update = await request.json();
      const job = update.callback_query ? handleCallback(env, update.callback_query) : handleMessage(env, update.message);
      ctx.waitUntil(job.catch((e) => console.log("Error", e.stack || e)));
      return new Response("ok");
    }
    if (url.pathname === "/setup") return new Response(await setup(env, url.origin));
    return new Response(`${BOT_NAME} is running. 🤖`);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkDeals(env));
  },
};
