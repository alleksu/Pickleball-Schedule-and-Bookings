# Sideout Picklehub Court Schedule & Booking Board

An offline-ready, audience-friendly court booking board. Visitors see what is scheduled **now**, what is **up next**, and all **future dates**, and can message the organizer through their Facebook page. No install or scoring.

## Files

Keep all files in the same folder:

- `index.html` — page layout and entry point
- `styles.css` — Sideout Picklehub dark theme and print styles
- `engine.js` — booking sorting, conflict detection, and live status helpers
- `app.js` — live board, schedule filters, organizer tools, contact links, publishing
- `logo.jpg` — Sideout Picklehub logo
- `test.js` — Node test suite for booking helpers
- `README.md` — this guide

## How to run

Unzip and double-click `index.html`. It works offline from `file://` in modern browsers. Custom Google Fonts load when online; a system font is used offline.

Bookings autosave in the browser on that device (`localStorage` key `sideout_booking_board_v1`). Use **Backup JSON** to save a copy.

## Audience view

- **Live Board** updates automatically every 30 seconds: spotlights bookings happening now and up next, then lists today and future dates. It also shows the hourly court rates. Click **⛶ Full screen** for a venue board laid out like a court schedule: time rows and one column per court. Open hours show the price per hour, booked hours show the event name and time. Use **‹**, **›**, or **Today** to change the day. Press **Esc** or click **✕ Exit full screen** to go back.
- **All Dates** filters by date, court, or search text; finished bookings can be shown or hidden.
- **✉ Message us** (in the header or on any booking card) opens a window with the organizer's **Message via Facebook** button.

The Facebook page link is pre-filled with the Sideout Pickle Hub page (`https://www.facebook.com/people/Sideout-Pickle-Hub/61598148533946/`). Change it on the **Organizer** tab under **Contact links** if needed.

## Courts and rates

- Two courts can be booked: **Court 1** and **Court 2**.
- Rate per hour: **6:00–16:00 = PHP 300**, **16:00–24:00 = PHP 350**.
- A slot that crosses 16:00 is split: day minutes at PHP 300 per hour and night minutes at PHP 350 per hour.
- Price shows on booking cards, in the list tables, and as a live estimate in the booking form (assuming one booking is for the whole slot).

## Organizer view

- **Contact links**
  - Facebook page URL: must start with `https://` and opens directly.
- **Manage bookings**
  - Add/edit/delete bookings by date, start/end time, court (Court 1 or Court 2), event/teams, and notes.
  - Overlapping bookings on the same court and date are blocked; back-to-back slots are allowed.
  - **Export CSV**, **Backup JSON**, **Restore**, and **Publish audience file**.

## Sharing the board with visitors

Because this is a static offline file, bookings saved in one browser are not automatically visible to other people. To publish a board visitors can view:

1. Enter your contact links and bookings on the **Organizer** tab.
2. Click **Publish audience file** to download a read-only `sideout-schedule.html` with the current bookings and contact links embedded.
3. Upload `sideout-schedule.html` together with `styles.css`, `engine.js`, `app.js`, and `logo.jpg` to your web host (or share the folder). Visitors open `sideout-schedule.html` and see the same schedule with no Organizer tab.

Re-publish and re-upload whenever the schedule changes.

## Netlify deployment (shared online data)

On Netlify, the board saves bookings to Netlify Blobs through a Netlify Function. Data does not reset when you close the browser or deploy again. Every visitor reads the same bookings from the cloud, so no republish is needed.

Files used for this:

- `netlify.toml` — sets the publish folder to the project root and the functions folder to `netlify/functions`
- `netlify/functions/state.mjs` — a Netlify Function at `/api/state`. `GET` returns the saved schedule. `POST` saves it.

Steps:

1. Put the whole folder in a Git repository, or drag the folder into Netlify.
2. In Netlify, create a new site from that folder. Leave the build command empty. The publish directory is `.` (the project root).
3. In Netlify, go to **Site settings → Environment variables → Add a variable**, set key `ORGANIZER_PASSCODE` to your chosen passcode, and redeploy. Do not put the passcode in any file.
4. Open the site URL. The header shows a **Shared online** badge when the function works, and the **Organizer** tab now asks for your passcode.
5. Add bookings on the **Organizer** tab. Open the site on another device or browser and the same bookings appear. The page checks for new data every 15 seconds and when it loads.

Offline use still works. When you open `index.html` from `file://`, or when the function is not reachable, the badge shows **This device only** and bookings save in `localStorage` as before.

Notes:
- First visit after deploy: if the cloud store is empty, the site uploads any bookings saved in that browser.
- If two devices save at the same time, the newer save wins and the other device loads the newest version.
- **Organizer passcode**: set an environment variable `ORGANIZER_PASSCODE` in Netlify (Site settings → Environment variables) and redeploy. Then the **Organizer** tab asks for that passcode before showing any organizer tools or saving changes. The server also checks the passcode on every save. Visitors still see the Live Board and All Dates with no passcode. The page remembers the passcode on your device; use **🔒 Lock organizer** to sign out there. If the variable is not set, the Organizer tab stays open as before. This is a simple lock, not a full login system.
- **Publish audience file** still works and creates an offline, read-only snapshot.
- `netlify/functions/state.mjs` imports `@netlify/blobs`. Netlify provides this package to modern functions, so no `package.json` or build step is needed.
- To test locally with functions, run `netlify dev` with the Netlify CLI.

## Tests

With Node.js installed:

```text
node test.js
```

## Branding

Change the CSS variables at the top of `styles.css` (`--lime`, `--blue`, `--purple`, `--bg`, etc.) and replace `logo.jpg` with your own image of the same name.
