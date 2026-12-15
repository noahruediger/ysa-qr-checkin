# Convention checkup

The app is already aimed at the master Google Sheet (**Brisbane YSA Convention 2026-27 – MASTER LIST**, linked from Settings → Open master sheet). Registrants is the live list (about 1,063 people, 67 columns). Other tabs: Data Dashboard, Log, Problems, Staff.

GitHub Pages serves the phone app from `main`. The Apps Script web app is a separate deployment: pasting new `.gs` files does nothing for phones until you deploy a new version. Do the script deploy before you rely on a backend change (shirt / college / room on the write response, faster check-in saves, blank Staff/Log/Problems rows).

## Do not do these

- Do not run `syncFromForm` or `installSyncTrigger`. They match people by email, and families share emails, so they would merge the wrong rows on the master.
- Do not run `buildDashboard`. It writes a tab named Dashboard. The master's counts are on Data Dashboard.
- Do not run `seedStockPhotos` on the master.
- Do not hide off-site or waitlist people. Everyone gets a lanyard and stays in the app.
- Do not point a load test or practice script at the master or at its /exec URL. `node .overnight/load-test.js` stays on this computer and uses a fake sheet.

## 1. Deploy the latest Apps Script

- [ ] Extensions → Apps Script on the **master** sheet. Replace `Code.gs`, `Walkin.gs`, `Register.gs`, `Problems.gs`, `Staff.gs`, `Live.gs`, `Log.gs`, `Import.gs` and `Admin.gs` with the copies in `apps-script/`. Add `Register.gs` if it is not there yet (+ next to Files → Script, name it `Register`). Save. Leave Import installed but do not run it. `REG_SECRET` is created on the first on-the-day registration link; do not put it in the repo.
- [ ] Project Settings → time zone **Australia/Brisbane**. Same for the spreadsheet (File → Settings).
- [ ] Deploy → Manage deployments → Edit (the existing web app) → **New version** → Deploy. The /exec URL stays the same. Phones that already have that URL keep working.
- [ ] Confirm Script Properties do **not** have a trigger calling `syncFromForm`. If `installSyncTrigger` was ever run, run `removeSyncTrigger` once.

## 2. Deploy the phone app

- [ ] Merge the app change to `main`. GitHub Pages updates https://noahruediger.github.io/ysa-qr-checkin/ a minute or two later.
- [ ] On each phone, open that address once with internet so the offline copy refreshes (Settings → Install on this phone shows "Offline copy ready").

## 3. Admin and reset

- [ ] Settings → People with access: the real staff are Approved, and at least one Admin remains. Blank rows on the Staff tab (cleared test phones) are ignored.
- [ ] After any practice session, an Admin phone uses **Settings → Reset check-ins, packs, shirts & pickups**. That clears check-in, pack, shirt and airport pickup for everyone, including times and staff names. Lost flags and printed lanyards stay. A non-Admin phone cannot do it.
- [ ] **Print → Reset printing** (Admin only) marks everyone except walk-ins as not printed, when you need to print the batch again.

## 4. Spot-check the master

- [ ] Open one on-site person: college, room, shirt size, shirt colour and shirt paid show on the person page. Blank shows as —, `??` shows as Unknown, unpaid shows as Not paid.
- [ ] Open one off-site person and one waitlist person: they are still in the app, with a blank room.
- [ ] A cancelled / refunded / no-ticket row does not appear in search.
- [ ] Photos still load for a few people (Drive access). Phone numbers still show, with tap to call.

## 5. Test with real phones (worth it)

- [ ] Two phones tick pack and shirt on two different people at the same time. Both land on the sheet. The top-right sync box counts down, then says Synced.
- [ ] Scan someone twice: "Already checked in at … by …".
- [ ] Phone A marks someone lost. Phone B shows the red LOST banner within about 10 seconds.
- [ ] Airplane mode: the app still opens, a tick stays on the phone, and it reaches the sheet when the signal is back.
- [ ] A brand-new phone says Waiting for approval until an Admin approves it.
