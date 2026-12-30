/**
 * Audit trail for the YSA QR Check-In app.
 *
 * Every change made through the app is added as a row on a "Log" tab (created automatically):
 * when, which staff member (the name they typed in the app), which phone, what they did, and to whom.
 * Phones also fill in "Checked In By", "Lost By", "Pack Given By", "Shirt Given By" and "Picked Up By"
 * on the Registrants tab, so the app can say e.g. "Already checked in at 9:42 AM by Ella".
 *
 * The names come from each phone (Settings > This phone), so they're as good as what people typed:
 * a record, not proof.
 *
 * Setup: add this file next to Code.gs (+ next to Files > Script, name it "Log"). Then
 * Deploy > Manage deployments > Edit > New version.
 */

var SHEET_LOG = 'Log';
var LOG_HEADERS = ['Time', 'Staff', 'Device', 'Action', 'QR ID', 'Name', 'Detail'];
// Then, for the app's Change log and Undo buttons (hidden columns): this line's own code ("u1a2b3c4d5e.1", the
// number is how many cells of undo data follow), the code of the line it undid, and what each cell was before
// and after. Clearing or sorting them only costs the Undo buttons.
var LOG_EXTRA = ['Undo Code', 'Undoes', 'Undo Data', 'Undo Data 2', 'Undo Data 3', 'Undo Data 4'];
var LOG_KEY_COL = 8, LOG_OF_COL = 9, LOG_DATA_COL = 10, LOG_PAGE = 50;

function logSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_LOG);
  if (!sh) {
    sh = ss.insertSheet(SHEET_LOG);
    sh.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), 1).setNumberFormat('@');   // keep "12 Nov, 9:42 AM" as text
  }
  var cache = CacheService.getScriptCache();
  if (!cache.get('logCols2')) {
    var width = LOG_HEADERS.length + LOG_EXTRA.length;
    if (sh.getMaxColumns() < width) sh.insertColumnsAfter(sh.getMaxColumns(), width - sh.getMaxColumns());
    if (String(sh.getRange(1, LOG_KEY_COL).getValue()) !== LOG_EXTRA[0]) {
      sh.getRange(1, LOG_KEY_COL, sh.getMaxRows(), LOG_EXTRA.length).setNumberFormat('@');
      sh.getRange(1, LOG_KEY_COL, 1, LOG_EXTRA.length).setValues([LOG_EXTRA]).setFontWeight('bold');
      sh.hideColumns(LOG_KEY_COL, LOG_EXTRA.length);
    }
    cache.put('logCols2', '1', 21600);
  }
  return sh;
}

var LOG_LABELS = {
  checkin: 'Checked in', uncheckin: 'Check-in undone', setLost: 'Lost flag', toggleLost: 'Lost flag',
  markPrinted: 'Lanyards printed', markPickedUp: 'Airport pickup',
  markTask: 'Check-in list', resetPrinted: 'Reset printing', resetCheckins: 'Reset check-in data', registerWalkin: 'Walk-in signed up',
  resetWalkins: 'Reset scanned walk-ins',
  regSubmit: 'Self-registered', clearReprint: 'Reprint done', trashCard: 'Card trashed',
  setQuickPrint: 'Quick print list', markFobPrinted: 'Fob labels printed', setPhoto: 'Photo retaken', addPerson: 'Person added at desk', staffRegister: 'Signed up by staff', undo: 'Undo',
  setStaffAccess: 'Staff access changed', registerStaff: 'Phone signed up', reportProblem: 'Problem reported', setProblemStatus: 'Problem updated',
  helperFob: 'Helper fob', walkinClear: 'Walk-in details deleted', walkinSubmit: 'Walk-in filled in their details'
};

var LOG_PREP_ = { printed: 'QR printed', qr: 'QR attached', fob: 'Fob attached', fobprinted: 'Fob label printed', foblabel: 'Fob labelled' };

function logAction_(body, out) {
  try {
    var r = out && out.registrant;
    var detail = '';
    var a = body.action;
    if (a === 'setLost' || a === 'toggleLost') detail = r && r.lost ? 'Marked LOST' : 'Marked found';
    else if (a === 'markTask' && LOG_PREP_[body.task]) detail = LOG_PREP_[body.task] + (isTrue_(body.value) ? '' : ' untick');
    else if (a === 'markFobPrinted') detail = (out.count || 0) + ' label(s)';
    else if (a === 'setQuickPrint') detail = isTrue_(body.value) ? 'Added' : 'Removed';
    else if (a === 'markTask') detail = (body.task === 'pack' ? 'Pack' : body.task === 'shirt' ? 'Shirt' : body.task === 'fobgiven' ? 'Fob' : body.task) + (isTrue_(body.value) ? ' given' : ' untick');
    else if (a === 'markPickedUp') detail = isTrue_(body.value) ? 'Picked up' : 'Pickup undone';
    else if (a === 'markPrinted') detail = (body.ids ? body.ids.length : 1) + ' card(s)';
    else if (a === 'resetPrinted') detail = (out.reset || 0) + ' reset';
    else if (a === 'resetCheckins' && out.counts) detail = out.counts.checkedIn + ' check-ins, ' + out.counts.pack + ' packs, ' + out.counts.shirt + ' shirts, ' + out.counts.pickedUp + ' pickups';
    else if (a === 'resetWalkins') detail = (out.deleted || 0) + ' walk-in row' + ((out.deleted || 0) === 1 ? '' : 's') + ' deleted, ' + (out.photosTrashed || 0) + ' photo' + ((out.photosTrashed || 0) === 1 ? '' : 's') + ' trashed';
    else if (a === 'regSubmit') detail = 'On-the-day registration';
    else if (a === 'clearReprint') detail = 'Reprint marked done';
    else if (a === 'undo') detail = String(out.detail || '');
    else if (a === 'trashCard') detail = 'Back to not printed and not attached';
    var ids = a === 'markPrinted' || a === 'resetCheckins' ? '' : String(body.id || (r && r.id) || '');
    // appendRow, because Sheets does it in one step: two phones saving at once can't land on the same line.
    logSheet_().appendRow(logLine_(out, [
      nowStamp_(),
      String(body.by || '').slice(0, 60),
      String(body.deviceId || '').slice(0, 40),
      LOG_LABELS[a] || a,
      ids,
      r ? String(r.name || '').trim() : '',
      detail
    ]));
  } catch (err) { /* the change itself already worked; never fail it over the log */ }
}

function newLogKey_() { return 'u' + Utilities.getUuid().replace(/-/g, '').slice(0, 11); }

// Adds the hidden columns to a log line. appendRow reads values the way typing does, so times (and anything
// that looks like a formula) get a leading ' to stay as plain text; Sheets doesn't keep the '.
function logLine_(out, cells) {
  var data = String(out && out._data || ''), parts = [];
  for (var i = 0; i < data.length; i += UNDO_CELL) parts.push(data.slice(i, i + UNDO_CELL));
  return cells.concat([(out && out._key || newLogKey_()) + '.' + parts.length, String(out && out.ofKey || '')], parts).map(function (c, i) {
    return i === 0 || /^[=+\-@]/.test(String(c)) ? "'" + c : c;
  });
}

// Things worth a line in the Change log that don't change anyone's row.
var LOG_ONLY = { setStaffAccess: 1, registerStaff: 1, reportProblem: 1, setProblemStatus: 1, walkinClear: 1, helperFob: 1 };
function logOnly_(body, out) {
  var a = body.action, name = '', detail = '';
  if (a === 'registerStaff' && !out.isNew) return;   // phones say hello every time they open
  if (a === 'setStaffAccess') {
    var who = (out.staff || []).filter(function (s) { return String(s.id || s.deviceId) === String(body.target); })[0];
    name = who ? String(who.name || '') : '';
    detail = [body.status, body.role].filter(function (x) { return x; }).join(', ');
  } else if (a === 'helperFob') { name = String(out.who || ''); detail = isTrue_(body.value) ? 'Fob given' : 'Fob given untick';
  } else if (a === 'reportProblem') detail = String(body.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  else if (a === 'setProblemStatus') detail = String(body.status || '');
  else if (a === 'registerStaff') name = String(body.name || '');
  addLogLine_([nowStamp_(), String(body.by || '').slice(0, 60), String(body.deviceId || '').slice(0, 40), LOG_LABELS[a], a === 'walkinClear' ? String(body.id || '') : '', name.slice(0, 60), detail]);
}
function addLogLine_(cells) {
  try { logSheet_().appendRow(logLine_(null, cells)); } catch (err) { /* only a record */ }
}

// ---------- Other > Change log ----------
// A line from before lines had codes is known by its time, action and person.
function logRowKey_(v) {
  var k = String(v[LOG_KEY_COL - 1] || '').split('.')[0];
  return k || '~' + [v[0], v[3], v[4]].join('|');
}
function logActionOf_(label) {
  if (label === LOG_LABELS.setLost) return 'setLost';
  for (var a in LOG_LABELS) if (LOG_LABELS[a] === label) return a;
  return '';
}
// Codes of the lines that have been undone. An undo that was undone itself doesn't count.
function logUndone_(codes) {
  var gone = {};
  for (var i = codes.length - 1; i >= 0; i--) {
    var of = String(codes[i][1] || '');
    if (of && !gone[String(codes[i][0]).split('.')[0]]) gone[of] = true;
  }
  return gone;
}
function logCodes_(sh) {
  var n = sh.getLastRow() - 1;
  return n < 1 ? [] : sh.getRange(2, LOG_KEY_COL, n, 2).getValues();
}

// doGet action=log. Newest first, 50 at a time: before=<row> for older ones, after=<row> for ones added since.
function logPage_(p) {
  var sh = logSheet_(), last = sh.getLastRow(), rev = getRevNumber_();
  if (last < 2) return { ok: true, rows: [], more: false, top: 1, gone: [], rev: rev };
  var before = parseInt(p && p.before, 10) || last + 1, after = parseInt(p && p.after, 10) || 0;
  var to = Math.min(last, before - 1), from = after ? Math.max(2, after + 1) : Math.max(2, to - LOG_PAGE + 1);
  if (after && last - after > 400) from = last - 399;
  var rows = to < from ? [] : sh.getRange(from, 1, to - from + 1, LOG_OF_COL).getValues();
  var out = [];
  rows.forEach(function (v, i) {
    if (!String(v[3]).trim()) return;
    var a = logActionOf_(String(v[3])), key = logRowKey_(v);
    out.push({ r: from + i, k: key, t: isDate_(v[0]) ? String(asAppTime_(v[0])) : String(v[0]), by: String(v[1]), a: a, l: String(v[3]), id: String(v[4]), n: String(v[5]).trim(), d: String(v[6]),
      u: Number(String(v[LOG_KEY_COL - 1]).split('.')[1]) > 0 || a === 'markPrinted' || a === 'registerWalkin' ? 1 : 0 });
  });
  return { ok: true, rows: out.reverse(), more: !after && from > 2, top: last, gone: Object.keys(logUndone_(logCodes_(sh))), rev: rev };
}

function isTrue_(v) { return v === true || String(v).toLowerCase() === 'true'; }
