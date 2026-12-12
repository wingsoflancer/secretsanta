# 🎅 Secret Santa

A festive Secret Santa app built with **Node (Express)** and **React (Vite)**.

## Features
- **Make a group**: give it a name and add everyone's names.
- **👪 Enter family**: put people into families.
- **🎲 Roll your own name**: each person rolls for their own Secret Santa from their page. Nobody gets themselves, and every roll is checked so the people still to roll can always get a valid match (nobody gets stuck at the end). The group page shows who has rolled, never who they got.
  - **Do not include family**: the organiser can turn it on for everyone at any time, even after people have rolled
    (it then applies to everyone who hasn't rolled yet; anyone who already rolled keeps their match). It's only refused
    if someone still to roll would be left with nobody outside their family.
  - Members can also tick **"Don't give me anyone from my family"** on their own page, just for their own roll.
  - Families can be edited at any time too, unless the change would leave someone still to roll stuck.
  - **🔍 Check the draw (organiser only, needs the organiser password every time):** checks that nobody has
    themselves, nobody has two Santas, and the family rule / personal choices were followed, **without showing real
    names**. Everyone appears under a festive code name (❄️ Snowflake, 🦌 Dasher…) that's reshuffled on every check,
    so each code name should appear once on each side of the table. If something's wrong, **Re-roll the affected
    people** clears just those matches (still without naming anyone) so they can roll again. Rolls made before this
    feature existed can't be checked against the family rule (the app didn't record which rules applied then).
  - **Organiser draw**: the organiser can draw names for everyone, or just for the people who haven't rolled yet.
- **🎅 Who are you?**: everyone taps their own gift tag to open their page.
- **📜 Wishlist**: pick from ~3,000 real products pulled live from 14 free, key-less APIs, including a 🌈 Sensory Toys department (fidget, squishy & tactile, visual & light, calming, movement, sound): [DummyJSON](https://dummyjson.com), [Fake Store](https://fakestoreapi.com), [Makeup API](https://makeup-api.herokuapp.com), [Open Library](https://openlibrary.org), [Wikidata](https://www.wikidata.org), [Open Products Facts](https://openproductsfacts.org), [Open Food Facts](https://openfoodfacts.org), [Open Beauty Facts](https://openbeautyfacts.org), [iTunes](https://performance-partners.apple.com/search-api) albums & movies, [Steam](https://store.steampowered.com) & [CheapShark](https://www.cheapshark.com) games, [Scryfall](https://scryfall.com) collectible cards, and [Wikipedia](https://en.wikipedia.org) (sensory toys). Browse by department/category, search, or filter by price. Needs an internet connection; the catalog is cached for 6 hours in `server/product-cache.json`. Sources are configured in `server/products.js`.
  - **✍️ Add your own item**: anything that isn't in the catalog, with a name, an optional link (web addresses only)
    and an optional price in the group's currency. Your Secret Santa sees it like any other wishlist item.
- **See your recipient**: reveal who you're buying for and view their wishlist.
- **💱 Group currency (set by the organiser)**: each group can have its own currency, chosen when it's created and
  changeable on the group page. Everyone in that group sees prices, wishlist totals and the gift budget
  ("under 100") in it, so the budget is the same for all. Groups without one use each viewer's own currency.
- **💱 Different currencies**: outside groups (or in groups without a currency) pick from 160 currencies in the header, with popular ones at the top (it guesses yours from your browser and remembers your choice). Prices, price filters and wishlist totals are converted using live rates: [Frankfurter](https://frankfurter.dev) (European Central Bank) for ~30 major currencies, filled in by [ExchangeRate-API](https://www.exchangerate-api.com) for the rest. If one source is down, the other still works. Rates are cached for 12 hours in `server/rates-cache.json`.

## Run it
```bash
npm install
npm run dev        # API on :4646 + React on http://localhost:5225
```

Production:
```bash
npm run build
npm start          # serves everything on http://localhost:4646
```

Data is saved to `server/data.json`. You can change this with the `DATA_FILE` and `PORT` env vars.

## Deploy on Render (free)
Render's free web services lose their files on every restart (and sleep after ~15 minutes idle), so the
live site stores its data in a free external **Postgres** database. Locally nothing changes: without
`DATABASE_URL` the app keeps using `server/data.json`.

1. **Create a free database** at [neon.tech](https://neon.tech): sign up → *Create project* → copy the
   **connection string** (`postgresql://…?sslmode=require`). Neon's free tier doesn't expire
   (Render's own free Postgres is deleted after 30 days).
2. **Deploy:** in [Render](https://dashboard.render.com) choose **New → Blueprint**, connect GitHub and pick this
   repository. Render reads `render.yaml` (free plan, Node 24, build + start commands) and asks for
   `DATABASE_URL`: paste the Neon connection string. Or use
   [this link](https://render.com/deploy?repo=https://github.com/wingsoflancer/secretsanta).
3. When the deploy finishes, open the `https://…onrender.com` address Render shows. The first visit after the site
   has been idle takes about a minute while the free server wakes up.
4. *(Optional)* **Copy your local groups to the live site:** run `npm run db:import`. It uses `DATABASE_URL` from
   `.env.local` (written by `neon init`, see below) or asks you to paste the connection string. Logins aren't copied,
   so everyone logs in again. Add `-- --replace` to overwrite groups already there.

**Linked with the Neon CLI?** `neon init` saves the connection details in `.env.local` (git-ignored) and the project
link in `.neon`. The app itself only reads `.env`, so local development keeps using `server/data.json` and never
touches the live database.

Notes:
- Every push to `main` redeploys automatically.
- The app creates its own table (`app_state`) in the database on first start.
- Amazon.ae keys (optional) go in the Render service's **Environment** settings, not in the repository.
- On Render the app trusts Render's proxy, so login cookies are `Secure` over HTTPS and wrong-guess limits apply per visitor.

## Amazon.ae products (optional)
The app can add real Amazon.ae products (AED prices, Amazon links) to the gift catalog using Amazon's
**Creators API**, which replaced the retired Product Advertising API 5.0. It's off until you add credentials.

1. Join [Amazon Associates for Amazon.ae](https://affiliate-program.amazon.ae).
2. In Associates Central go to **Tools → Creators API → Create Application → Create Credential**. Copy the
   Credential ID and Secret (the secret is only shown once).
3. Copy `.env.example` to `.env` and fill in `AMAZON_CREDENTIAL_ID`, `AMAZON_CREDENTIAL_SECRET` and
   `AMAZON_PARTNER_TAG` (your tracking ID). `.env` is ignored by git.
4. Restart `npm run dev`. The server log shows `🛍️ Amazon.ae: N products` once it works.

Things to know (Amazon's rules):
- Prices are refreshed **every hour** and hidden once they're older than that. Other product data is dropped after a day.
  Wishlists don't store Amazon prices; they show the current price when the page loads.
- Links are used exactly as Amazon returns them, so your partner tag earns credit. The page shows the Amazon Associates
  disclosure wherever Amazon products appear.
- New accounts get 1 request/second and 8,640 requests/day; the hourly refresh uses about 20 requests.
  Amazon removes API access after 30 days without referred sales.
- What gets searched is set in `SEARCHES` in `server/amazon.js`.

## Privacy and logins (invite link + group PIN + personal PIN)
- **The organiser sends an invite link** (Share / WhatsApp / Email / Copy buttons on the group page) and **tells people
  the group PIN separately**. Opening the link shows "You're invited to …" and asks for the group PIN; the link alone
  isn't enough. The group PIN is set when the group is created and can be changed any time (people already in stay in).
  It's stored only as a hash, so if it's forgotten the organiser sets a new one.
- Without the link/code and group PIN, nobody can see the group, its names, or even try a personal PIN. The home page only
  lists groups joined on that device. Behind the link is a **group code** like `SNOW-4K7P`, which people can also type on
  the home page together with the group PIN. **New link & code** makes the old link stop working.
- Older groups without a group PIN can still be joined with the link/code alone until the organiser sets one
  (the group page shows a warning).
- **Each person logs in with a PIN.** After joining, they pick their name on "Who are you?" and choose a PIN
  (4+ characters) the first time; after that their page needs it. Only they can see who they're buying for and edit their wishlist.
  Nobody else, including the organiser, can see anyone's recipient.
- **Each group has an organiser password**, chosen when the group is created. Only the organiser can add/remove people,
  set families, change the rules, draw names, reset the draw, delete the group, see/change the code, or **reset a forgotten PIN**.
- **Groups created before codes existed** get one automatically. The server prints the codes of groups that have no
  organiser yet when it starts (`🔑 "My group" has no organiser yet. Its join code is …`); join with it and set the organiser password.
- Five wrong PIN/password tries lock that login for 5 minutes. Ten wrong group codes or group PINs from one network lock
  joining for 15 minutes, and 30 wrong group PINs for one group (from anywhere) lock joining that group for 15 minutes.
- On a shared device, **Log out** signs the person out but keeps the group joined, so the next person can pick their name.
  **Forget this group on this device** removes it completely.
- PINs and passwords are stored only as salted scrypt hashes. Logins use an HttpOnly cookie (30 days); only a hash of
  each session token is stored. Sessions live in `server/data.json`.
- **Log out** on shared devices (button on your page). Whoever sets a name's PIN first owns it, so share the link
  with each person and let them claim their own name; the organiser can reset a PIN if someone claims the wrong one.
- If you put the app on the internet, serve it over HTTPS so the login cookie is protected in transit.
