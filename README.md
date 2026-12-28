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
- **Book Now / Book a court / tap an open slot** opens the self-service booking flow: enter your name, mobile, court, date, and time → pay. With PayMongo set up (see below), tap **Pay online — GCash / Maya** to open a secure PayMongo payment page. The ticket appears when the customer returns to the site. Without PayMongo, scan the **GCash / Maya** payment QR (`qrpayment.jpeg`) and tap **I sent it via QR** (manual). A random ticket ID (e.g. `SP-ABC-12345`) with all booking details is generated, and you can copy or download the ticket to present at the counter.
- **Approval:** a customer booking is never confirmed automatically. It stays out of the public schedule and appears on the **Organizer** tab under **Pending approval**, with its ticket ID. The organizer taps **Approve** to show it on the schedule, or **Reject** to free the slot. Until then, the customer's ticket shows **Waiting for organizer approval**.
- **✉ Message us** (in the "Message Us" card, footer, or booking list) opens a window with the organizer's **Message via Facebook** button and the **GCash / Maya** payment QR.

The Facebook page link is pre-filled with the Sideout Pickle Hub page (`https://www.facebook.com/people/Sideout-Pickle-Hub/61598148533946/`). Change it on the **Organizer** tab under **Contact links** if needed.

## Courts and rates

- Two courts can be booked: **Court 1** and **Court 2**.
- Rate per hour: **6:00–16:00 = PHP 300**, **16:00–24:00 = PHP 350**.
- A slot that crosses 16:00 is split: day minutes at PHP 300 per hour and night minutes at PHP 350 per hour.
- Price shows on booking cards, in the list tables, and as a live estimate in the booking form (assuming one booking is for the whole slot).

## Organizer view

- **Contact links**
  - Facebook page URL: must start with `https://` and opens directly.
  - GCash / Maya QR image: filename or URL shown in the booking/message modal (defaults to `qrpayment.jpeg`).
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

## Online payments with PayMongo (optional)

Accept GCash, Maya, QR Ph, and card payments through one hosted PayMongo payment page. No setup fee and no monthly fee; PayMongo charges a small percent on each successful payment (about 2.23% for GCash and 1.79% for Maya, plus VAT on the fee).

Files used for this:

- `netlify/functions/pay.mjs` — at `/api/pay`. `POST` checks the slot, saves a pending booking, creates a PayMongo Payment Link, and returns its checkout URL. `GET ?status=<booking id>` returns `pending`, `paid`, `expired`, or `missing`.
- `netlify/functions/webhook.mjs` — at `/api/webhook`. Receives PayMongo's `link.payment.paid` event, checks the signature, and marks the booking paid.

Steps:

1. Create a PayMongo account at `https://dashboard.paymongo.com/signup` and activate GCash/Maya in the PayMongo dashboard. Use test keys first.
2. In Netlify → **Site settings → Environment variables**, add `PAYMONGO_SECRET_KEY` (your PayMongo secret key, `sk_test_...` or `sk_live_...`). Redeploy. The payment step now shows **Pay online — GCash / Maya**.
3. In the PayMongo dashboard → **Settings → Webhooks**, add endpoint `https://YOUR-SITE.netlify.app/api/webhook` and choose the event `link.payment.paid` (also tick `payment.paid` if shown). PayMongo shows the endpoint's **webhook secret**.
4. Add `PAYMONGO_WEBHOOK_SECRET` in Netlify with that value, then redeploy again. Without it the webhook rejects every call with 401.
5. Test a booking with a test key, then switch both PayMongo keys to live when ready.

How the flow works:

- Tapping **Pay online** creates a booking with `paid: false, approved: false` and redirects the browser to the PayMongo payment page. An unpaid link holds the slot for 15 minutes only.
- When PayMongo confirms payment, the webhook sets `paid: true`. The booking is still not approved.
- The customer's browser returns to the site, checks the status for up to 60 seconds, and shows the ticket with **Waiting for organizer approval**.
- The booking appears on the **Organizer** tab under **Pending approval**, with its ticket ID. **Approve** sets `approved: true`; the booking then shows on the public schedule as **Booked · Paid**. **Reject** removes it and frees the slot.
- The QR + **I sent it via QR** button stays as a manual fallback. Those bookings also wait under **Pending approval**; approving them marks them paid.

### Confirmation email on approval (Gmail)

When the organizer taps **Approve** and the booking has an email address, the site sends a confirmation email with the ticket ID, court, date, time, amount, and payment status. It uses the site's Gmail account, so no paid email service is needed.

Setup:

1. Turn on 2-Step Verification for the Gmail account (myaccount.google.com/security).
2. Create an **App password**: Google Account → Security → App passwords (choose "Other", name it Sideout). Copy the 16-character password.
3. In Netlify → Site configuration → Environment variables, add:
   - `GMAIL_USER` = the full Gmail address (e.g. `sideoutpicklehub@gmail.com`)
   - `GMAIL_APP_PASSWORD` = the 16-character app password (use a Netlify secret)
   - optional `GMAIL_FROM_NAME` = sender name (default: the site title)
4. Redeploy.

Notes: Gmail limits the account to about 500 emails per day. The `From` address is always `GMAIL_USER`. If a customer gave no email, no email is sent. Each booking gets one email; approving again does not resend it.
- Never put the secret keys in `app.js` or any file. Keep them only in Netlify environment variables.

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
