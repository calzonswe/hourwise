# Off-peak

See whether **hourly metering** saved you money compared with a **monthly-average contract**, using your own Tibber data.
Runs on your own server. Your Tibber token never leaves it.

Works for Swedish Tibber customers (price areas SE1–SE4).

## What you need

- A computer or home server with **Docker** and **docker compose** installed.
- A **Tibber account** with a home that has an electricity meter.

## Setup (first time)

1. **Get the code**

   ```bash
   git clone https://github.com/calzonswe/off-peak.git
   cd off-peak
   ```

2. **Create a Tibber token.** Go to <https://developer.tibber.com>, sign in, open *Settings → Access token* and create one. Copy it.

3. **Create your settings file.**

   ```bash
   cp .env.example .env
   ```

   Open `.env` in a text editor and paste your token after `TIBBER_TOKEN=`. Change `HOST_PORT` if port 3000 is taken.

4. **Start Off-peak.**

   ```bash
   docker compose up -d --build
   ```

   The first build takes a few minutes. Then open `http://<your-server>:3000`.

## Everyday use

| I want to… | Run |
|---|---|
| Start | `docker compose up -d` |
| Stop | `docker compose down` |
| Restart | `docker compose restart` |
| See if it's healthy | `docker compose ps` (look for `healthy`) |
| See the logs | `docker compose logs -f --tail=200` (Ctrl+C to leave) |

## Updating

```bash
git pull
docker compose up -d --build
```

Your `.env` is kept. Nothing else needs migrating.

## Backup and restore

Off-peak **stores no data on disk**: everything is fetched from Tibber and eSett when you open it, and kept in memory only. Past months are kept in memory until a restart, but only once they ended more than 72 hours ago (Tibber and eSett can still correct data for a few days). Anything newer is refreshed every hour.

- **Backup:** keep a copy of your `.env` file somewhere safe (it holds your token; treat it like a password).
- **Restore:** clone the code again, put your `.env` back, run `docker compose up -d --build`.

## Logs

Logs are written by Docker and rotated automatically (3 files of 10 MB).
View them with `docker compose logs -f`. Every problem leaves one clear line, for example:

| Log line | Meaning | What to do |
|---|---|---|
| `tibber token not set – see README "Setup"` | `.env` has no token | Add `TIBBER_TOKEN`, then `docker compose up -d` |
| `tibber rejected token (401)` | Token expired or revoked | Create a new token, update `.env`, restart |
| `tibber request failed` | Tibber unreachable | Usually temporary; the page has a *Try again* button |
| `tibber rate limited, retried` | Tibber asked us to slow down | Usually clears by itself; use *Try again* |
| `esett profile missing for <area> <period>: <reason>` | Area data not published yet | Normal for the most recent days; the page says so |

After a successful start you will see `off-peak started, version <v>, listening on :8080`.

Set `LOG_LEVEL=debug` in `.env` for more detail.

## What happens when…

- **…the server restarts or loses power?** Docker starts Off-peak again automatically (`restart: unless-stopped`). The in-memory cache is simply rebuilt.
- **…Tibber is down?** Months you already opened stay visible; others show *Try again*.
- **…the area data is late?** Your own numbers are shown; the comparison appears once eSett publishes.

## Known limitations

- Off-peak has so far been tested against **fake Tibber and eSett data only**. The live check against the real APIs (`tools/probe`) will be run once a Tibber token is available. Until then, treat the numbers as unverified and compare "Total spot cost" with your Tibber invoice.
- Data resolution is **hourly** by default. Whether 15-minute data is supported has not been checked against the live API.

## Security

- Keep Off-peak on your home network or behind your reverse proxy with authentication. Anyone who can open the page can see your consumption.
- The token stays on the server and is never sent to the browser or written to logs.

## For developers

```bash
yarn install
yarn dev                 # frontend on :3000, proxies /api to :8080
make test                # frontend tests (two time zones) + Go vet and tests (Go runs in Docker)
make -C server test      # Go tests only (also run inside Docker)
```

UI check with fake data (no token needed): `docker compose -f docker-compose.verify.yml up --build`, then open <http://localhost:3001>.

The page is available in English and Swedish. It follows your browser language on first visit; use the language switch to change it.

Design and decisions: `docs/specs/`, `docs/plans/`, `docs/decisions.md`.

## License

Licensed under AGPL-3.0 (see `LICENSE`). Based on the original Off-peak by Daniel Högborg.
