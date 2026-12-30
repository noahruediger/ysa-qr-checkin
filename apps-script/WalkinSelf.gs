/**
 * Walk-ins filling in their own details before staff activate their card.
 *
 *   1. They scan the sign-up QR on the wall, which opens walkin.html on their own phone.
 *   2. They scan their blank card (YSA-A####), type their name, mobile and email, and take a selfie.
 *   3. That is saved to the "Walk-in Sign-ups" tab as Waiting. It is NOT on the Registrants tab, so
 *      the card does nothing yet and no staff phone treats them as signed up.
 *   4. Staff scan the card (or tap the person on Other > Walk-ins > Live) and tap Activate card.
 *      registerWalkin_ (Walkin.gs) then adds them to Registrants and marks the sign-up Activated.
 *
 * Public actions (no staff access code; the key in the wall QR is checked instead). They can only add a
 * waiting sign-up, and never return anyone's details:
 *   walkinInfo    is the link good, and is this card free
 *   walkinSubmit  save a waiting sign-up
 * Staff actions (normal access checks): walkinLink (the wall QR), walkinPending (details for a card),
 * walkinWaiting (the live list), walkinPhoto (their selfie), walkinClear (throw a waiting sign-up away).
 *
 * Setup: add this file next to Code.gs (+ next to Files > Script, name it "WalkinSelf"). Then
 * Deploy > Manage deployments > Edit > New version.
 */

var SHEET_WALKIN_SELF = 'Walk-in Sign-ups';
var WALKIN_SELF_HEADERS = ['Card', 'Name', 'Phone', 'Email', 'Ward', 'Sent At', 'Status', 'Activated At', 'Activated By', 'Phone Token', 'Photo URL'];
var WALKIN_SELF_SPARE = 100;   // cards accepted past the last printed number, in case a print count didn't sync

function walkinSelfSheet_(create) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_WALKIN_SELF);
  if (!sh && create) {
    sh = ss.insertSheet(SHEET_WALKIN_SELF);
    sh.getRange(1, 1, 1, WALKIN_SELF_HEADERS.length).setValues([WALKIN_SELF_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  } else if (sh && create && String(sh.getRange(1, 11).getValue()) !== 'Photo URL') {
    sh.getRange(1, 11).setValue('Photo URL');   // tab made before selfies were added
  }
  return sh;
}

function walkinSelfRow_(sh, id) {
  var last = sh ? sh.getLastRow() : 0;
  if (last < 2) return -1;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) { if (String(ids[i][0]).trim().toUpperCase() === id) return i + 2; }
  return -1;
}

function walkinKeyOk_(key) { return timingSame_(regMac_('WALKIN-SIGNUP'), String(key == null ? '' : key).trim()); }

function guardEmail_(v) {
  var t = guardText_(v, 120, false);
  return t != null && /^[^\s@,;<>'"=]+@[^\s@,;<>'"=]+\.[^\s@,;<>'"=]{2,}$/.test(t) ? t : null;
}

// '' when this card can take a sign-up from this phone, otherwise why not.
function walkinCardProblem_(id, token) {
  if (!WALKIN_ID_RE.test(id)) return 'notcard';
  var n = parseInt(id.slice(5), 10);
  if (n < 1 || n > getWalkinPrintedTo_() + WALKIN_SELF_SPARE) return 'notcard';
  var reg = getSheet_(SHEET_REGISTRANTS);
  if (locateQrRow_(reg, headerMap_(reg), id) !== -1) return 'used';
  var sh = walkinSelfSheet_(false), row = walkinSelfRow_(sh, id);
  if (row !== -1 && String(sh.getRange(row, 10).getValue()) !== token) return 'used';   // only the same phone can change it
  return '';
}

function walkinToken_(v) { var t = String(v == null ? '' : v); return /^[A-Za-z0-9]{16,64}$/.test(t) ? t : ''; }

// Public.
function walkinInfo_(p) {
  try {
    if (!walkinKeyOk_(p && p.key)) return regDenied_();
    if (!p.id) return { ok: true };
    var why = walkinCardProblem_(String(p.id).trim().toUpperCase(), walkinToken_(p.token));
    return why ? { ok: false, error: why } : { ok: true };
  } catch (err) { return { ok: false, error: 'Could not check that card. Try again.' }; }
}

// Public.
function walkinSubmit_(body) {
  try {
    if (!walkinKeyOk_(body && body.key)) return regDenied_();
    var id = String(body.id || '').trim().toUpperCase(), token = walkinToken_(body.token);
    if (!token) return regDenied_();
    var name = guardText_(body.name, 80, false);
    if (!name || name.charAt(0) === "'" || name.length < 2 || !/\p{L}/u.test(name)) return { ok: false, error: 'Enter your full name.' };
    var phone = guardPhone_(body.mobile);
    if (phone == null) return { ok: false, error: 'Enter a mobile number.' };
    var email = guardEmail_(body.email);
    if (email == null) return { ok: false, error: 'Check your email address.' };
    var ward = body.ward ? guardText_(body.ward, 80, false) : '';
    if (ward == null) return { ok: false, error: 'Ward or stake needs to be shorter.' };
    var photo = guardPhoto_(body.photo);
    if (photo.error) return { ok: false, error: photo.error };
    var early = walkinCardProblem_(id, token);   // before anything goes to Drive
    if (early) return { ok: false, error: early };
    var photoUrl = '';
    try { photoUrl = saveWalkinPhoto_(photo.dataUri, id, name); } catch (err2) { photoUrl = ''; }   // Walkin.gs
    if (!photoUrl) return { ok: false, error: 'Could not save the photo. Try again.' };
    var old = '';
    var res = withSheetLock_(function () {
      var why = walkinCardProblem_(id, token);
      if (why) return { ok: false, error: why };
      var sh = walkinSelfSheet_(true), row = walkinSelfRow_(sh, id);
      if (row !== -1) old = String(sh.getRange(row, 11).getValue() || '');
      if (row === -1) row = Math.max(2, sh.getLastRow() + 1);
      if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 100);
      sh.getRange(row, 1, 1, WALKIN_SELF_HEADERS.length).setNumberFormat('@')
        .setValues([[id, name, phone, email, ward, nowStamp_(), 'Waiting', '', '', token, photoUrl]]);
      return { ok: true };
    });
    if (res && res.ok) addLogLine_([nowStamp_(), '', '', LOG_LABELS.walkinSubmit, id, name, 'Waiting for their card to be activated']);   // Log.gs
    trashPhoto_(res && res.ok ? old : photoUrl);   // the photo that isn't used
    return res;
  } catch (err) { return { ok: false, error: 'Could not save. Try again.' }; }
}

function trashPhoto_(url) {
  var fileId = driveIdFrom_(url || '');   // Code.gs
  if (fileId) { try { DriveApp.getFileById(fileId).setTrashed(true); } catch (err) { /* already gone */ } }
}

// Staff. Everyone who has sent their details and is waiting for their card to be activated, oldest first.
function walkinWaiting_() {
  var sh = walkinSelfSheet_(false), last = sh ? sh.getLastRow() : 0;
  if (last < 2) return { ok: true, waiting: [] };
  return { ok: true, waiting: sh.getRange(2, 1, last - 1, 11).getValues().filter(function (v) { return String(v[6]).trim() === 'Waiting'; }).map(function (v) {
    return { id: String(v[0]).trim().toUpperCase(), name: String(v[1]), ward: String(v[4]), at: String(v[5]), photo: photoStamp_(v[10]) };
  }) };
}
// Short code that changes when they retake the photo, so phones know to load it again. '' = no photo.
function photoStamp_(url) { return driveIdFrom_(url || '').slice(-8); }

function walkinPhoto_(p) {
  var sh = walkinSelfSheet_(false), row = walkinSelfRow_(sh, String(p && p.id || '').trim().toUpperCase());
  return row === -1 ? { ok: false, error: 'No photo' } : drivePhotoUri_(String(sh.getRange(row, 11).getValue() || ''), false);   // Code.gs
}
function walkinSelfPhotoUrl_(id) {
  var sh = walkinSelfSheet_(false), row = walkinSelfRow_(sh, id);
  return row === -1 ? '' : String(sh.getRange(row, 11).getValue() || '');
}

// Staff. Throws a waiting sign-up away (wrong card, or a joke one) so the card is blank again. Runs in the sheet lock.
function walkinClear_(body) {
  var sh = walkinSelfSheet_(false), row = walkinSelfRow_(sh, String(body.id || '').trim().toUpperCase());
  if (row === -1) return { ok: true };
  if (String(sh.getRange(row, 7).getValue()).trim() !== 'Waiting') return { ok: false, error: 'That card has already been activated.' };
  var url = String(sh.getRange(row, 11).getValue() || '');
  sh.deleteRow(row);
  trashPhoto_(url);
  return { ok: true };
}

// Staff. What the person with this card typed in, or null.
function walkinPending_(p) {
  var sh = walkinSelfSheet_(false), row = walkinSelfRow_(sh, String(p && p.id || '').trim().toUpperCase());
  if (row === -1) return { ok: true, pending: null };
  var v = sh.getRange(row, 1, 1, 11).getValues()[0].map(function (c) { return String(c == null ? '' : c).trim(); });
  return { ok: true, pending: v[6] === 'Waiting' ? { name: v[1], phone: v[2], email: v[3], ward: v[4], at: v[5], photo: photoStamp_(v[10]) } : null };
}

// Staff. The link inside the wall QR. The same one works for everybody.
function walkinLink_(p) {
  var url = regPageBase_(p && p.page).replace(/register\.html$/i, 'walkin.html') + '?key=' + encodeURIComponent(regMac_('WALKIN-SIGNUP'));
  var api = webAppUrl_();
  if (api) url += '&api=' + encodeURIComponent(api);
  return { ok: true, url: url };
}

// Called by registerWalkin_ once the person is on the Registrants tab.
function walkinActivated_(id, by) {
  try {
    var sh = walkinSelfSheet_(false), row = walkinSelfRow_(sh, id);
    if (row !== -1) sh.getRange(row, 7, 1, 3).setValues([['Activated', nowStamp_(), String(by || '').slice(0, 60)]]);
  } catch (err) { /* they are signed up; this tab is only a record */ }
}

// Called by resetWalkins_, so every card is blank again.
function clearWalkinSelf_() {
  var sh = walkinSelfSheet_(false), last = sh ? sh.getLastRow() : 0;
  if (last < 2) return;
  // Activated ones' photos go with their Registrants row (resetWalkins_ trashes those).
  sh.getRange(2, 7, last - 1, 5).getValues().forEach(function (v) { if (String(v[0]).trim() === 'Waiting') trashPhoto_(v[4]); });
  var blank = [];
  for (var i = 2; i <= last; i++) blank.push(WALKIN_SELF_HEADERS.map(function () { return ''; }));
  sh.getRange(2, 1, last - 1, WALKIN_SELF_HEADERS.length).setValues(blank);
}
