// A pretend Cloudflare + Telegram + RedFlagDeals, so the whole bot can be tested without touching the real ones.
import worker from "../src/worker.js";
import { createHash } from "node:crypto";

export const FORUM = "https://forums.redflagdeals.com/feed/forum/9";
export const OWNER = "1";
const TOKEN = "test-token";
const RealDate = Date;

export const person = (more = {}) => ({ name: "Alex (@alex)", status: "approved", keywords: ["costco"], exclude: ["expired", "dead"], ...more });

/** Starts a fresh bot. `users` are stored the new way, `kv` adds raw storage entries. */
export function startBot({ users = {}, kv = {}, upgraded = true, time = "2026-12-23T18:00:00Z", kvDelay = 0 } = {}) {
  const bot = { now: RealDate.parse(time), feed: [], messages: [], requests: 0, requestLimit: 50, telegram: () => ({ ok: true }), failPuts: 0 };
  globalThis.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(bot.now); }
    static now() { return bot.now; }
  };

  const data = new Map(Object.entries(kv).map(([k, v]) => [k, JSON.stringify(v)]));
  if (upgraded) {
    const all = { [OWNER]: person({ name: "Owner", keywords: [] }), ...users };
    for (const [id, u] of Object.entries(all)) data.set("u:" + id, JSON.stringify(u));
    data.set("ids", JSON.stringify(Object.keys(all)));
    if (!data.has("state")) data.set("state", JSON.stringify({ seen: [], feeds: [FORUM], version: 2 }));
  }
  const pause = () => (kvDelay ? new Promise((r) => setTimeout(r, kvDelay)) : null);
  const env = {
    TELEGRAM_TOKEN: TOKEN, OWNER_ID: OWNER,
    DB: {
      async get(k) { const v = data.get(k); await pause(); return v === undefined ? null : JSON.parse(v); },
      async put(k, v) { if (bot.failPuts-- > 0) throw new Error("KV PUT failed: 429 Too Many Requests"); data.set(k, v); },
      async delete(k) { data.delete(k); },
      async list({ prefix }) { return { keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
    },
  };

  const x = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  globalThis.fetch = async (url, options) => {
    if (++bot.requests > bot.requestLimit) throw new Error("Too many subrequests.");
    if (String(url).startsWith("https://api.telegram.org/")) {
      const m = { method: url.split("/").pop(), ...JSON.parse(options.body) };
      const answer = bot.telegram(m);
      if (answer.ok) bot.messages.push(m);
      return { json: async () => answer };
    }
    if (bot.feed === "down") return { ok: false, status: 503 };
    const items = url === FORUM ? bot.feed : [];
    return { ok: true, text: async () => items.map((d) =>
      `<entry><title>${d.raw ?? x(d.title)}</title><link href="${d.link ?? "https://example.com/" + d.id}"/><id>${d.id}</id>` +
      `<published>${new RealDate(bot.now).toISOString()}</published></entry>`).join("") };
  };

  const run = async (start) => {
    const jobs = [], log = console.log;
    bot.requests = 0; console.log = () => {};
    try { const r = await start({ waitUntil: (p) => jobs.push(p) }); await Promise.all(jobs); return r; } finally { console.log = log; }
  };
  const secret = createHash("sha256").update("webhook:" + TOKEN).digest("hex").slice(0, 48);
  bot.post = (body, key = secret) => run((ctx) => worker.fetch(new Request("https://bot.example/telegram", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": key }, body: JSON.stringify(body) }), env, ctx));
  bot.open = (path) => run((ctx) => worker.fetch(new Request("https://bot.example" + path), env, ctx));
  bot.minute = () => { bot.now += 60_000; return run((ctx) => worker.scheduled({}, env, ctx)); };
  // `answering` is the bot message this one replies to
  bot.says = (id, text, answering) => bot.post({ message: { chat: { id: +id, type: "private" }, from: { first_name: "Alex" }, text,
    ...(answering && { reply_to_message: { from: { is_bot: true }, text: answering.text.replace(/<[^>]+>/g, "") } }) } });
  bot.taps = (id, data) => bot.post({ callback_query: { id: "cb", data, message: { message_id: 7, chat: { id: +id } } } });
  bot.sendsPhoto = (id, caption) => bot.post({ message: { chat: { id: +id, type: "private" }, photo: [{ file_id: "small" }, { file_id: "big" }], caption } });
  bot.tapsPhoto = (id, data, caption) => bot.post({ callback_query: { id: "cb", data, message: { message_id: 7, chat: { id: +id }, photo: [{ file_id: "small" }, { file_id: "big" }], caption } } });
  bot.photosTo = (id) => bot.messages.filter((m) => m.method === "sendPhoto" && String(m.chat_id) === String(id));
  bot.at = (iso) => { bot.now = RealDate.parse(iso); };
  bot.stored = (k) => (data.has(k) ? JSON.parse(data.get(k)) : null);
  bot.keys = () => [...data.keys()];
  bot.sentTo = (id) => bot.messages.filter((m) => m.method === "sendMessage" && String(m.chat_id) === String(id));
  bot.deals = (id) => bot.sentTo(id).filter((m) => /HOT DEAL/.test(m.text)).map((m) => m.text.split("\n\n")[1].replace(/<\/?b>/g, ""));
  return bot;
}
