# YSA QR Check-In

A phone-first check-in app for the Brisbane YSA Convention (starts 31 Dec 2026, about 1,063 registrants). Staff scan the QR code on a lanyard to check people in, flag lost people, tick off airport pickups, and print lanyards. Everything reads and writes live to the convention master Google Sheet.

- `index.html` — the app (one file, runs in any phone or laptop browser)
- `sw.js`, `manifest.webmanifest`, `icons/`, `vendor/` — make it installable and let it open with no signal (see **Offline and installing**)
- `apps-script/Code.gs` — the backend that connects the app to the Google Sheet
- `register.html` — the page an attendee opens on their own phone when they have a lanyard but never filled in the form
- `walkin.html` — the page a walk-in opens on their own phone to fill in their details for a blank card
- `apps-script/Undo.gs` — Undo buttons on the Dashboard's Live activity list and on Other → Change log: saves what each action changed (hidden columns on the `Log` tab) and puts it back, leaving alone anyone changed since
- `apps-script/Lists.gs` — emergency contacts for Other → List printer
- `apps-script/Walkin.gs`, `WalkinSelf.gs`, `Register.gs`, `Problems.gs`, `Staff.gs`, `Live.gs`, `Log.gs`, `Import.gs`, `Admin.gs` — walk-in sign-ups, on-the-day self-registration, problem reports, the staff access list, live updates and lost alerts, the audit log, importing from the registration form, and one-off admin tools (add them all next to Code.gs)
- `CONVENTION-CHECKUP.md` — the to-do list before the convention

Without a backend connected, the app runs on built-in demo data.

## Setup

The live workbook is **Brisbane YSA Convention 2026-27 – MASTER LIST**. The app's Settings screen has an **Open master sheet** link to it. Tabs that matter: `Data Dashboard` (the committee's counts — leave it alone), `Registrants` (1,063 people, 67 columns), `Log`, `Problems`, `Staff`. The script finds Registrants columns by header name (row 1), so column order doesn't matter.

Do not point the app at a copy, and do not turn on `syncFromForm` (see **Do not import from the form** below).

### 1. The Registrants tab

One row per person, including off-site and waitlist (everyone gets a lanyard and stays in the app). Cancelled / refunded / no-ticket rows stay on the sheet but are hidden from phones. The script finds columns by their header name (row 1), so column order doesn't matter and extra columns are fine.

**Registrants** — one row per person. Required headers:

| Header | What goes in it |
| --- | --- |
| `QR ID` | Unique ID printed in the QR code, e.g. `YSA-0001` |
| `First Name`, `Last Name`, `Preferred Name` | Preferred Name is shown if filled in |
| `Ward`, `Stake`, `Team` | |
| `Dietary Restrictions`, `Dietary Detail` | `Yes`/`No`, then the detail |
| `Airport Pickup Needed`, `Pickup Time` | `Yes`/`No`, then e.g. `9:00 AM` |
| `QR Printed`, `QR Printed At` | Filled in by the app |
| `Checked In`, `Checked In At` | Filled in by the app |
| `Lost`, `Lost At` | Filled in by the app |
| `College`, `Room Number` | Shown on the person page. Blank is fine (off-site, waitlist) |
| `T-Shirt Size`, `T-Shirt Colour`, `Shirt Paid` | Shown on the person page. `??` displays as Unknown |

Any app column that's missing (`QR Printed`, `Checked In`, `Lost`, `Team`, `Photo URL`, `Picked Up`, `Pack Given`, `Shirt Given`, the `… At` and `… By` columns) is added automatically the first time the script runs (`Walk-in` and `Registered At` are added with the first walk-in). Every other column (phone, emergency contact, allergies, etc.) shows up on the person's Details page in the app.

### 2. Add the Apps Script

1. In the Sheet, go to **Extensions → Apps Script**.
2. Delete what's in `Code.gs` and paste in the contents of `apps-script/Code.gs` from this repo. Then add the other script files (+ next to Files > Script) named `Walkin`, `Register`, `Problems`, `Staff`, `Live`, `Log`, `Import` and `Admin`, and paste in the matching files. Save.
3. Set the time zone under **Project Settings** to **Australia/Brisbane** so timestamps are right (and the Sheet itself under File → Settings). After updating these script files, use **Deploy → Manage deployments → Edit → New version**.

### 3. Deploy it as a web app

1. Click **Deploy → New deployment**, choose type **Web app**.
2. Execute as: **Me**. Who has access: **Anyone**.
3. Click **Deploy**, approve the permissions, and copy the **/exec URL**.

After editing the script later, use **Deploy → Manage deployments → Edit → New version** so the same URL keeps working.

### 4. Connect the app

1. Open the app on the phone: https://noahruediger.github.io/ysa-qr-checkin/
2. Go to **Settings**, paste the /exec URL, and tap **Connect**. The box in the top right says **Online** once it's live.
3. Type your name and pick your role (Admin, Security or Other) when asked.

The URL is saved on that phone only. To set up another phone quickly, use **Settings → Share QR code** on a connected phone: step 1 opens the app, step 2 is a setup QR they scan from **Settings → Scan setup QR code** on their phone.

### Do not import from the form

`Import.gs` can copy a form-responses sheet into Registrants, matching people by email. **Do not run `syncFromForm` or `installSyncTrigger` on the master.** Families share email addresses, so that match would merge the wrong people. The master Registrants tab is already the list the app uses. `Import.gs` is still in the project so the code is there; leave it switched off.

The script also understands the form's own question headers directly (e.g. "Ward/ Branch:") if a column was never renamed.

### Access code (optional, recommended)

Anyone with the /exec link can otherwise read the Sheet through it. To lock it: **Project Settings → Script Properties → Add** `ACCESS_CODE` = any code (e.g. `ysa2026`). Then on each phone, enter the code under **Settings → Access code** and tap **Connect**. The setup QR from **Settings → Share QR code** includes the code, so scanning it sets up both.

Only phones listed as **Admin** on the `Staff` tab can use **Reset printing** or **Reset check-ins, packs, shirts & pickups** (once at least one Admin exists).

### One-off tidy-ups (Admin.gs)

- `fixStampColumns`: turns old timestamps saved as numbers (e.g. `46279.45903`) into readable text.
- `buildDashboard`: rebuilds a tab named `Dashboard` with live counts. **Do not run it on the master.** The master's counts live on `Data Dashboard`, which this does not touch; running it would add a second tab named Dashboard.

### Reset (Admin)

On a phone that is an approved Admin: **Settings → Reset check-ins, packs, shirts & pickups** clears Checked In, pack given, shirt given and airport pickup for everyone, including the times and staff names. Lost flags and printed lanyards stay. **Print → Reset printing** marks everyone except walk-ins as not printed. Both refuse the request from a non-Admin phone once an Admin exists. Nothing is deleted from Registrants. Use the check-in reset after a practice run, before the real doors open.

## Photos

The app shows a profile photo for each person from the `Photo URL` column, or from the registration form's photo upload column (Google Drive links). If there's no photo, it shows initials.

- For private Drive photos, run `testDriveAccess` once from the Apps Script editor to grant Drive access.
- For test data only, run `seedStockPhotos` to fill `Photo URL` with stock portraits.
- Columns matching `HIDE_COLUMNS` in the script (ID photos, passports, licences) are never sent to phones. Edit that list to hide anything else.

## Keep the /exec URL private

Unless you set an access code (see **Access code** above), anyone with the /exec URL can read the Sheet's data through it, including names, phone numbers and emergency contacts. Don't commit it to this repo or post it publicly. Only share it with staff who need it. If it leaks, create a new deployment and archive the old one.

## Printing lanyards

The **Print** tab defaults to the **Lanyard holder 95×118 · double-sided** layout: four 95 × 118 mm cards per A4 sheet, front (name, QR, team and on-site/off-site pills) and back (photo, room, temple session and allergies), made for black-and-white printing with a long-edge flip. Blank walk-in cards print at the same 95 × 118 mm size. The older layouts print QR lanyard cards (82 × 130 mm, 4 per A4 sheet) with name, team and a dietary badge. Printed cards are marked in the Sheet so you can print only the new ones later, and **Reset printing** marks everyone (except walk-ins) as not printed again.

The **Fold-over with photo · 2 per page** layout prints each person as a 164 × 130 mm strip: name and QR on the left, their photo on the right. Strips start at the top-left corner of the A4 sheet — cut down the right, along the bottom and between the two people, then fold each in half to get an 82 × 130 mm card with the photo on the back. People without a photo get an empty PHOTO box.

Four **double-sided** layouts print the same 82 × 130 mm cards, four to an A4 sheet, front page then back page. Backs swap the left and right columns so a **long-edge flip** puts each photo behind its QR card. Someone with no photo gets initials and their name. Photos are scaled to about 300 dpi and compressed. **People per PDF** (200 by default) applies to all four, and each batch is marked printed the same way as the other layouts.

- **Double-sided · spaced** — 6 mm gutters, the block centred, light dashed guides.
- **Double-sided · corner, trim marks** — no gap, block in the top-left of the front and the top-right of the back (5 mm), short trim marks in the blank margin only.
- **Double-sided · corner, cut lines** — the same corner placement, with dashed cut lines along every card edge running out to the paper, on the front only.
- **Double-sided · centred, cut lines** — no gap, the block centred both ways (the back stays centred), with the same full cut lines on the front only.

5 mm is the corner inset because office printers usually cannot print the outer 4–5 mm. In the browser print dialog turn off headers and footers, turn on background graphics, and Save as PDF. At the kiosk: **double-sided, flip on long edge, A4, 100% / actual size** (not “fit to page”). Officeworks allows 80 gsm A4 or A3, a PDF up to 50 MB, and no password.

## On-the-day registration

For someone who already has a lanyard (their QR ID is on the Registrants tab, like `YSA-1042`) but never filled in the form (`Form Done` is not `Yes`). This is not the walk-in flow. Walk-ins still use blank cards.

1. Staff scan the lanyard. The check-in screen turns red/amber: **Never registered: missing info**, and does not show the normal check-in list.
2. The same screen shows a QR code and a copyable link. The phone gets that link from the Sheet (`action=regLink`), which still requires the staff access code and an approved phone.
3. The attendee opens the link on their own phone (`register.html`). That page does not ask for the staff access code. It asks for mobile number, emergency contact name, emergency contact phone, allergies/dietary needs, medical info, and a selfie (front camera).
4. While the QR is on the staff screen, the phone checks every few seconds. When the form is saved it turns green, shows their photo, and the normal check-in list appears.
5. Saving the form sets `Needs Reprint` to `Yes`, because the lanyard was printed before the photo existed. **Print → Needs reprint** lists those people and works with every print layout. The person screen has **Reprint lanyard** (prints that one card) and **Mark reprint done**. Printing them, or marking it done, clears the flag.

The link looks like `register.html?id=YSA-1042&key=…&api=…`. The `key` is an HMAC of that QR ID. The secret is Script Property `REG_SECRET`, created automatically the first time a link is made. It is not in this repo. The `api` value is the existing /exec URL so their phone knows where to submit; it is not stored in the repo either. With `ACCESS_CODE` set, that URL still cannot read the sheet. The personal key only reveals that person's first name and whether they have already registered, and it can only write the columns below on that one row.

| What they type | Registrants column |
| --- | --- |
| Mobile number | `Phone` |
| Emergency contact name | `Emergency Contact Name` |
| Emergency contact phone | `Emergency Contact Mobile` |
| Allergies / dietary needs | `Allergy Detail` and `Dietary Detail`. `Allergies` and `Dietary Restrictions` are set to `Yes` when they typed something, and `No` when they left it blank |
| Medical info | `Medical / Disability Notes` |
| Selfie | `Photo URL` — the file is saved in the same Drive folder as walk-in photos (`YSA Walk-in Photos`), so it shows on the fold-over lanyard |
| (automatic) | `Form Done` = `Yes` |
| (automatic) | `Needs Reprint` = `Yes` (`Needs Reprint` is added to the right of Registrants the first time the script runs, if it isn't there yet) |

The row is found by `QR ID`, not by row number. A wrong key gets `{ ok: false, error: "invalid" }` and nothing else, whether or not that ID exists.

### What Noah does in Apps Script

Do this on the master sheet. Do not make a second web app deployment — that would change the /exec URL the phones already have.

1. **Extensions → Apps Script.** If `Register` is not in the file list, click **+** next to Files and choose **Script**. Name it `Register`. Paste in `apps-script/Register.gs`.
2. Replace the existing `Code.gs`, `Log.gs` and `Live.gs` with the copies in `apps-script/` (those three route the new actions, write the log line, and tell other phones something changed). Leave `Walkin.gs` as it is — the selfie uses its photo function. Save.
3. **Project Settings → Script properties.** `ACCESS_CODE` stays as it is. Do not add the registration secret by hand: `REG_SECRET` is created on the first registration link. The QR points at `register.html` on the same site the check-in app was opened from (GitHub Pages, or `localhost` / `127.0.0.1` when you are testing). Optional: add `REG_PAGE` to force a different page address; that overrides the phone.
4. Confirm the Registrants tab already has a `Form Done` column (it does on the master). Do not add an empty `Form Done` column to a sheet that doesn't have one — blank cells would look like nobody had registered.
5. **Deploy → Manage deployments → Edit** (the pencil on the existing web app) **→ Version → New version → Deploy.** The /exec URL stays the same. Phones that already connected keep working.
6. Merge the app change to `main` so GitHub Pages serves `register.html`. Open the app once on each phone so the offline copy refreshes.

To check the logic on a computer, without touching the live sheet or the live /exec URL: `node .overnight/test-selfreg.js`.

## Walk-ins

For people who sign up on the day. In **Other → Walk-ins → Print blank cards**, print blank walk-in cards (codes `YSA-A0001` onward, with an empty name box). Scanning a card that isn't linked to anyone opens a sign-up screen: type their name, phone and email, take their photo, and the card is linked to them. Walk-ins are added as new rows on the Registrants tab (`Walk-in` = Yes) and their photos are saved to a Drive folder called "YSA Walk-in Photos". **Other → Walk-ins** lists them all, with how many blank cards have been printed, signed up and are still blank. The printed count is shared through an `App Settings` tab (created automatically), so every phone shows the same number.

**Walk-ins filling in their own details:** **Other → Walk-ins → Sign-up QR** shows one QR for everybody (and prints a sign with it). They scan it, `walkin.html` opens on their phone, they scan their blank card and type their name, mobile, email and ward, and take a selfie. That is saved to a `Walk-in Sign-ups` tab as *Waiting* and nowhere else: they aren't on Registrants and the card does nothing. **Other → Walk-ins → Live** shows everyone waiting, with their photo, and updates every few seconds. Tap someone there (or scan their card), check the photo is them and tap **Activate card**. *Wrong card? Delete their details* makes the card blank again and puts the photo in Trash. The page can only add a waiting sign-up. It can't read the list, see anyone's details or activate a card (`WalkinSelf.gs`).

## On the day

- **Scan sounds:** each scan beeps differently: checked in (two rising beeps), already checked in (two flat beeps), **lost person** (urgent alarm), unknown code (low buzz), blank walk-in card (one beep). Android phones also vibrate; iPhones don't allow websites to vibrate, so they beep only (and stay quiet with the silent switch on). Turn it off or test it in **Settings → Scan sounds**.
- **Already checked in:** scanning a lanyard that's already been used shows "Already checked in at 9:42 AM by Ella", to catch shared lanyards.
- **Stay and shirt:** the person page always shows college, room, shirt size, shirt colour and shirt paid (Registrants headers `College`, `Room Number`, `T-Shirt Size`, `T-Shirt Colour`, `Shirt Paid`). A blank cell shows as —, and the sheet's `??` placeholder shows as Unknown. Shirt paid shows as Paid or Not paid. Off-site and waitlist people stay on the page with a blank room.
- **Allergies and medical notes:** a red Allergy pill (with what it is) and a Medical notes pill show on the person's screen and in the People list. Cards can also print an ALLERGY badge (Print → layout options → Allergy pill).
- **Lost-person alert:** when anyone marks someone lost, a red banner appears on every phone within about 10 seconds, with a beep. Tap it to open the person; × hides it on that phone.
- **Desk search:** someone without their lanyard can be found by typing their phone number (any format, +61 or 04…) or email on the People tab. Those are looked up in the Sheet, not kept on every phone.
- **Who did what:** every change is logged on a `Log` tab (time, staff name, phone, action, person), and the Registrants tab gets `Checked In By`, `Lost By`, `Pack Given By`, `Shirt Given By` and `Picked Up By` columns. The names come from what each phone typed under Settings.

## Approving new phones

A new phone can't see or change anything until an Admin approves it. When someone opens the app for the first time they type their name and pick the role they're asking for, then see **Waiting for approval**. The app checks every few seconds and opens by itself once they're approved.

- **Approve or deny:** Admins see a dot on **Settings** and a "waiting for approval" note on the Dashboard. In **Settings → People with access**, pick their role (Admin, Security or Other), then **Approve** or **Deny**.
- **Change someone's role or take access away:** use the role menu or **Remove** next to their name. A removed phone loses access straight away, and its saved list of people is cleared.
- **Roles are only requests.** Picking "Admin" when you sign up doesn't make you one; only an Admin can give someone the Admin role, and the last Admin can't be removed.
- **New Sheet:** the very first phone to sign up on a Sheet with no Admin becomes the Admin automatically. Phones that were already on the Staff tab before approvals were added keep their access.
- The `Staff` tab has **Status** (Approved / Pending / Denied), **Approved By** and **Approved At** columns. To switch approvals off, add Script Property `REQUIRE_APPROVAL` = `false`.

## Laptop view

On a laptop or big screen the app fills the window: a sidebar on the left, people as a grid of cards (with a **Filters** button that opens a column on the right: checked in or not, lost, allergy, medical notes, dietary, walk-ins, airport pickup, printed, and team / stake / ward; active filters show as chips you can tap to remove; on a phone the same filters open full-screen). Next to Filters, **Pills / Table / Photo** changes how that same searched and filtered list is drawn, and the choice is remembered on that computer. Pills is the card list. Table is a compact sortable list (QR ID, name, ticket, ward, team, college and room, form, checked in, pack and shirt, flags); click a row to open the person. Photo is a grid of large photos, with initials when someone has none — the same initials box as the double-sided lanyard. On a phone the switch is one small button if it fits, and hidden on a very narrow screen so the list stays as pills. The person page is in two columns, and the dashboard has checked-in-by-team bars. On the **Print** tab the layout options stay open next to a live preview of one A4 page, which redraws as you change sizes, toggles or the selected people. What you see is what prints. Tablets get the phone layout using the whole screen.

## Offline and installing

- **Install:** iPhone: Safari → Share → **Add to Home Screen**. Android: Chrome → ⋮ → **Install app**. Laptop Chrome: the install icon in the address bar. **Settings → Install on this phone** shows the right steps and whether the offline copy is ready.
- **No signal:** after the app has loaded once, it opens with no internet. It uses the last list of people saved on that phone (the status box says when it's from). Scans, ticks, lost flags and walk-ins still work and are sent when the signal comes back.
- The QR libraries are in `vendor/` (not a CDN) for this reason. The Google Sheet is never cached: live data always comes from the Sheet. If you change `sw.js`, bump `VERSION` at the top so phones refresh their copy.

## First load

When the app opens it shows a loading screen with a count ("340 of 1,000 people loaded") and a bar. People are fetched from the Sheet 100 at a time, four pages at once, so a big Sheet still loads reasonably fast and the count is real.

## Sync status (top right)

The box in the top right shows how the phone is talking to the Sheet:

- **Offline** — not connected to a Sheet, or the last request couldn't reach it.
- **Online** — connected, nothing sent yet.
- **Spinner + number** — that many changes are still on their way to the Sheet. Changes are sent one at a time, so the number counts down as each one lands. If a save fails, it stays on the phone and retries, and the person screen shows an error.
- **Offline** plus a number — the Sheet can’t be reached, and that many saves are waiting on the phone.
- **Synced** — every change has reached the Sheet.

Check-in ticks (pack and shirt), lost flags and pickups are kept on the phone until the Sheet accepts them, including across a reload. Someone is marked **Checked In** in the Sheet once both pack and shirt are Yes, even if those ticks were made on two different phones. Lost is a set flag (with a confirm), not a toggle. Times are shown in Brisbane local time.

Each open app asks the Sheet "has anything changed?" every 8 seconds (a tiny request that doesn't read the Sheet), and only downloads everyone again when something has. It also does a full refresh every 2 minutes as a safety net. (With an older Sheet script that doesn't have `Live.gs`, it falls back to a full refresh every 25 seconds.) An unrecognised QR code is checked against the Sheet once before it's reported as unknown. If the Sheet is busy or slow, a save is cut off after about 45 seconds and retried, so one stuck save can’t hold up the rest.

## Load test

`node .overnight/load-test.js` replays six phones checking people in at once, against a local mock of a 1,063 × 67 sheet. It does not call Google. It refuses to run if you pass the master spreadsheet id. The test Apps Script /exec URL is not stored in this repo; do not point a stress test at the live web app.

## Problems and staff

- **Settings → Submit problem / View problems** — staff report issues to a `Problems` tab and mark them resolved.
- **Settings → People with access** — every phone that has connected, with the person's name and role, from a `Staff` tab. This is a record, not a lock: anyone with the /exec URL can still connect.
- **Dashboard → Staff online** — the same list, with anyone who's had the app open in the last 5 minutes shown as online. Each open app checks in with the Sheet every couple of minutes (more often while the Dashboard is open), which updates `Last Seen` and `Last Active` on the Staff tab.

## Convention-week additions (28 Dec 2026)

- **Signup.gs** is a new Apps Script file (sign someone up at the desk, retake a photo).
- **Access levels:** Admin, Logistics, Security, Coordinator, Other. **Super Admin** approves people and changes roles; only a Super Admin can make another one. If a Sheet has no Super Admin, its Admins can approve.
- **Lanyard preparation:** QR code printed (`QR Printed`), QR code attached (`QR Inserted`), Fob label printed (`Fob Label Printed`, on-site only; the sticker page can mark a whole batch), Fob labelled (`Fob Labelled`, on-site only).
- **Check-in list:** Check-in pack, Fob received (`Fob Received`, on-site only), Shirt received. Someone is checked in once everything that applies to them is ticked: no shirt needed if they didn't order one.
- **Quick print list** (`Quick Print` column: Yes = waiting, Printed): Print > Quick print list.
- **Photos** go in the registration form's photo folder when the script's Google account can add files to it (Script Property `PHOTO_FOLDER_ID`), otherwise in "YSA Walk-in Photos".
- Tests: `node .overnight/test-backend.js`, `node .overnight/test-selfreg.js`, `python3 .overnight/smoke-week.py`.
- **Print tab** has three tabs: Lanyards, Quick print, Envelope stickers. Stickers fit Avery 65-per-sheet (959419 / L7651) and are for on-site people with a room. Test: `python3 .overnight/smoke-stickers.py`.
