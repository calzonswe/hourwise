# Local data storage — design

- **Status:** Implemented 2026-12-05 (approved 2026-12-05; deviations recorded in `docs/decisions.md`).
- **Used by:** the year view (`docs/specs/2026-12-05-year-view-design.md`). Build order: this storage first, then the year view.
- **Builds on:** `docs/specs/2026-12-04-modernize-and-redesign-design.md` (server, caching rules, error codes, UI patterns).

## Goal

Keep the household's data on the home server, so months and years can still be shown when Tibber or eSett cannot be reached, and settled months no longer have to be fetched again. The user turns it on and off in the app.

## Decisions (from the brainstorm)

| Question | Chosen | Rejected |
|---|---|---|
| What is saved | Everything, automatically: full history downloaded slowly in the background, then kept up to date | Only months the user opens; everything on a button press only |
| What "off" means | Pause: stop collecting and stop using the saved copy; files stay. Deleting is a separate button with confirmation | Off deletes everything; off only stops collecting |
| Who may change settings | Optional `SETTINGS_PASSWORD` in `.env`; blank or missing means no password. Viewing is never password-protected | No password; settings only in `.env` |
| Where settled months come from | From disk once settled (ended ≥ 72 h ago and complete); newer data fetched fresh and saved; saved copy used when a fetch fails | Always fetch fresh with disk only as fallback; always from disk |
| How it is stored | Plain JSON files, one per home and month, on a named Docker volume | SQLite (new dependency, backup needs care); embedded key-value store (new dependency, unreadable files) |
| Default | Off on a fresh install | On |

## What the user sees

### Settings panel
- A **"Settings"** ("Inställningar") button in the top bar next to About opens a panel built like the About panel (same sheet, focus handling, Escape and outside-click to close, `inert` background).
- **Local storage** section:
  - **On/Off switch** (`role="switch"`, labelled "Save data on this server" / "Spara data på den här servern"), with a one-sentence explanation of what it does.
  - **Status lines**, each only when it applies:
    - "Saved: Aug 2021 – Dec 2026 (65 months, 6.1 MB)"
    - "Downloading history: 23 of 65 months…" (while the history download runs; the total is an estimate until the first empty month is found, shown as "23 months so far…")
    - "Last update: today 06:12"
    - "Last attempt failed at 06:12: Tibber couldn't be reached. Trying again at 07:12."
    - "Saving is not possible: the disk is full (or: cannot write to /data). The app still works, without saving."
    - "Storage is off. 65 saved months are kept." (when off and files exist)
  - **"Delete saved data"** button, enabled when files exist. Confirmation dialog: "Delete 65 saved months? This cannot be undone. Data still available from Tibber can be downloaded again." Buttons "Delete" (destructive style) and "Cancel" (default focus).
- **Password**: when `SETTINGS_PASSWORD` is set, switching and deleting first ask for it in the panel. The browser keeps it in memory for the open panel only (not in localStorage or the URL). Wrong password: "Wrong password." The server waits 1 s before every refused attempt.
- The panel shows the storage status on open and refreshes it every 5 s while the history download is running.

### Month and year views
- When a **saved copy stands in for a failed fetch**, the sidebar notes say: "Saved data from 2 Dec, 14:05 – Tibber couldn't be reached." ("Sparad data från 2 dec. 14:05 – Tibber gick inte att nå."; eSett variant: "… – eSett couldn't be reached.")
- A settled month read from disk in normal operation shows **no note**: it is final and identical to what Tibber and eSett would return.
- With storage off, the app behaves exactly as before this feature.

## Server

### Files
- Named volume `off-peak-data` mounted at `/data` in `docker-compose.yml`. The Dockerfile creates `/data` owned by the app user (uid 10001) so a new named volume is writable.
- Layout:
  - `/data/settings.json` — `{"version":1,"enabled":true}`
  - `/data/homes/<homeID>/<YYYY-MM>.json` — one month.
- The home ID is used as a folder name only after checking it against the homes Tibber returned and against `^[A-Za-z0-9-]+$`; anything else is refused (no path traversal).
- Month file content:
  ```json
  {
    "version": 1,
    "home": "<homeID>",
    "month": "2026-11",
    "fetchedAt": "2026-12-05T06:12:00Z",
    "settled": true,
    "response": { "...": "the same periodResponse the API returns for this month" }
  }
  ```
  Storing the API response means a saved month is served exactly as a fetched one, including `profileCorrections` and `gaps`.
- **Format version:** a file whose `version` the app does not know is treated as missing (logged, re-downloaded, then replaced).
- **Safe writing:** write to `<name>.tmp` in the same folder, `fsync` the file, rename over `<name>`, `fsync` the folder. A leftover `.tmp` from a power cut is deleted at start-up.
- **Unreadable file** (invalid JSON, wrong home or month inside): renamed to `<name>.corrupt`, logged as a warning, treated as missing.
- **Size:** about 100 KB per month; about 6 MB for this account's history since 2021.

### Settings
- `settings.json` is read at start-up; missing means off. Changes are written with the same safe-write procedure.
- `SETTINGS_PASSWORD` comes from the environment. Empty or unset means no password. It is compared in constant time (`crypto/subtle`), never logged, never sent to the browser. The status endpoint only says whether a password is required.

### API
| Method and path | Purpose | Password |
|---|---|---|
| `GET /api/storage` | Status: `enabled`, `passwordRequired`, `months`, `firstMonth`, `lastMonth`, `bytes`, `downloading` (`{done, total \| null}` or null), `lastUpdate`, `lastError` (`{at, code, retryAt}` or null), `writeError` (code or null) | No |
| `PUT /api/storage` with `{"enabled": true\|false}` | Turn on or off; persisted in `settings.json` | Yes, in header `X-Settings-Password` |
| `DELETE /api/storage/data` | Delete all month files (not `settings.json`) | Yes |

- Wrong or missing password when one is required: HTTP 403 `{"error":"wrong_password"}` after a 1 s delay.
- Write failures: HTTP 500 `{"error":"storage_write_failed"}`, logged with the OS error.
- Changing requests use only `PUT` and `DELETE`. Browsers send those from another website only after a CORS preflight (a permission check), and the server never grants cross-origin access, so another site cannot change settings through a visitor's browser. No extra CSRF token is needed. The server also rejects a `PUT` whose `Content-Type` is not `application/json`. This reasoning is recorded in `docs/decisions.md`.

### Opening a period (storage on)
For a **month**:
1. In memory (existing cache) → answer.
2. Saved file exists and `settled` is true → answer from the file, no upstream calls; also put it in memory.
3. Otherwise fetch from Tibber and eSett as today. On success: answer; save the file when the month is non-empty (`settled` computed with the existing rule: ended ≥ 72 h ago, no gaps, profile available and complete).
4. Fetch fails and a saved file exists → answer from the file with `source: {"kind":"saved","savedAt":<fetchedAt>,"reason":"tibber_unreachable"\|"esett_unreachable"\|"rate_limited"}`. Not put in memory, so the next request tries upstream again.
5. Fetch fails and no file → the existing error response.

For **last 32 days**: steps 1, 3 and 5 as today. On failure (step 4) the answer is built from the saved months it spans, cut to the 32 days, if all of them exist; the note uses the oldest `fetchedAt` of the files used.

Every response gains `source`: `{"kind":"live"}`, `{"kind":"saved-settled"}` (step 2, no note in the UI) or the step-4 object (note in the UI).

With storage **off**, steps 2 and 4 are skipped and nothing is written.

### Background job
- Runs only while storage is on: once at start-up (after 30 s, so a restart loop does not hammer Tibber) and then every hour; also immediately when storage is switched on. Turning storage off cancels a running pass at the next month boundary.
- Each pass, for each home Tibber returns:
  1. **Keep up to date:** re-fetch the months that are not settled (the current month and the previous month while it is within the 72 h window, or any saved month with `settled: false`) and save them.
  2. **History download:** walk backwards from the current month. Skip months that already have a settled file. Fetch the others and save them. Stop at the first month whose response has no consumption at all (for this account: July 2021), and remember that month in `settings.json` as `firstEmptyMonth` per home so later passes do not re-check it.
- **Pacing:** at most one month (one Tibber consumption, one Tibber price and one eSett request) every 10 s. On `rate_limited` the pass stops and the next one starts at the next hourly tick.
- **Restart or power cut:** progress is the set of files on disk, so the next pass continues where it stopped; nothing is downloaded twice.
- **Errors:** an upstream failure ends the pass, is logged once at warning level, and is shown in the status (`lastError` with `retryAt`). A write failure is logged at error level, shown as `writeError`, and the job stops writing until the next pass.
- Uses the same fetch-once guard as user requests, so a user opening a month the job is fetching does not cause a second upstream call.

### Logging
Info: storage switched on/off, pass started/finished (months fetched, months skipped), file deleted count. Warning: upstream failure, corrupt file set aside, unknown format version. Error: write failure. Never: the token, the password, file contents.

## Deployment and documentation

- `docker-compose.yml`: named volume `off-peak-data:/data`.
- `.env.example`:
  ```
  # Password for changing storage settings in the app (turning storage on/off,
  # deleting saved data). Leave empty for no password; then anyone who can
  # open the app on your network can change these settings.
  SETTINGS_PASSWORD=
  ```
- `README.md`, written for a non-developer:
  - what local storage does, that it starts off, and how to turn it on;
  - **Backup:** one command that writes the volume to `off-peak-data-YYYY-MM-DD.tar.gz` in the current folder (using a temporary `alpine` container with the volume mounted read-only), plus keeping `.env`;
  - **Restore:** stop the app, one command that empties the volume and unpacks the backup into it, start the app;
  - where the data lives (`docker volume inspect off-peak-data`), and that `docker compose down -v` deletes it;
  - the password setting and what a blank one means.
- `docs/decisions.md`: the decisions table above, plus the CSRF reasoning and the format-version rule.

## Testing

- **File storage:** write/read round trip; interrupted write (stop between `.tmp` and rename) leaves the old file intact and the `.tmp` is cleaned at start-up; unknown version treated as missing; corrupt file renamed and treated as missing; delete removes month files and keeps `settings.json`; home ID validation refuses `../x` and unknown IDs.
- **Opening a period:** one test per step 1–5; `source` values; last 32 days from saved months; storage off writes nothing and never reads files.
- **Background job** (fake clock, fake upstreams): walks backwards and stops at the first empty month; pacing of 10 s; resumes after a restart without re-fetching saved settled months; refreshes unsettled months; idle while off; switch-off stops at the next month boundary; rate limit ends the pass; status fields set on failure; no double fetch with a concurrent user request.
- **Settings API:** blank and unset password mean none; wrong password refused with 403 after the delay; correct password accepted; enabled survives a restart; password never in logs (log capture test, like the existing token test).
- **UI:** Settings button and panel (focus return, Escape, inert background); switch; every status line in English and Swedish; delete confirmation with month count and default focus on Cancel; password prompt and wrong-password message; the "Saved data from …" note on month and year views; keyboard only.
- **Real-world checks on the user's server:**
  1. Turn storage on with the real token and let the history download finish; check the month count and size in Settings against the files on disk.
  2. `docker kill off-peak` in the middle of the download, start again, confirm it continues and no `.tmp` or `.corrupt` files remain.
  3. Cut the container off from the internet (`docker network disconnect`), open several months, a year and last 32 days; confirm data and the "Saved data from …" note; reconnect.
  4. Run the README backup command, delete saved data in the app, run the restore command, confirm Settings shows the same month count and the views show the same numbers.

## Out of scope

- Storing data from other providers or for other users.
- Exporting data to CSV or other formats.
- User accounts or logins beyond the single settings password.
- Encrypting the files on disk (the server and its volume are under the user's control; recorded as a known limitation in the README).
