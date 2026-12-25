<p align="center">
  <a href="https://t.me/sheytoon_deals_bot"><img src="docs/banner.png" alt="Sheytoon Deal Agent: the deals you want, at your price" width="100%"></a>
</p>

<h3 align="center">A Telegram bot that checks Canadian deals every minute and messages you only when one fits your interests and your budget.</h3>

<p align="center">
  <a href="https://t.me/sheytoon_deals_bot"><b>💬 Open the bot: @sheytoon_deals_bot</b></a><br>
  Free, no ads · by invitation: press Start and I approve you
</p>

<p align="center">
  <a href="https://github.com/Djsoroush/sheytoon-deal-agent/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/Djsoroush/sheytoon-deal-agent/actions/workflows/tests.yml/badge.svg?branch=main"></a>
  <img alt="Runs on Cloudflare Workers" src="https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white">
  <img alt="No packages" src="https://img.shields.io/badge/stack-JavaScript%20·%20no%20packages-15171C">
</p>

## The problem

Good deals sell out fast, and on a busy forum like [RedFlagDeals](https://forums.redflagdeals.com/hot-deals-f9/) most of
them are for things you don’t need. You can read the forum all day, or miss the one deal you were waiting for.

**The goal:** you say once what you want and how much you would pay. After that, your phone stays quiet until a deal fits.

**Today:** the bot has been live since October 2026. Eight people have joined by invitation.

<p align="center"><img src="docs/demo.gif" alt="Typing airpods under 150: a deal at $299.99 is not sent, a deal at $129.99 arrives" width="80%"></p>

## Why I built it

I love finding a good deal, and Canada has a lot of them, especially local ones. No one can follow them all. So I turned
the problem around: instead of me searching for deals, a smart assistant follows my interests and brings the right ones
to me.

This is my first project, and it set the way I want to work: see a real problem, have an idea, and turn it into
something people can use. It is live, and people use it today.

## What is new, and what is not

Keyword alerts are not new. [RedFlagDeals](https://loanscanada.ca/money/redflagdeals-review/) has them, and
[Slickdeals](https://slickdeals.net/deal-alerts/) can also filter by store and rating. If you only want an email for one
word, they are enough. This bot adds what I did not find in the descriptions of their alerts:

| | Usual keyword alerts | This bot |
|---|---|---|
| **Price** | No price limit mentioned | A maximum or a range for each product |
| **Words** | You think of every spelling yourself | *PS5* also finds *PlayStation 5* and *PS 5* |
| **Night** | Not mentioned | Quiet hours, then everything together in the morning |
| **Setup** | An account and a form | Type `airpods under 150` in a chat |

## Three things I am proud of

### 🎯 It reads a deal title the way a shopper does

Deal titles are written by people, so they are messy. The bot finds the price you really pay: in *“Save $60 on Nike
running shoes, now $89.99”* it shows $89.99, not $60. It knows that *PS5* and *PlayStation 5* are the same product and that
*towel* also means *towels*. When a price is not clear, it says so instead of guessing.

Type `airpods under 150`, and AirPods at $199 never reach your phone.

<p align="center"><img src="docs/budgets.png" alt="Setting a budget by tapping or typing, and the alerts that arrive" width="100%"></p>

### 📬 A deal waits instead of getting lost

If Telegram is busy, or it is 3 AM and your quiet hours are on, the deal waits in your own queue, for up to 24 hours, and arrives later.
The bot also checks its own connection once a day and warns me if Telegram stops talking to it.

### 🧪 The tests run the whole bot without messaging anyone

The bot has real users, so I can’t try new code on them. The tests start the complete bot inside a pretend Cloudflare,
Telegram and RedFlagDeals, then type messages, tap buttons and move the clock.

They exist for a reason: a review of the first version found real mistakes, such as showing the discount as the price and
losing a deal when Telegram was busy. Those cases are now among the [141 tests](test/bot.test.js) that run on every
change.

## What it looks like

<p align="center"><img src="docs/screens.png" alt="The main menu, the list of interests and the quiet hours" width="100%"></p>
<p align="center"><sub>These are the bot’s real messages and buttons, drawn by a script with sample deals. No real chat is shown.</sub></p>

**Main features:** interests and ignored words, a budget for each interest, quiet hours, one-tap quick picks, a search of
current deals, approval of new users by the owner, a photo for everyone (sent by the owner), and `/deleteme` to erase your data.
[See all the features and commands](docs/FEATURES.md).

## How it works

```mermaid
flowchart LR
    R["📰 RedFlagDeals<br/>public feeds"] -->|every minute| W["☁️ Cloudflare Worker<br/>match, check the price"]
    W <--> K["🗄 Cloudflare KV<br/>users, waiting deals"]
    W -->|deal alert| T["💬 Telegram"]
    T -->|messages and taps| W
```

| Choice | Why |
|---|---|
| **No server** | Cloudflare starts the code when a message arrives and once a minute, so there is nothing to maintain and it runs on the free plan. |
| **One storage entry per user** | Two people changing something at the same moment can’t overwrite each other. |
| **At most 40 messages per run** | The free plan allows 50 outside requests each time. The rest follow a minute later. |
| **A short list of product names, exact matches only** | Looser matching would find more deals, but also wrong ones. |
| **Little personal data** | Telegram ID, name, interests and settings. No chat history is kept. |

**Built with:** JavaScript, Cloudflare Workers, KV and Cron Triggers, the Telegram Bot API and GitHub Actions.
More detail: [how it runs, and how to start your own copy](docs/MAINTAINING.md).

## Focused on purpose

- **One source, checked every minute.** The bot follows RedFlagDeals closely. Other sources with a public feed can be added
  to the same list.
- **Clear about prices.** It reads the title of each deal. When the title has no clear price, the bot says so and
  lets you decide.
- **Free to run, with room to grow.** Eight people have joined, and the free plan has room for about 60. The next
  step for more people is a database that answers “who wants this deal?” in one question.

## My part

**I led this project from the idea to the live product.**

- **Product:** I decided what the bot does and who can use it.
- **Decisions:** I set the order of the work and approved each plan before it was built.
- **Launch:** I put the new versions online myself, then tried the live bot to find what was still missing.
- **Privacy:** I set the rule that private data is checked before anything becomes public.

## What I learned

**An idea does not have to wait.** I learned to go from a thought to a working product, one clear step at
a time: first a Python script on my computer, then scheduled runs on GitHub, and now Cloudflare, where the bot answers
right away.

**The direction is still my job.** Building can go quickly, but someone has to choose the problem, decide what matters and
check the result. This project gave me a clear way to do that, and I use it for my next ideas.

## Ideas for next

- More deal sources than RedFlagDeals
- French messages
- A database, so the bot can serve more people

## License

[MIT](LICENSE)
