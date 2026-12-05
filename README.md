# Hourwise

See whether **hourly metering** saved you money compared with a **monthly-average contract**, using your own Tibber data.
Runs on your own server. Your Tibber token never leaves it.

Works for Swedish Tibber customers (price areas SE1–SE4).

Hourwise started as a fork of [Off-peak](https://github.com/dhogborg/off-peak) by David Högborg, who had the original idea. It has since been largely rebuilt, so it now has its own name.

![Hourwise month view: the verdict "You saved 42 kr" next to day-by-day and hour-of-day charts](docs/screenshots/month.png)

<details>
<summary>Dark mode (follows your computer's setting)</summary>

![Hourwise month view in dark mode](docs/screenshots/month-dark.png)

</details>

*Screenshots use made-up data.*

## What you need

- A computer or home server with **Docker** and **docker compose** installed.
- A **Tibber account** with a home that has an electricity meter.

## Setup (first time)

1. **Get the code**

   ```bash
   git clone https://github.com/calzonswe/hourwise.git
   cd hourwise
   ```

2. **Create a Tibber token.** Go to <https://developer.tibber.com>, sign in, open *Settings → Access token* and create one. Copy it.

3. **Create your settings file.**

   ```bash
   cp .env.example .env
   ```

   Open `.env` in a text editor and paste your token after `TIBBER_TOKEN=`. Change `HOST_PORT` if port 3000 is taken.

4. **Start Hourwise.**

   ```bash
   docker compose up -d --build
   ```

   The first build takes a few minutes. Then open `http://<your-server>:3000`.

   The version shown in the *About* panel is set by `make up` (it passes the current git version). Plain `docker compose up -d --build` works too, but About then shows `dev`.

## Everyday use

| I want to… | Run |
|---|---|
| Start | `docker compose up -d` |
| Stop | `docker compose down` |
| Restart (same settings) | `docker compose restart` |
| Apply a changed `.env` | `docker compose up -d` |
| See if it's healthy | `docker compose ps` (look for `healthy`) |
| See the logs | `docker compose logs -f --tail=200` (Ctrl+C to leave) |

**Changed `.env`?** `docker compose restart` keeps the old values. Run `docker compose up -d` instead; it recreates the container with the new `.env`. (`make restart` does this for you.)

## Day view

Shows a single day hour by hour, with Tibber's **15-minute prices**.

![Hourwise day view: "You saved 5.4 kr" next to an hour-by-hour chart with a stepped 15-minute price line](docs/screenshots/day.png)

- **Open it:** press **Day** (**Dag** in Swedish). It opens yesterday, the newest day Tibber has your usage for. The arrows step one day; you cannot step past yesterday.
- **The chart:** grey bars are your usage per hour. The stepped blue line is your price, which can change every 15 minutes (before October 2025 Tibber only had hourly prices, so older days look like plain hourly steps). The dotted line is a "typical home" that used the same total that day, spread like the average household in your area.
- **Usage is still hourly.** Tibber only offers your usage per hour, not per 15 minutes, so all kWh, cost and savings figures are hourly. That is also how hourly metering is billed.
- **How the savings are worked out:** your kWh that day × that month's contract price (the same monthly-average price the month view uses), against what you paid by the hour. The days of a month therefore add up exactly to the month figure.
- **This month's price is "so far":** the label says *Monthly contract price (December, so far)*. It can still move until the month ends, so a recent day's figure can change a little (or, on an unusually cheap or expensive day, more than a little) as eSett publishes the rest of the month.
- **First days of a month:** until eSett has published any area data for the month (usually about 2 days), the day shows your own numbers with *The comparison appears when eSett publishes the area data*.
- **If 15-minute prices cannot be fetched** (Tibber down), the chart shows hourly prices with a short note. Everything else still works. 15-minute prices are only kept in memory, never saved to disk.
- Amounts under 10 kr are shown with one decimal (for example *3.2 kr*), so small days do not round to 0.

## Week view

Shows a Monday–Sunday week (Swedish week numbers), laid out like the month view.

![Hourwise week view: "You saved 21 kr" with day-by-day and hour-of-day charts for week 48](docs/screenshots/week.png)

- **Open it:** press **Week** (**Vecka**). It opens the current week, shown as *Week 49 so far (30 Nov – 4 Dec)*. The arrows step one week. On a Monday the current week has no finished day yet, so step back one week to see last week.
- A week that spans two months uses each month's own contract price for its days, for example *Monthly contract price (November, December, so far)*.
- If only one of the two months has a contract price yet, the figure covers the days of that month and the sidebar says *Based on n of 7 days*.

## Year view

Shows a whole calendar year: how much electricity you used, what it cost, and whether hourly metering paid off compared with a monthly-average contract.

![Hourwise year view: "In 2026 you saved 483 kr" with a month-by-month chart of usage and savings](docs/screenshots/year.png)

- **Open it:** press **Year** (**År** in Swedish) in the row *Day · Week · Month · Year · Last 32 days*.
- **Change year:** the arrows step one year at a time. The current year shows "so far"; you cannot step into the future, and stepping back stops at the first year without data.
- **Open a month:** tap a month in the month-by-month chart (or focus it and press Enter) to see that month in month view.
- **Partial years:** only months with a comparison (that is, with eSett's area profile) are added up. The sidebar then says, for example, *Based on 2 of 12 months*. Months that could not be loaded are named, with *Try again*.
- **Area average price:** when only some months have an area profile, the label names them, for example *Area average price (Nov–Dec)* or *(Jan, Mar)*.
- **Why the year total can differ by a krona or two:** the year's "saved" or "paid extra" amount is the sum of the exact monthly amounts, before rounding. If you add up the rounded figures shown for each month yourself, you can end up 1–2 kr off. The year figure is the more exact one.
- The months load two at a time, so a year takes a little while the first time. With local storage on, finished months come straight from disk.

## Updating

```bash
git pull
docker compose up -d --build
```

Your `.env` is kept. Nothing else needs migrating.

## Local storage

Hourwise can keep a copy of your consumption and prices on your own server. Then months and years can still be shown when Tibber or eSett cannot be reached, and finished months do not have to be downloaded again.

- **It starts switched off.** Nothing is saved until you turn it on.
- **Turn it on:** open **Settings** in the top bar and switch on *Save data on this server*. The app then downloads your whole history slowly in the background (one month every 10 seconds, so Tibber is never hammered) and keeps it up to date every hour. Settings shows the progress.
- **Switch it off:** the app stops saving and stops using the saved copy, but the files stay. *Delete saved data* in Settings removes them (it asks first, and cannot be undone).
- **Password:** if you set `SETTINGS_PASSWORD` in `.env`, switching storage and deleting ask for it. If it is blank or missing, there is no password and anyone who can open the page can change these settings. Any characters work, also å, ä and ö; spaces at the start or end are ignored (in `.env` and when you type it). After changing `.env`, run `docker compose up -d`.
- **Where the files are:** in a Docker volume called `hourwise-data` (mounted at `/data` inside the container). Run `docker volume inspect hourwise-data` to see where it lives on disk. About 100 KB per month.
- **Careful:** `docker compose down -v` (with `-v`) **deletes the volume and all saved data**. Plain `docker compose down` does not.
- **Not encrypted:** the files are plain text (JSON). Protect the server itself.
- If the disk is full or `/data` cannot be written, the app keeps working without saving and Settings says so.

## Moving from the old Off-peak name

Earlier versions were called Off-peak and kept their data in a volume called `off-peak-data`. Hourwise uses `hourwise-data`, which starts empty. To bring your saved data along, run this once (it only reads the old volume and leaves it untouched):

```bash
docker run --rm -v off-peak-data:/from:ro -v hourwise-data:/to alpine sh -c 'cp -a /from/. /to/ && chown -R 10001 /to'
```

Then start Hourwise as usual. When you are happy that everything is there, you can remove the old volume with `docker volume rm off-peak-data` (this cannot be undone). If you skip the copy, switch storage on in Settings and the history is downloaded again.

## Backup and restore

Your saved data is in the `hourwise-data` volume. Keep a copy of your `.env` as well (it holds your Tibber token and password; treat it like a password).

**Backup** (writes `hourwise-data-<today>.tar.gz` into the folder you are in):

```bash
docker run --rm -v hourwise-data:/data:ro -v "$PWD":/backup alpine tar czf /backup/hourwise-data-$(date +%F).tar.gz -C /data .
```

The backup file is created owned by root. To own it yourself: `sudo chown $USER hourwise-data-*.tar.gz`.

**Restore** (replaces everything in the volume with the backup; replace `YYYY-MM-DD` with the date in the file name). The command first checks that the backup file exists and can be read; if not, it stops and changes nothing:

```bash
docker compose stop
docker run --rm -v hourwise-data:/data -v "$PWD":/backup alpine sh -c 'f=/backup/hourwise-data-YYYY-MM-DD.tar.gz; test -f "$f" && tar tzf "$f" >/dev/null && find /data -mindepth 1 -delete && tar xzf "$f" -C /data && chown -R 10001 /data'
docker compose up -d
```

If the server is lost completely: clone the code again, put your `.env` back, restore the backup as above (run `docker compose up -d --build` first so the volume exists, then `docker compose stop`), and start again. Without a backup, switch storage on again and the history is downloaded anew.

## Logs

Logs are written by Docker and rotated automatically (3 files of 10 MB).
View them with `docker compose logs -f`. Every problem leaves one clear line, for example:

| Log line | Meaning | What to do |
|---|---|---|
| `tibber token not set – see README "Setup"` | `.env` has no token | Add `TIBBER_TOKEN`, then `docker compose up -d` (not `restart`) |
| `tibber rejected token (401)` | Token expired or revoked | Create a new token, update `.env`, run `docker compose up -d` |
| `tibber request failed` | Tibber unreachable | Usually temporary; the page has a *Try again* button |
| `tibber rate limited, retried` | Tibber asked us to slow down | Usually clears by itself; use *Try again* |
| `serving saved data for …` | Tibber or eSett could not be reached, so a saved copy was shown | Usually temporary; the page shows when the copy was saved |
| `could not save …` | The disk is full or `/data` is not writable | Free space or check the volume; the app keeps working without saving |
| `… is unreadable; renamed to .corrupt …` | A saved file was damaged | Nothing; it is set aside and downloaded again |
| `storage update stopped: …` | The background download hit an error (for example Tibber unreachable) | It tries again at the next hourly pass; Settings shows when |
| `esett profile missing for <area> <period>: <reason>` | Area data not published yet | Normal for the most recent days; the page says so |

After a successful start you will see `hourwise started, version <v>, listening on :8080`.

Set `LOG_LEVEL=debug` in `.env` for more detail, then run `docker compose up -d` to apply it.

## What happens when…

- **…the server restarts or loses power?** Docker starts Hourwise again automatically (`restart: unless-stopped`). The in-memory cache is simply rebuilt. With storage on, the background download continues where it stopped (progress is simply the files on disk); half-written files are cleaned up at start.
- **…Tibber is down (or the internet)?** With storage switched on, every saved month and the last 32 days (if those months are saved) are still shown, with a note *Saved data from …*. This also works after a restart during the outage; the home picker then shows the home ID instead of the address. With storage off, months you already opened since the last start stay visible; others show *Try again*. If Tibber rejects the token, the setup screen is shown either way.
- **…the area data is late?** Your own numbers are shown; the comparison appears once eSett publishes.

## Known limitations

- Checked against real Tibber and eSett data and a real invoice (November 2026): "Energy cost" matched the invoice's spot price plus per-kWh surcharges, incl. VAT, within 2 kr. The monthly fee is not part of it. Tibber only provides hourly usage, so on a quarter-hour contract the app can differ from the invoice by a few kronor.
- Data resolution is **hourly**: Tibber only provides hourly usage (checked December 2026: the API refuses 15-minute usage). Quarter-hour prices exist and are shown in the Day view, but every calculation uses the hourly price, which is their average.

## Security

- Keep Hourwise on your home network or behind your reverse proxy with authentication. Anyone who can open the page can see your consumption.
- **Do not expose it directly to the internet.** The settings password is a small safeguard for a home network, not a login: the 1 second delay after a wrong password only slows down guessing one attempt at a time. If you want access from outside, put it behind a reverse proxy with its own login.
- **Reverse proxy:** it must pass on the original `Host` header (most do by default; in nginx: `proxy_set_header Host $host;`). The app refuses settings changes whose `Origin` (the address of the page sending it) does not match the `Host` (the address the request was sent to); this blocks ordinary requests sent by other websites. If switching storage in Settings fails behind a proxy, check this first.
- **It does not stop "DNS rebinding":** a trick where a harmful website makes its own name point at your server, so your browser treats the app as part of that website. If your network is not fully trusted (guests, shared Wi-Fi), set `SETTINGS_PASSWORD`: such a page cannot know it, so it cannot switch storage or delete saved data. It can still read your consumption, like anyone who can open the page.
- Saved files are not encrypted.
- The token stays on the server and is never sent to the browser or written to logs.

## For developers

```bash
yarn install
yarn dev                 # frontend on :3000, proxies /api to :8080
make test                # frontend tests (two time zones) + Go vet and tests (Go runs in Docker)
make -C server test      # Go tests only (also run inside Docker)
```

`yarn dev` needs the Go server running on :8080. Build it and run it with the token from `.env`:

```bash
yarn build               # the Go server serves the built page from build/
make -C server build     # writes server/bin/hourwise
set -a; . ./.env; set +a
./server/bin/hourwise -static build
```

(`yarn dev` then proxies to it. No Go installed? Run it in Docker instead: `docker run --rm -p 8080:8080 --env-file .env -v "$PWD":/src -w /src/server golang:1.25-alpine go run . -static ../build`; it listens on :8080.)

To check the live Tibber and eSett field names with your token (`tools/probe`):

```bash
docker run --rm --env-file .env -v "$PWD/tools/probe":/src -w /src golang:1.25-alpine go run .
```

UI check with fake data (no token needed): `docker compose -f docker-compose.verify.yml up --build`, then open <http://localhost:3001>. Stop it with `docker compose -f docker-compose.verify.yml down`; it has its own project name (`hourwise-verify`) and data volume, so this never stops or removes the real app.

The README screenshots (`docs/screenshots/`) are taken from this fake-data setup, so no real usage is published. Retake them with any browser at 1280 × 900: `?month=2026-11` (light and dark) and `?year=2026`.

The page is available in English and Swedish. It follows your browser language on first visit; use the language switch to change it.

Design and decisions: `docs/specs/`, `docs/plans/`, `docs/decisions.md`.

## License

Licensed under AGPL-3.0 (see `LICENSE`). Based on the original Off-peak by David Högborg (github.com/dhogborg/off-peak).
