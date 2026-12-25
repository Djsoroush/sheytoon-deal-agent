# How it runs

[← Back to the project page](../README.md)

| File | What it is |
|---|---|
| `src/worker.js` | The whole bot: messages and buttons, matching, prices, the check every minute |
| `test/bot.test.js` | The tests |
| `test/fakes.js` | The pretend Cloudflare, Telegram and RedFlagDeals used by the tests and the pictures |
| `scripts/draw-pictures.mjs` | Draws the pictures in `docs/` from the bot's real messages, with sample deals |
| `wrangler.toml` | Cloudflare settings: the storage and the timer |

## Design notes

- Each user has their own KV key, so two people changing something at the same moment can't overwrite each other.
- If Telegram is busy or offline, the deal stays in the user's queue and is sent again a minute later, for up to 24 hours.
- At most 40 messages are sent per run, because the free plan allows 50 outside requests. The rest follow a minute later.
- A photo for everyone goes to 40 people at a time; with more users, the owner gets a button for the next part. The first tap removes the buttons, so a double tap can't send it twice.
- The timer reads every user once a minute. The free plan's 100,000 KV reads a day are enough for roughly 60 users.
- KV writes happen only when data changes, which keeps the bot well inside the free plan (1,000 writes/day).
- A brand-new feed is "remembered" on its first read, so users never get flooded with old posts.
- Keyword matching is whole-word and case-insensitive, with a small stemmer for plurals, *-ing* and *-ed* forms, plus per-user exclusion words.
- A budget always counts: with *amazon* and *airpods under 150*, AirPods for $199 on Amazon are not sent.
- Many titles have no clear price. For products with a budget, those deals are sent with a "Price not shown" note, or skipped if the user prefers. Prices in US dollars or per month can't be compared with a budget, so they count as unclear too.
- Other names of a product come from a short fixed list (`SAME` in `src/worker.js`) with exact matches only, because near matches would bring wrong deals.
- `/deleteme` erases the user, their waiting deals and their copy in the two-week upgrade backup. A declined user's Telegram ID is kept, so the same request isn't sent again.
- Deals found during a user's quiet hours are queued in KV and delivered together when the quiet period ends, or within a minute if the user turns quiet hours off.

## Deploy your own copy (about 10 minutes, free)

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

## Tests

`npm test` needs only Node.js 22 and no packages. GitHub runs it on every change.
