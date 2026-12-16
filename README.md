# Gift Draw: Secret Santa name picker

A web app for drawing names for Secret Santa and other gift exchanges. It works like drawnames.in, with its own design.

## What it does

- **Create a group in a short wizard.** Enter your name and choose whether you take part. Add names (duplicates are refused, even when only the capitals or spacing differ). Set optional exclusions, then the occasion and group name, the date, a budget in ₹ and a message.
- **Exclusions with no dead ends.** The picker greys out any choice that would make a fair draw impossible, and the server checks again on save.
- **Invite by link.** Share one group link (copy it or send it on WhatsApp). Each person taps their own name, and once a name is taken nobody else can pick it. People can add themselves before the draw. The organiser can also send anyone their personal link.
- **Draw.** Draw instantly, or run a **live draw**: a 10 to 120 second countdown, after which everyone with their page open sees their name at the same moment. The server keeps each result hidden until the countdown ends.
- **Privacy.** Each person sees only the name they drew. The organiser never sees the pairs.
- **Wish lists.** Each person keeps a list of items with optional links. Only the person who drew them can see it.
- **Anonymous questions.** Givers can ask the person they're buying for a question, and that person can answer without knowing who asked.
- **Changes after the draw.** Adding or removing people, or editing exclusions, changes **as few pairs as possible** (a min-cost assignment). Anyone whose name changed sees a notice. A drawn group can't drop below 3 people.
- **Redraw everyone**, **start next year's draw** (same people and exclusions, and last year's pairs are avoided where possible), and **delete the group**.
- **No accounts.** Secret links are the keys. Links opened on a device are remembered on its home page.

## Draw rules

- Nobody draws themselves, and everyone gives and receives exactly once.
- Exclusions are one-way. Tick both ways for couples.
- A group needs between 3 and 100 people.
- Every valid outcome is equally likely: rejection sampling, with a fallback that builds a guaranteed-valid draw when the rules are very tight.

## Stack

Next.js 16 (App Router) and Redis (`ioredis`, via `REDIS_URL`). Each group is stored as one JSON document, written under a short per-group lock so that simultaneous joins and clicks can't lose updates. Data expires after 400 days.

## Run locally

```bash
cp .env.example .env.local      # REDIS_URL=redis://localhost:6379
npm install
npm run dev
```

## Tests

```bash
npm test            # draw engine + group logic against a real Redis (uses an isolated key prefix)
npm run build && npm start &
npm run test:e2e    # full browser run with Chrome (CHROME_PATH, BASE_URL)
```

## Deploy on Vercel

1. Import this repository into Vercel.
2. Under **Storage** (or Marketplace), add a Redis database and connect it to the project. This sets `REDIS_URL`.
3. Deploy.
