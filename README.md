# 😎 Sheytoon Deal Agent

**A serverless Telegram bot that hunts Canadian deals 24/7 and sends instant, personalized alerts.**

It watches [RedFlagDeals](https://forums.redflagdeals.com/hot-deals-f9/) (Canada's largest deal community) every minute and notifies each user the moment a deal matches *their* interests — AirPods, Nike, PS5, Costco, anything.

👉 **Try it on Telegram:** [@sheytoon_deals_bot](https://t.me/sheytoon_deals_bot) *(invite-only: press Start and the owner approves you)*

---

## ✨ Features

- ⚡ **Instant replies** — Telegram webhooks, no polling (responds in under a second)
- ⏱ **Checks deals every minute** with Cloudflare Cron Triggers
- 👥 **Multi-user** — every user has their own interests and blocked words
- 🎁 **Ready from day one** — new users start with Amazon, Walmart, Best Buy and Costco (editable)
- 🔎 **Instant proof it works** — adding an interest immediately searches the last 3 hours of deals
- 🧠 **Smart matching** — a light stemmer matches word forms: *towel = towels, run = running, cookie = cookies*, different spacing: *PS5 = PS 5, Best Buy = BestBuy*, and other names of the same product: *PS5 = PlayStation 5, TV = television*
- 🎚 **Budgets** — set the most you want to pay for each interest (*"airpods under 150"* or *"airpods 80-150"*) and only hear about deals in that range
- 💰 **Careful prices** — the card shows the price you pay, not the discount (*"Save $100, now $499"* shows $499), and shows none when the title is unclear
- 🌙 **Quiet hours** — no alerts at night (default 11 PM–8 AM, editable per user); held deals arrive together when quiet hours end
- 🔐 **Invite-only** — the owner approves or denies new users with one tap
- ⭐ **Interactive UI** — inline buttons, quick-pick interests, rich deal cards with a "View deal" button and image preview
- 🧪 **Test search** — search current deals on demand
- 📰 **Two sources** — RFD Hot Deals forum + RFD editors' picks
- 🛡 **Secure** — webhook secret token, secrets stored encrypted, `/deleteme` lets users erase their data
- 💸 **Runs free** on the Cloudflare Workers free plan, with no server to maintain

## 🏗 Architecture

```
 Telegram user ──message/button──▶ Telegram ──webhook (secret token)──▶ Cloudflare Worker: fetch()
                                                                              │
 RedFlagDeals RSS ◀──every minute── Cloudflare Cron ──▶ Cloudflare Worker: scheduled()
                                                                              │
                                                     Cloudflare KV (users, interests, seen deals)
                                                                              │
 Telegram user ◀──────────── deal alert (HTML card + button) ◀────────────────┘
```

| Part | Technology |
|---|---|
| Runtime | Cloudflare Workers (JavaScript, ES modules) |
| Scheduling | Cloudflare Cron Triggers (`* * * * *`) |
| Storage | Cloudflare Workers KV |
| Messaging | Telegram Bot API (webhooks, inline keyboards, HTML formatting) |
| Data source | RSS / Atom feeds |

**Design notes**
- Each user has their own KV key, so two people changing something at the same moment can't overwrite each other.
- If Telegram is busy or offline, the deal stays in the user's queue and is sent again a minute later, for up to 24 hours.
- At most 40 messages are sent per run, because the free plan allows 50 outside requests. The rest follow a minute later.
- The timer reads every user once a minute. The free plan's 100,000 KV reads a day are enough for roughly 60 users.
- KV writes happen only when data changes, which keeps the bot well inside the free plan (1,000 writes/day).
- A brand-new feed is "remembered" on its first read, so users never get flooded with old posts.
- Keyword matching is whole-word and case-insensitive, with a small stemmer for plurals, *-ing* and *-ed* forms, plus per-user exclusion words.
- A budget always counts: with *amazon* and *airpods under 150*, AirPods for $199 on Amazon are not sent.
- Many titles have no clear price. For products with a budget, those deals are sent with a "Price not shown" note, or skipped if the user prefers. Prices in US dollars or per month can't be compared with a budget, so they count as unclear too.
- Other names of a product come from a short fixed list (`SAME` in `src/worker.js`) with exact matches only, because near matches would bring wrong deals.
- `/deleteme` erases the user, their waiting deals and their copy in the two-week upgrade backup. A declined user's Telegram ID is kept, so the same request isn't sent again.
- Deals found during a user's quiet hours are queued in KV and delivered together when the quiet period ends, or within a minute if the user turns quiet hours off.

## 🤖 Bot commands

| Command | What it does |
|---|---|
| `/menu` | Main menu with buttons |
| `/add word` *(or just type a word)* | Follow an interest |
| `/list` | Your interests (tap ❌ to remove) |
| `/budget` *(or type `airpods under 150`)* | Set the most you want to pay for an interest; `airpods any price` removes it |
| `/test word` | Search current deals now |
| `/quiet 23 8` · `/quiet off` | Set or turn off quiet hours |
| `/block word` · `/unblock word` | Ignore deals containing a word |
| `/stop` · `/start` | Pause or resume alerts |
| `/privacy` · `/deleteme` | See what is stored · erase your data |
| `/users` *(owner)* | List users; approve, deny or remove them |

## 🚀 Deploy your own copy (about 10 minutes, free)

1. **Create a bot:** in Telegram, message [@BotFather](https://t.me/BotFather) → `/newbot` → copy the token.
2. **Get your chat ID:** message [@userinfobot](https://t.me/userinfobot) and copy your ID (you'll be the owner).
3. **Install Wrangler and log in** (needs [Node.js](https://nodejs.org)):
   ```bash
   npm install -g wrangler
   wrangler login
   ```
4. **Create the storage** and paste the printed `id` into `wrangler.toml`:
   ```bash
   wrangler kv namespace create DB
   ```
5. **Add your secrets:**
   ```bash
   wrangler secret put TELEGRAM_TOKEN
   wrangler secret put OWNER_ID
   ```
6. **Deploy:**
   ```bash
   wrangler deploy
   ```
7. **Connect Telegram:** open `https://<your-worker>.workers.dev/setup` in a browser. You should see four ✅ lines. If the bot ever stops answering while alerts still arrive, open this address again. The bot checks its connection once a day and tells the owner if it is lost.
8. Open your bot in Telegram and press **Start** 🎉

> 💡 No terminal? You can also create the Worker in the Cloudflare dashboard (Workers & Pages → Create → Hello World), paste `src/worker.js`, then add the KV binding `DB`, the two secrets, and a Cron Trigger for every minute in **Settings**.

**Customize:** change the feeds (any RSS/Atom feed works) and the quick-pick interests at the top of `src/worker.js`.

## 🧪 Tests

```bash
npm test
```

The tests run the whole bot against a pretend Cloudflare, Telegram and RedFlagDeals, so they never message a real user. They need only Node.js 22 and no packages, and GitHub runs them on every change.

## 🗺 Project history

This project started as a local Python script on Windows, then moved to GitHub Actions (scheduled runs), and finally to Cloudflare Workers for true real-time, serverless operation.

## 👤 Author

**Soroush** — Montreal, Canada

## 📄 License

[MIT](LICENSE)
