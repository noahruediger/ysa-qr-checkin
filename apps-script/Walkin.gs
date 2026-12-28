/**
 * Walk-in sign-ups for the YSA QR Check-In app.
 *
 * People who didn't register get a pre-printed blank card (QR code YSA-A0001, YSA-A0002 ...).
 * When staff scan one that isn't linked to anyone yet, the app sends the person's name,
 * optional ward and a photo here. This adds them as a new row on the Registrants tab and
 * saves the photo to a Drive folder, so every phone can look them up by scanning the card.
 *
 * Setup: add this file next to Code.gs in the Sheet's Apps Script project (+ next to Files > Script).
 * Code.gs already routes the actions to it. Then Deploy > Manage deployments > Edit > New version.
 *
 * resetWalkins_ removes every scanned walk-in row (QR ID YSA-A####) so those physical cards
 * can be scanned again. It does not change "Walk-in cards printed up to" on App Settings.
 */

var WALKIN_ID_RE = /^YSA-A\d{4}$/;
var WALKIN_PHOTO_FOLDER = 'YSA Walk-in Photos';
var WALKIN_COLUMNS = ['Walk-in', 'Registered At'];

function registerWalkin_(body) {
  var id = String(body.id || '').trim().toUpperCase();
  var name = String(body.name || '').replace(/\s+/g, ' ').trim();
  var ward = String(body.ward || '').replace(/\s+/g, ' ').trim();
  var phone = body.phone ? (guardPhone_(body.phone) || guardText_(String(body.phone), 40, false) || '') : '';   // Register.gs
  var email = body.email ? (guardText_(String(body.email), 120, false) || '') : '';
  if (!WALKIN_ID_RE.test(id)) return { ok: false, error: 'Not a walk-in card code: ' + id };
  if (!name) return { ok: false, error: 'Name is required' };

  var sh = getSheet_(SHEET_REGISTRANTS);

  // Already linked? The same name means the phone is re-sending after a dropped connection — that's fine.
  // Look up by the QR ID column only — don't read every column of every person first.
  var map0 = headerMap_(sh);
  var existingRow = locateQrRow_(sh, map0, id);
  if (existingRow !== -1) {
    var existing = rowToRegistrant_(sh.getRange(existingRow, 1, 1, sh.getLastColumn()).getValues()[0], map0);
    var sameName = String(existing.name).replace(/\s+/g, ' ').trim().toLowerCase() === name.toLowerCase();
    if (sameName) { walkinActivated_(id, body.by); existing.walkin = true; return { ok: true, registrant: existing }; }
    return { ok: false, error: 'taken', name: String(existing.name).trim() };
  }

  // Make sure the walk-in columns exist, then re-read the header positions.
  addMissingColumns_(sh, WALKIN_COLUMNS);   // Code.gs
  var map = headerMap_(sh);
  var lastCol = sh.getLastColumn();

  var photoUrl = '';
  if (body.photo) {
    try { photoUrl = saveWalkinPhoto_(body.photo, id, name); }
    catch (err) { photoUrl = ''; } // still sign them up; the photo can be added to the Sheet by hand
  }
  var selfie = walkinSelfPhotoUrl_(id);   // WalkinSelf.gs: the photo they took themselves
  if (!photoUrl) photoUrl = selfie;
  else if (selfie) trashPhoto_(selfie);   // staff retook it

  var parts = name.split(' ');
  var first = parts.shift();
  var last = parts.join(' ');
  var stamp = nowStamp_();

  var row = [];
  for (var i = 0; i < lastCol; i++) row.push('');
  function set(header, value) { if (map[header]) row[map[header] - 1] = value; }
  set('QR ID', id);
  set('First Name', first);
  set('Last Name', last);
  set('Ward', ward);
  set('Email', email);
  set('Dietary Restrictions', 'No');
  set('Airport Pickup Needed', 'No');
  set('QR Printed', 'Yes');
  set('QR Printed At', 'Blank card');
  set('Checked In', 'Yes');   // walk-ins have no check-in list: activating the card checks them in
  set('Checked In By', String(body.by || '').slice(0, 60));
  set('Lost', 'No');
  set('Photo URL', photoUrl);
  set('Walk-in', 'Yes');
  set('Registered At', body.at ? stamp + ' (phone: ' + body.at + ')' : stamp);
  sh.appendRow(row);

  var newRow = sh.getLastRow();
  // appendRow can still coerce a stamp that looks like a date; rewrite it as text.
  if (map['Registered At']) writeStamp_(sh, newRow, map['Registered At'], row[map['Registered At'] - 1]);
  if (phone && map['Phone']) writeStamp_(sh, newRow, map['Phone'], phone);   // as text, so the leading 0 stays
  if (map['Checked In At']) writeStamp_(sh, newRow, map['Checked In At'], stamp);
  walkinActivated_(id, body.by);   // WalkinSelf.gs
  if (map['QR Printed At']) writeStamp_(sh, newRow, map['QR Printed At'], row[map['QR Printed At'] - 1]);
  var registrant = rowToRegistrant_(sh.getRange(newRow, 1, 1, lastCol).getValues()[0], map);
  registrant.name = String(registrant.name).trim();
  registrant.walkin = true;
  return { ok: true, registrant: registrant };
}

// Saves a "data:image/jpeg;base64,..." photo from the app into Drive: the folder the registration
// photos are in if the script can add to it, otherwise the walk-in photo folder.
function saveWalkinPhoto_(dataUri, id, name) {
  var m = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(String(dataUri));
  if (!m) return '';
  var bytes = Utilities.base64Decode(m[2]);
  var ext = m[1].toLowerCase().indexOf('png') !== -1 ? 'png' : 'jpg';
  var blob = Utilities.newBlob(bytes, m[1], id + ' - ' + name + '.' + ext);
  var main = mainPhotoFolder_();
  if (main) {
    try { return main.createFile(blob).getUrl(); }
    catch (err) { /* can view that folder but not add to it: use the walk-in folder */ }
  }
  var folders = DriveApp.getFoldersByName(WALKIN_PHOTO_FOLDER);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(WALKIN_PHOTO_FOLDER);
  return folder.createFile(blob).getUrl();
}

// The Drive folder everyone's registration photos are in. Found once from a photo already on the
// Registrants tab, then remembered in Script Property PHOTO_FOLDER_ID (set it by hand to override).
function mainPhotoFolder_() {
  var props = PropertiesService.getScriptProperties();
  try {
    var saved = props.getProperty('PHOTO_FOLDER_ID');
    if (saved === 'none') return null;
    if (saved) return DriveApp.getFolderById(saved);
    var sh = getSheet_(SHEET_REGISTRANTS);
    var map = headerMap_(sh);
    var n = Math.min(40, sh.getLastRow() - 1);
    if (!map['Photo URL'] || n < 1) return null;
    var urls = sh.getRange(2, map['Photo URL'], n, 1).getValues();
    for (var i = 0; i < urls.length; i++) {
      var fileId = driveIdFrom_(urls[i][0]);
      if (!fileId) continue;
      try {
        var parents = DriveApp.getFileById(fileId).getParents();
        if (parents.hasNext()) {
          var folder = parents.next();
          props.setProperty('PHOTO_FOLDER_ID', folder.getId());
          return folder;
        }
      } catch (err) { /* no access to that one; try the next */ }
    }
    props.setProperty('PHOTO_FOLDER_ID', 'none');
  } catch (err2) { /* fall back to the walk-in folder */ }
  return null;
}

// ---------- How many blank walk-in cards have been printed ----------
// Kept on an "App Settings" tab (created automatically) so every phone shows the same count.
// It only ever goes up: printing YSA-A0001 to YSA-A0012 sets it to 12, and a phone that printed
// fewer can't lower it. To start again, change the number on the tab by hand.
var SHEET_APP_SETTINGS = 'App Settings';
var WALKIN_PRINTED_KEY = 'Walk-in cards printed up to';

function appSettingsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_APP_SETTINGS);
  if (!sh) {
    sh = ss.insertSheet(SHEET_APP_SETTINGS);
    sh.getRange(1, 1, 1, 2).setValues([['Setting', 'Value']]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function appSettingRow_(sh, key) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var keys = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < keys.length; i++) { if (String(keys[i][0]).trim() === key) return i + 2; }
  return -1;
}

function getWalkinPrintedTo_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_APP_SETTINGS);
  if (!sh) return 0;
  var row = appSettingRow_(sh, WALKIN_PRINTED_KEY);
  if (row === -1) return 0;
  return parseInt(sh.getRange(row, 2).getValue(), 10) || 0;
}

function setWalkinPrintedTo_(body) {
  var n = Math.max(0, Math.min(9999, parseInt(body.to, 10) || 0));
  var sh = appSettingsSheet_();
  var row = appSettingRow_(sh, WALKIN_PRINTED_KEY);
  if (row === -1) { sh.appendRow([WALKIN_PRINTED_KEY, n]); return { ok: true, walkinPrintedTo: n }; }
  var current = parseInt(sh.getRange(row, 2).getValue(), 10) || 0;
  if (n > current) sh.getRange(row, 2).setValue(n);
  return { ok: true, walkinPrintedTo: Math.max(n, current) };
}

// Staff action "Reset all scanned walk-in cards".
// Deletes every Registrants row whose QR ID is YSA-A#### (the cards that have been scanned
// and signed up), from the bottom of the sheet upward so row numbers don't move under us.
// Each row's Drive photo is moved to Trash. A missing or already-trashed file is skipped
// and the row is still deleted. "Walk-in cards printed up to" is not read or written.
function resetWalkins_(body) {
  var sh = getSheet_(SHEET_REGISTRANTS);
  var map = headerMap_(sh);
  var lastRow = sh.getLastRow();
  var deleted = 0;
  var photosTrashed = 0;
  if (lastRow >= 2 && map['QR ID']) {
    var n = lastRow - 1;
    var ids = sh.getRange(2, map['QR ID'], n, 1).getValues();
    var photos = map['Photo URL'] ? sh.getRange(2, map['Photo URL'], n, 1).getValues() : null;
    var hits = [];
    for (var i = 0; i < n; i++) {
      var id = String(ids[i][0] == null ? '' : ids[i][0]).trim().toUpperCase();
      if (!WALKIN_ID_RE.test(id)) continue;
      hits.push({ row: i + 2, photo: photos ? String(photos[i][0] == null ? '' : photos[i][0]) : '' });
    }
    for (var j = hits.length - 1; j >= 0; j--) {
      var fileId = driveIdFrom_(hits[j].photo);
      if (fileId) {
        try {
          DriveApp.getFileById(fileId).setTrashed(true);
          photosTrashed++;
        } catch (err) { /* missing or already trashed — still delete the row */ }
      }
      sh.deleteRow(hits[j].row);
      deleted++;
    }
  }
  clearWalkinSelf_();   // WalkinSelf.gs: details people typed in themselves for these cards
  return { ok: true, deleted: deleted, photosTrashed: photosTrashed };
}
