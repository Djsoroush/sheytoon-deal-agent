// Draws the pictures in docs/. Every message and button comes from the real bot code, run against the pretend
// Telegram in test/fakes.js with sample deals, so no real chat or user appears in a picture.
//
//   npm install --no-save playwright && node scripts/draw-pictures.mjs      (needs the Inter font and ffmpeg)
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { startBot, person } from "../test/fakes.js";
const { chromium } = createRequire(import.meta.url)("playwright");

const ME = "2";
const interests = ["amazon", "best buy", "costco", "airpods", "ps5", "nike", "lego", "running shoes"];

// ---------------------------------------------------------------- run the bot, keep what it says
const bot = startBot({ time: "2026-12-23T19:20:00Z", users: { [ME]: person({ keywords: [...interests] }) } });
let chat = [];
const collect = () => { chat.push(...bot.messages.filter((m) => /^(sendMessage|editMessageText)$/.test(m.method) && String(m.chat_id) === ME)); bot.messages = []; };
const says = async (text) => { chat.push({ mine: true, text }); await bot.says(ME, text); collect(); };
const taps = async (label) => {
  const button = chat.filter((m) => m.reply_markup?.inline_keyboard).at(-1).reply_markup.inline_keyboard.flat().find((b) => b.text.includes(label));
  await bot.taps(ME, button.callback_data); collect();
};
const newDeals = async (...titles) => { bot.feed = titles.map((title, i) => ({ id: title, title, link: "https://example.com/" + i })); await bot.minute(); collect(); };
const take = (n = chat.length) => { const last = chat.slice(-n); chat = []; return last; };

await says("ps5 under 500"); chat = [];
await says("/menu"); const menu = take(1);
bot.messages = []; await bot.says(ME, "/budget"); collect(); await taps("airpods"); const choose = take(1);
await says("airpods under 150"); const typed = [chat[0], chat[1]]; chat = [];
await newDeals("[Costco] AirPods 4 $129.99", "[Best Buy] AirPods Pro 3 $299.99", "[Walmart] PlayStation 5 bundle, in store only"); const alerts = take();
await newDeals("[Sport store] Save $60 on Nike running shoes, now $89.99"); const shoes = take();
await says("/budget"); const budgets = take(1);
await says("/quiet"); const quiet = take(1);
await says("/list"); const list = take(1);

// ---------------------------------------------------------------- draw
const tag = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 100 100"><circle cx="50" cy="50" r="50" fill="#FFC93C"/>
  <g transform="rotate(-8 50 52)"><path d="M50 14 72 32v48a5 5 0 0 1-5 5H33a5 5 0 0 1-5-5V32Z" fill="#fff"/><circle cx="50" cy="28" r="4" fill="#FFC93C"/>
  <path d="M29 42h42v4c0 8-4 12-10 12s-9-5-10-11h-2c-1 6-4 11-10 11s-10-4-10-12Z" fill="#14231C"/><path d="M34 45l6 0-4 7Z" fill="#fff" opacity=".35"/><path d="M56 45l6 0-4 7Z" fill="#fff" opacity=".35"/>
  <path d="M41 66q9 7 18 0" fill="none" stroke="#14231C" stroke-width="3" stroke-linecap="round"/><rect x="28" y="75" width="44" height="10" rx="3" fill="#D9482B"/></g></svg>`;
// the plain pause sign is tiny in most fonts, Telegram shows the coloured one
const keyboard = (m) => (m.reply_markup?.inline_keyboard || []).map((row) => `<div class="row">${row.map((b) => `<span>${b.text.replace("⏸ ", "⏸️ ")}${b.url ? " ↗" : ""}</span>`).join("")}</div>`).join("");
const bubble = (m) => m.mine ? `<div class="mine">${m.text}</div>` : `<div class="msg"><div class="text">${m.text}</div>${keyboard(m)}</div>`;
const phone = (messages, title = "") => `<figure>${title ? `<figcaption>${title}</figcaption>` : ""}<div class="phone"><div class="top">${tag(34)}<div><b>Sheytoon Deal Agent</b><small>bot</small></div></div>
  <div class="chat">${messages.map(bubble).join("")}</div></div></figure>`;
const css = `*{box-sizing:border-box}body{margin:0;width:1280px;font-family:Inter,sans-serif;color:#14231C;background:#F3F7F1}
  .sheet{display:flex;gap:28px;padding:36px;align-items:stretch}figure{margin:0;flex:1;min-width:0;display:flex;flex-direction:column}
  figcaption{font-weight:700;font-size:20px;margin:0 0 14px 4px}
  .phone{flex:1;background:#A9CDB4;border-radius:26px;border:7px solid #14231C;overflow:hidden}
  .top{display:flex;gap:10px;align-items:center;background:#fff;padding:10px 14px}.top b{display:block;font-size:15px}.top small{color:#6B7B72}
  .chat{padding:14px;font-size:14.5px;line-height:1.42}.msg{margin-bottom:14px}.text{background:#fff;border-radius:14px;padding:10px 13px;white-space:pre-wrap;overflow-wrap:anywhere}
  .row{display:flex;gap:5px;margin-top:5px}.row span{flex:1;min-width:0;background:#3F7D5E;color:#fff;border-radius:9px;padding:9px 4px;text-align:center;font-size:12.5px;font-weight:600}
  .mine{background:#DDF6C9;border-radius:14px;padding:9px 13px;margin:0 0 12px auto;width:max-content;max-width:90%}code{font-family:inherit;color:#1F6FB2}
  .banner{position:relative;height:640px;overflow:hidden;background:#14392A;color:#fff;padding:78px 68px}
  .banner h1{font-size:34px;margin:0;font-weight:800;display:flex;gap:20px;align-items:center}
  .banner h2{font-size:62px;line-height:1.08;letter-spacing:-1.6px;margin:44px 0 22px;width:660px;font-weight:800}.banner em{font-style:normal;color:#FFC93C}
  .banner p{font-size:23px;line-height:1.45;width:590px;margin:0;color:#CFE3D6}
  .pills{display:flex;gap:12px;margin-top:38px}.pills span{border:1.5px solid #4C7F66;border-radius:99px;padding:10px 18px;font-weight:600;font-size:17px}.pills span:first-child{background:#FFC93C;color:#14231C;border-color:#FFC93C}
  .banner figure{position:absolute;right:72px;top:54px;width:400px;height:650px}.banner .phone{color:#14231C;border-color:#0B1F17}
  .film{display:flex;width:900px;height:540px;background:#14392A;color:#fff;padding:36px 40px;gap:40px}.film .left{flex:1}.film h2{font-size:33px;line-height:1.2;letter-spacing:-.6px;margin:52px 0 32px;font-weight:800}
  .film .right{width:370px;display:flex}.film .phone{color:#14231C;border-color:#0B1F17;display:flex;flex-direction:column}.film .chat{flex:1}
  .box{background:#fff;padding:12px 16px;font-size:14.5px}.box i{color:#8A978F;font-style:normal}
  .deal{background:#fff;color:#14231C;border-radius:16px;padding:16px 18px;border:3px solid #fff}.deal small,.deal b,.deal span{display:block}.deal small{color:#6B7B72;margin-bottom:5px}
  .deal span{margin-top:12px;font-weight:700}.deal.no{border-color:#E8806A}.deal.no span{color:#B93A20}.deal.yes{border-color:#FFC93C}.deal.yes span{color:#2C7A54}`;
const banner = `<div class="banner"><h1>${tag(84)}Sheytoon Deal Agent</h1><h2>The deals you want,<br><em>at your price.</em></h2>
  <p>A Telegram bot that checks RedFlagDeals every minute and messages you only when it matters.</p>
  <div class="pills"><span>Checks every minute</span><span>Your budget</span><span>No server</span></div>${phone([typed[0], ...alerts.slice(0, 1), ...shoes])}</div>`;
const sheet = (...phones) => `<div class="sheet">${phones.join("")}</div>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 2 });
const draw = async (name, html) => {
  await page.setContent(`<meta charset="utf-8"><style>${css}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  await page.locator("body > div").screenshot({ path: new URL(`../docs/${name}.png`, import.meta.url).pathname });
};
await draw("banner", banner);
await draw("budgets", sheet(phone(choose, "Tap a price…"), phone(typed, "…or just type it"), phone(alerts, "Only deals that fit arrive")));
await draw("screens", sheet(phone(menu, "Main menu"), phone(list, "Interests"), phone(quiet, "Quiet hours")));

// ---------------------------------------------------------------- the moving picture (needs ffmpeg)
const folder = mkdtempSync(tmpdir() + "/deal-agent-");
const frames = [];
const sent = typed[1], alert = alerts[0], saved = { ...sent, reply_markup: undefined };
const deal = (store, title, fits) => `<div class="deal ${fits === undefined ? "" : fits ? "yes" : "no"}"><small>New on RedFlagDeals</small><b>${store} · ${title}</b>${
  fits === undefined ? "" : `<span>${fits ? "✓ Under $150: sent" : "✕ Over $150: not sent"}</span>`}</div>`;
const film = async (seconds, heading, body, messages, typing = "") => {
  await page.setContent(`<meta charset="utf-8"><style>${css}</style><div class="film"><div class="left"><h2>${heading}</h2>${body}</div>
    <div class="right">${phone(messages).replace("</div></div></figure>", `</div><div class="box">${typing || "<i>Message</i>"}</div></div></figure>`)}</div></div>`);
  await page.evaluate(() => document.fonts.ready);
  const file = `${folder}/${frames.length}.png`;
  await page.locator(".film").screenshot({ path: file });
  frames.push([file, seconds]);
};
const [WANT, OVER, FITS] = ["Say what you want,<br>and your price.", "Too expensive?<br>Your phone stays quiet.", "The right price?<br>You get a message."];
const text = typed[0].text, costly = ["Best Buy", "AirPods Pro 3 $299.99"], good = ["Costco", "AirPods 4 $129.99"];
await film(0.9, WANT, "", []);
for (let i = 1; i <= text.length; i++) await film(0.09, WANT, "", [], text.slice(0, i) + "|");
await film(0.5, WANT, "", [typed[0]]);
await film(1.8, WANT, "", [typed[0], saved]);
await film(1.4, OVER, deal(...costly), [typed[0], saved]);
await film(2.2, OVER, deal(...costly, false), [typed[0], saved]);
await film(1.2, FITS, deal(...good), [typed[0], saved]);
await film(0.6, FITS, deal(...good, true), [typed[0], saved]);
await film(3.6, FITS, deal(...good, true), [typed[0], saved, alert]);
await browser.close();
const last = frames.at(-1)[0];
writeFileSync(folder + "/list.txt", frames.map(([f, t]) => `file '${f}'\nduration ${t}\n`).join("") + `file '${last}'\n`);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", folder + "/list.txt", "-vf",
  "split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", "-fps_mode", "passthrough", "-loop", "0", new URL("../docs/demo.gif", import.meta.url).pathname]);
rmSync(folder, { recursive: true });
