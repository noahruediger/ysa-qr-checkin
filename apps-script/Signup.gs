/**
 * Desk tools for the YSA QR Check-In app: sign up someone who isn't on the list, and retake a photo.
 *
 *   addPerson  adds a row to the Registrants tab with the next YSA-#### number. Form Done is "No", so
 *              the app then shows their registration QR (they fill in the rest on their own phone)
 *              or the same form for staff to fill in.
 *   setPhoto   saves a new photo to the registration photo folder in Drive and points Photo URL at it.
 *              The old photo file stays in Drive.
 *
 * Setup: add this file next to Code.gs (+ next to Files > Script, name it "Signup"). Then
 * Deploy > Manage deployments > Edit > New version.
 */

function cleanName_(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 60); }

// body: { firstName, lastName, gender, ticket, ward?, team?, force?, useRow? }. Runs inside the sheet lock.
function addPerson_(body) {
  var first = cleanName_(body.firstName), last = cleanName_(body.lastName);
  if (!first || !last) return { ok: false, error: 'Name is required' };
  if (/^[=+\-@]/.test(first) || /^[=+\-@]/.test(last)) return { ok: false, error: 'Check the name' };
  var gender = ['Male', 'Female'].indexOf(body.gender) !== -1 ? body.gender : '';
  var ticket = ['On-site', 'Off-site'].indexOf(body.ticket) !== -1 ? body.ticket : '';
  if (!gender || !ticket) return { ok: false, error: 'Choose male or female, and on-site or off-site' };
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS);
  addMissingColumns_(sh, ['Registered At']);
  var map = headerMap_(sh);
  var lastRow = sh.getLastRow();
  var n = Math.max(0, lastRow - 1);
  function column(h) { return n && map[h] ? sh.getRange(2, map[h], n, 1).getValues().map(function (r) { return String(r[0] == null ? '' : r[0]).trim(); }) : []; }
  var ids = column('QR ID'), firsts = column('First Name'), lasts = column('Last Name'), prefs = column('Preferred Name');
  var want = (first + ' ' + last).toLowerCase();
  function norm(a, b) { return (a + ' ' + b).replace(/\s+/g, ' ').trim().toLowerCase(); }
  var lastUsed = 1;   // the tab has rows below the list that only hold a stray "No", so find the real end
  for (var i = 0; i < n; i++) {
    if (!ids[i] && !firsts[i] && !lasts[i]) continue;
    lastUsed = i + 2;
    if (body.force || body.useRow) continue;
    if (norm(firsts[i], lasts[i] || '') === want || (prefs[i] && norm(prefs[i], lasts[i] || '') === want)) {
      return { ok: false, error: 'exists', id: ids[i], row: i + 2, name: first + ' ' + last };
    }
  }
  var num = nextQrNumber_(ids);   // Import.gs
  var id = padQr_(num);
  var useRow = Number(body.useRow) || 0;
  if (useRow) return giveQrId_(sh, map, useRow, id, num, want, ticket, gender);
  var rowNum = lastUsed + 1;
  if (rowNum > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 20);
  var row = sh.getRange(rowNum, 1, 1, sh.getLastColumn()).getValues()[0];
  function set(h, v) { if (map[h]) markDirty_(row, map[h], v, false); }
  set('QR ID', id); set('First Name', first); set('Last Name', last); set('Preferred Name', first);
  set('Ticket', ticket); set('On-site / Off-site', ticket); set('Gender', gender);
  var ward = cleanName_(body.ward), team = cleanName_(body.team);
  if (ward && !/^[=+\-@]/.test(ward)) set('Ward', ward);
  if (['Blue', 'Red', 'Green', 'Yellow'].indexOf(team) !== -1) set('Team', team);
  set('Form Done', 'No'); set('Airport Pickup Needed', 'No');
  set('QR Printed', 'No'); set('Checked In', 'No'); set('Lost', 'No');
  if (map['Registered At']) markDirty_(row, map['Registered At'], nowStamp_() + ' (at the desk)', true);
  flushDirty_(sh, rowNum, row, map);
  PropertiesService.getScriptProperties().setProperty('nextQrNumber', String(num + 1));
  return { ok: true, registrant: rowToRegistrant_(row, map) };
}

// Someone on the Registrants tab with no QR ID (added by hand, or off the waitlist): give them the
// next one, keep everything else on their row, and put them on the quick print list.
function giveQrId_(sh, map, rowNum, id, num, want, ticket, gender) {
  if (rowNum < 2 || rowNum > sh.getLastRow()) return { ok: false, error: 'Their row has moved. Try again.' };
  var row = sh.getRange(rowNum, 1, 1, sh.getLastColumn()).getValues()[0];
  function cell(h) { return map[h] ? String(row[map[h] - 1] == null ? '' : row[map[h] - 1]).trim() : ''; }
  function full(a) { return (a + ' ' + cell('Last Name')).replace(/\s+/g, ' ').trim().toLowerCase(); }
  if (cell('QR ID') || (full(cell('First Name')) !== want && full(cell('Preferred Name')) !== want)) return { ok: false, error: 'Their row has moved. Try again.' };
  function set(h, v) { if (map[h]) markDirty_(row, map[h], v, false); }
  set('QR ID', id); set('Ticket', ticket);
  if (!cell('Gender')) set('Gender', gender);
  if (!cell('QR Printed')) set('QR Printed', 'No');
  set('Quick Print', 'Yes');
  flushDirty_(sh, rowNum, row, map);
  PropertiesService.getScriptProperties().setProperty('nextQrNumber', String(num + 1));
  return { ok: true, registrant: rowToRegistrant_(row, map) };
}

function setPhoto_(body) {
  var id = String(body.id || '').trim();
  var photo = guardPhoto_(body.photo);   // Register.gs
  if (photo.error) return { ok: false, error: photo.error };
  var sh = getSheet_(SHEET_REGISTRANTS);
  var map = headerMap_(sh);
  var rowNum = locateQrRow_(sh, map, id);
  if (rowNum === -1) return { ok: false, error: 'Unknown ID: ' + id };
  var name = [map['First Name'], map['Last Name']].map(function (c) { return c ? String(sh.getRange(rowNum, c).getValue() || '').trim() : ''; }).join(' ').trim();
  var url = '';
  try { url = saveWalkinPhoto_(photo.dataUri, id, name || id); } catch (err) { url = ''; }
  if (!url) return { ok: false, error: 'Could not save the photo to Drive. Try again.' };
  return postOneRow_({ action: 'setPhoto', id: id, photoUrl: url, by: body.by, deviceId: body.deviceId });
}
