# All the features

[← Back to the project page](../README.md)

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
- 📣 **A photo for everyone** — the owner sends the bot a photo with a caption, checks the preview and taps one button; it arrives without a sound for people who are paused or in quiet hours
- ⭐ **Interactive UI** — inline buttons, quick-pick interests, rich deal cards with a "View deal" button and image preview
- 🧪 **Test search** — search current deals on demand
- 📰 **Two sources** — RFD Hot Deals forum + RFD editors' picks
- 🛡 **Secure** — webhook secret token, secrets stored encrypted, `/deleteme` lets users erase their data
- 💸 **Runs free** on the Cloudflare Workers free plan, with no server to maintain

## Commands

Everything also works with buttons: send `/menu`.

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
| A photo with a caption *(owner)* | Preview it, then send it to everyone |
