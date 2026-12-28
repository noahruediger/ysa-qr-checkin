/**
 * On-the-day self-registration for people who already have a lanyard (a QR ID on the
 * Registrants tab) but never filled in the registration form (Form Done is not Yes).
 *
 * Staff (ACCESS_CODE, same as every other staff action) ask for a personal link:
 *   doGet action=regLink&id=YSA-1042
 *   doGet action=regWatch&id=YSA-1042   (poll while the QR is on screen)
 *
 * The attendee opens that link on their own phone. It does not use the staff access code.
 * Two public actions check an HMAC of the QR ID (Script Property REG_SECRET, created
 * automatically the first time it's needed) and nothing else:
 *   regInfo   — first name, and whether Form Done is already Yes
 *   regSubmit — write the answers and the selfie onto that one row
 *
 * A wrong key gets { ok:false, error:'invalid' } and no other fields, whether or not
 * the ID exists. Nothing personal is stored in the GitHub repo; the secret stays in
 * Script Properties.
 *
 * Setup: add this file next to Code.gs (+ next to Files > Script, name it "Register").
 * Code.gs already routes the actions. Then Deploy > Manage deployments > Edit > New version
 * so the /exec URL stays the same.
 */

var REG_ID_RE = /^YSA-\d{4}$/;
var REG_PAGE_DEFAULT = 'https://noahruediger.github.io/ysa-qr-checkin/register.html';
var REG_PHOTO_MAX = 1200000;   // decoded bytes, about 1.2 MB
var REG_SECRET_PROP = 'REG_SECRET';

// Columns the attendee is allowed to fill. Anything else on the row is left alone.
var REG_FIELDS_ = [
  'Phone', 'Emergency Contact Name', 'Emergency Contact Mobile',
  'Allergies', 'Allergy Detail', 'Dietary Restrictions', 'Dietary Detail',
  'Medical / Disability Notes', 'Form Done', 'Photo URL', 'Needs Reprint'
];

function regDenied_() { return { ok: false, error: 'invalid' }; }

function regSecret_() {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty(REG_SECRET_PROP);
  if (secret) return String(secret);
  var raw = Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + String(new Date().getTime()) + '|' + Utilities.getUuid();
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw);
  secret = Utilities.base64Encode(digest);
  props.setProperty(REG_SECRET_PROP, secret);
  return secret;
}

function b64url_(bytes) {
  return Utilities.base64Encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

// HMAC-SHA256 of the QR ID. The ID is already uppercased (YSA-1042).
function regMac_(id) {
  return b64url_(Utilities.computeHmacSha256Signature(String(id), regSecret_()));
}

// Compare two strings without returning early, so a wrong key doesn't reveal
// how many characters matched.
function timingSame_(a, b) {
  a = String(a == null ? '' : a);
  b = String(b == null ? '' : b);
  var n = a.length > b.length ? a.length : b.length;
  var diff = a.length === b.length ? 0 : 1;
  for (var i = 0; i < n; i++) {
    var ca = i < a.length ? a.charCodeAt(i) : 0;
    var cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= (ca ^ cb);
  }
  return diff === 0;
}

// A staff phone may ask for the registration page on the same site it is open on
// (GitHub Pages, or a local test server). Anything else is ignored so a request
// can't point the QR at some other website. Script Property REG_PAGE, when set,
// always wins.
function regPageAllowed_(raw) {
  var page = String(raw || '').trim().replace(/[?#].*$/, '').replace(/\/$/, '');
  if (!page) return '';
  if (/^https:\/\/noahruediger\.github\.io\/ysa-qr-checkin\/register\.html$/i.test(page)) return page;
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/register\.html$/i.test(page)) return page;
  return '';
}

function regPageBase_(requested) {
  var custom = PropertiesService.getScriptProperties().getProperty('REG_PAGE');
  if (custom && String(custom).trim()) return String(custom).trim().replace(/[?#].*$/, '').replace(/\/$/, '');
  return regPageAllowed_(requested) || REG_PAGE_DEFAULT;
}

function webAppUrl_() {
  try {
    var url = ScriptApp.getService().getUrl();
    if (url) return String(url);
  } catch (err) { /* older editor preview */ }
  return String(PropertiesService.getScriptProperties().getProperty('REG_EXEC') || '');
}

// True only when id+key match. Does not read the Sheet when the key is wrong,
// and does not say whether the ID exists.
function openReg_(idRaw, keyRaw) {
  var id = String(idRaw == null ? '' : idRaw).trim().toUpperCase();
  var key = String(keyRaw == null ? '' : keyRaw).trim();
  var macId = REG_ID_RE.test(id) ? id : 'YSA-0000';
  var expected = regMac_(macId);
  if (!timingSame_(expected, key) || !REG_ID_RE.test(id)) return { ok: false };
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS);
  var map = headerMap_(sh);
  var rowNum = locateQrRow_(sh, map, id);
  if (rowNum === -1) return { ok: false };
  var width = Math.max(1, sh.getLastColumn());
  var row = sh.getRange(rowNum, 1, 1, width).getValues()[0];
  if (String(row[col_(map, 'QR ID') - 1]).trim().toUpperCase() !== id) return { ok: false };
  if (map['Walk-in'] && isYes_(row[map['Walk-in'] - 1])) return { ok: false };
  return { ok: true, id: id, sh: sh, map: map, rowNum: rowNum, row: row, width: width };
}

function regFirstName_(row, map) {
  var first = map['First Name'] ? String(row[map['First Name'] - 1] == null ? '' : row[map['First Name'] - 1]).trim() : '';
  return first.slice(0, 40);
}

function regIsDone_(row, map) {
  return !!(map['Form Done'] && isYes_(row[map['Form Done'] - 1]));
}

// Public. Returns only the first name and whether they have already registered.
function regInfo_(params) {
  try {
    params = params || {};
    var gate = openReg_(params.id, params.key);
    if (!gate.ok) return regDenied_();
    return { ok: true, firstName: regFirstName_(gate.row, gate.map), registered: regIsDone_(gate.row, gate.map) };
  } catch (err) {
    return regDenied_();
  }
}

// Staff. Full link for the QR on the check-in phone. Requires the normal access checks
// (Code.gs runs those before it gets here).
function regLink_(params) {
  var id = String(params && params.id || '').trim().toUpperCase();
  if (!REG_ID_RE.test(id)) return { ok: false, error: 'Not a registrant QR ID' };
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS);
  var map = headerMap_(sh);
  if (!map['Form Done']) return { ok: false, error: 'The Registrants tab needs a Form Done column.' };
  var rowNum = locateQrRow_(sh, map, id);
  if (rowNum === -1) return { ok: false, error: 'Unknown ID: ' + id };
  var row = sh.getRange(rowNum, 1, 1, sh.getLastColumn()).getValues()[0];
  if (map['Walk-in'] && isYes_(row[map['Walk-in'] - 1])) {
    return { ok: false, error: 'Walk-ins sign up on the walk-in screen, not this link.' };
  }
  var key = regMac_(id);
  var url = regPageBase_(params && params.page) + '?id=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key);
  var api = webAppUrl_();
  if (api) url += '&api=' + encodeURIComponent(api);
  return { ok: true, url: url, registered: regIsDone_(row, map) };
}

// Staff poll while the QR is on screen. Same person record the check-in app already receives.
function regWatch_(params) {
  var id = String(params && params.id || '').trim().toUpperCase();
  if (!id) return { ok: false, error: 'Unknown ID' };
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS);
  var map = headerMap_(sh);
  var rowNum = locateQrRow_(sh, map, id);
  if (rowNum === -1) return { ok: false, error: 'Unknown ID: ' + id };
  var row = sh.getRange(rowNum, 1, 1, sh.getLastColumn()).getValues()[0];
  return { ok: true, registrant: rowToRegistrant_(row, map) };
}

function guardText_(v, max, multiline) {
  if (typeof v !== 'string') return null;
  var t = v.replace(/\u0000/g, '');
  if (multiline) t = t.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  else t = t.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ');
  t = t.trim();
  if (t.length > max) return null;
  // A leading = + - @ would become a formula when written to the Sheet.
  if (/^[=+\-@]/.test(t)) t = "'" + t;
  return t;
}

function guardPhone_(v) {
  var t = guardText_(v, 40, false);
  if (t == null) return null;
  t = t.replace(/^'/, '');   // "+61 ..." is fine: phone cells are always written as text
  if (!/^[0-9+\-().\s]+$/.test(t)) return null;
  var digits = t.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return t;
}

function byteAt_(bytes, i) {
  var b = bytes[i];
  if (b == null) return -1;
  return b < 0 ? b + 256 : b;
}

// data:image/jpeg;base64,... or png, under REG_PHOTO_MAX, with a real file header.
function guardPhoto_(dataUri) {
  if (typeof dataUri !== 'string' || !String(dataUri).trim()) return { error: 'Take a selfie first.' };
  var m = /^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUri);
  if (!m) return { error: 'That photo needs to be a JPEG or PNG.' };
  var b64 = m[2].replace(/\s/g, '');
  if (!b64) return { error: 'Take a selfie first.' };
  if (b64.length > Math.ceil(REG_PHOTO_MAX * 4 / 3) + 8) return { error: 'That photo is too large.' };
  var bytes;
  try { bytes = Utilities.base64Decode(b64); } catch (err) { return { error: 'That photo needs to be a JPEG or PNG.' }; }
  if (!bytes || bytes.length < 4 || bytes.length > REG_PHOTO_MAX) return { error: 'That photo is too large.' };
  var png = m[1].toLowerCase() === 'png';
  var headerOk = png
    ? (byteAt_(bytes, 0) === 0x89 && byteAt_(bytes, 1) === 0x50 && byteAt_(bytes, 2) === 0x4E && byteAt_(bytes, 3) === 0x47)
    : (byteAt_(bytes, 0) === 0xFF && byteAt_(bytes, 1) === 0xD8 && byteAt_(bytes, 2) === 0xFF);
  if (!headerOk) return { error: 'That photo needs to be a JPEG or PNG.' };
  var mime = png ? 'image/png' : 'image/jpeg';
  return { dataUri: 'data:' + mime + ';base64,' + b64 };
}

// photoOptional: staff filling the form in for someone can save it without a photo.
function validateReg_(body, photoOptional) {
  body = body || {};
  var mobile = guardPhone_(body.mobile);
  if (mobile == null) return { ok: false, error: 'Enter a mobile number.' };
  var emergencyName = guardText_(body.emergencyName, 80, false);
  if (emergencyName == null || emergencyName.replace(/^'/, '').length < 2 || !/\p{L}/u.test(emergencyName)) {
    return { ok: false, error: 'Enter an emergency contact name.' };
  }
  var emergencyPhone = guardPhone_(body.emergencyPhone);
  if (emergencyPhone == null) return { ok: false, error: 'Enter an emergency contact phone.' };
  var allergies = body.allergies == null || body.allergies === '' ? '' : guardText_(body.allergies, 500, true);
  if (allergies == null) return { ok: false, error: 'Allergies and dietary needs need to be shorter.' };
  var medical = body.medical == null || body.medical === '' ? '' : guardText_(body.medical, 800, true);
  if (medical == null) return { ok: false, error: 'Medical info needs to be shorter.' };
  var photo = photoOptional && !body.photo ? { dataUri: '' } : guardPhoto_(body.photo);
  if (photo.error) return { ok: false, error: photo.error };
  return {
    ok: true,
    mobile: mobile,
    emergencyName: emergencyName,
    emergencyPhone: emergencyPhone,
    allergies: allergies,
    medical: medical,
    photo: photo.dataUri
  };
}

function regColsReady_(map) {
  for (var i = 0; i < REG_FIELDS_.length; i++) {
    if (!map[REG_FIELDS_[i]]) return false;
  }
  return true;
}

function putReg_(sh, map, rowNum, row, header, value, asText) {
  if (!map[header]) return;
  if (asText) sh.getRange(rowNum, map[header]).setNumberFormat('@');
  markDirty_(row, map[header], value, false);
}

// Public. Writes only this person's registration answers. The row is found by QR ID again
// inside the lock, never by a row number from the phone.
function regSubmit_(body) {
  try {
    body = body || {};
    var gate = openReg_(body.id, body.key);
    if (!gate.ok) return regDenied_();
    var cleaned = validateReg_(body);
    if (!cleaned.ok) return { ok: false, error: cleaned.error };
    if (!regColsReady_(gate.map)) return { ok: false, error: 'Could not save. Try again.' };

    return saveReg_(gate, cleaned, { action: 'regSubmit', id: gate.id });
  } catch (err) {
    return { ok: false, error: 'Could not save. Try again.' };
  }
}

// Staff filling in the same form at the desk (computer or phone). Normal staff access checks apply
// (Code.gs runs those before it gets here).
function staffRegister_(body) {
  var id = String(body.id || '').trim().toUpperCase();
  if (!REG_ID_RE.test(id)) return { ok: false, error: 'Not a registrant QR ID' };
  var gate = openReg_(id, regMac_(id));
  if (!gate.ok) return { ok: false, error: 'Unknown ID: ' + id };
  var cleaned = validateReg_(body, true);
  if (!cleaned.ok) return cleaned;
  if (!regColsReady_(gate.map)) return { ok: false, error: 'The Registrants tab is missing a form column.' };
  return saveReg_(gate, cleaned, { action: 'staffRegister', id: id, by: body.by, deviceId: body.deviceId });
}

function saveReg_(gate, cleaned, logBody) {
  try {
    var who = (regFirstName_(gate.row, gate.map) + ' ' +
      (gate.map['Last Name'] ? String(gate.row[gate.map['Last Name'] - 1] || '') : '')).trim();
    var photoUrl = '';
    try { if (cleaned.photo) photoUrl = saveWalkinPhoto_(cleaned.photo, gate.id, who || gate.id); }
    catch (photoErr) { photoUrl = ''; }
    if (cleaned.photo && !photoUrl) return { ok: false, error: 'Could not save the photo. Try again.' };

    var id = gate.id;
    var out = withSheetLock_(function () {
      var sh = getSheet_(SHEET_REGISTRANTS);
      var map = headerMap_(sh);
      if (!regColsReady_(map)) return { ok: false, error: 'Could not save. Try again.' };
      var rowNum = locateQrRow_(sh, map, id);
      if (rowNum === -1) return { ok: false, error: 'Could not save. Try again.' };
      var width = Math.max(1, sh.getLastColumn());
      var row = sh.getRange(rowNum, 1, 1, width).getValues()[0];
      if (String(row[col_(map, 'QR ID') - 1]).trim().toUpperCase() !== id) {
        rowNum = locateQrRow_(sh, map, id);
        if (rowNum === -1) return { ok: false, error: 'Could not save. Try again.' };
        row = sh.getRange(rowNum, 1, 1, width).getValues()[0];
        if (String(row[col_(map, 'QR ID') - 1]).trim().toUpperCase() !== id) {
          return { ok: false, error: 'Could not save. Try again.' };
        }
      }
      if (map['Walk-in'] && isYes_(row[map['Walk-in'] - 1])) return regDenied_();
      var note = cleaned.allergies;
      var yes = note ? 'Yes' : 'No';
      putReg_(sh, map, rowNum, row, 'Phone', cleaned.mobile, true);
      putReg_(sh, map, rowNum, row, 'Emergency Contact Name', cleaned.emergencyName, true);
      putReg_(sh, map, rowNum, row, 'Emergency Contact Mobile', cleaned.emergencyPhone, true);
      putReg_(sh, map, rowNum, row, 'Allergies', yes, false);
      putReg_(sh, map, rowNum, row, 'Allergy Detail', note, false);
      putReg_(sh, map, rowNum, row, 'Dietary Restrictions', yes, false);
      putReg_(sh, map, rowNum, row, 'Dietary Detail', note, false);
      putReg_(sh, map, rowNum, row, 'Medical / Disability Notes', cleaned.medical, false);
      if (photoUrl) putReg_(sh, map, rowNum, row, 'Photo URL', photoUrl, false);
      putReg_(sh, map, rowNum, row, 'Form Done', 'Yes', false);
      putReg_(sh, map, rowNum, row, 'Needs Reprint', 'Yes', false);
      // They need a lanyard now, so they go straight on the quick print list.
      putReg_(sh, map, rowNum, row, 'Quick Print', 'Yes', false);
      putReg_(sh, map, rowNum, row, 'Quick Print At', nowStamp_(), true);
      flushDirty_(sh, rowNum, row, map);
      return { ok: true, registrant: rowToRegistrant_(row, map) };
    });
    var logged = commitWrite_(logBody, out);
    if (!logged || logged.error === 'busy') return { ok: false, error: 'busy' };
    if (!logged.ok) return { ok: false, error: 'Could not save. Try again.' };
    return logBody.action === 'staffRegister' ? logged : { ok: true, registered: true };
  } catch (err) {
    return { ok: false, error: 'Could not save. Try again.' };
  }
}
