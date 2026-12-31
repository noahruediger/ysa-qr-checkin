/**
 * QR Check-In — webhook backend for the YSA convention check-in app.
 * Bound to the "Brisbane YSA Convention 2026-27 – MASTER LIST" Google Sheet.
 *
 * Deploy: Extensions > Apps Script (paste this whole file as Code.gs) >
 * Deploy > New deployment > type "Web app" > Execute as "Me" >
 * Who has access "Anyone" > Deploy > copy the /exec URL.
 *
 * Reads/writes are done by column HEADER NAME (not fixed column letters).
 * The live Registrants tab uses College, Room Number, T-Shirt Colour,
 * T-Shirt Size and Shirt Paid for the person page.
 */

var SHEET_REGISTRANTS = 'Registrants';

function getSheet_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('Sheet not found: ' + name);
  return sh;
}

// The app's own column names, plus the registration form's question wording for each, so the
// script also understands a sheet that still has the form's headers ("Ward/ Branch:", "Will you
// need transportation from the airport?" ...). An exact header always wins over an alias.
var HEADER_ALIASES = {
  'Registration Timestamp': [/^timestamp$/i],
  'First Name': [/^first name/i],
  'Last Name': [/^last name/i],
  'Preferred Name': [/^preferred name/i],
  'Email': [/^e-?mail/i],
  'Phone': [/^phone/i, /^mobile/i],
  'LDS Member': [/member of the church/i],
  'Ward': [/^ward/i],
  'Stake': [/^stake/i],
  'Emergency Contact Name': [/^emergency contact name/i],
  'Emergency Contact Relationship': [/relationship to emergency contact/i],
  'Emergency Contact Mobile': [/^emergency contact (mobile|phone|number)/i],
  'On-site / Off-site': [/on-?site attendee or off-?site/i],
  'Requested Roommates': [/roomed near/i],
  'Arrival Day/Time': [/what day and time do you plan on arriving/i],
  'Airport Pickup Needed': [/transportation from the airport/i],
  'Pickup Time': [/preferred pick-?up time/i],
  'Return Airport Transport Needed': [/return airport transport/i],
  'T-Shirt': [/convention t-?shirt/i],
  'Dietary Restrictions': [/do you have any dietary/i],
  'Dietary Detail': [/list your dietary/i],
  'Allergies': [/do you have any allergies/i],
  'Allergy Detail': [/list your allergies/i],
  'Medical / Disability Notes': [/medications you are currently taking/i, /^medical/i],
  'Other Needs for Convenors': [/other needs or considerations/i],
  'Interested in Temple Ordinances': [/participate in temple ordinances/i],
  'Brisbane Temple Worker': [/brisbane temple worker/i],
  'Gender': [/^gender/i],
  'DOB': [/^date of birth/i]
};

function headerMap_(sheet) {
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var map = {};
  headers.forEach(function (h, i) { var k = String(h).trim(); if (k && !map[k]) map[k] = i + 1; }); // 1-based column index
  Object.keys(HEADER_ALIASES).forEach(function (canon) {
    if (map[canon]) return;
    for (var i = 0; i < headers.length; i++) {
      var h = String(headers[i]).trim();
      if (HEADER_ALIASES[canon].some(function (re) { return re.test(h); })) { map[canon] = i + 1; return; }
    }
  });
  return map;
}

// A form answer that means yes: "Yes", "yes please", "Y". Anything else (blank, No, N/A) is no.
function isYes_(v) { return /^\s*y(es)?\b/i.test(String(v == null ? '' : v)); }
// A free-text answer that isn't just "no": "No", "none", "n/a", "-" and blanks count as nothing.
function realText_(v) {
  var t = String(v == null ? '' : v).trim();
  return /^(no|none|nil|n\/?a|na|-+|\.)$/i.test(t) ? '' : t;
}

function readRegistrants_() {
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS);
  var map = headerMap_(sh);
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return { sheet: sh, map: map, rows: [] };
  var lastCol = sh.getLastColumn();
  var values = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  ROOM_COUNTS_ = roomCounts_(values, map);
  return { sheet: sh, map: map, rows: values, firstDataRow: 2 };
}

// ---------- follow-ups (flags) ----------
// Each person gets a list of "issues" for the app's Follow-ups page and person page:
//  - the Flag / Flag Note the committee set on the Sheet (typed by what the note talks about)
//  - live checks that clear themselves once fixed: on-site with no room, two people in one
//    room, airport pickup with no time.
var ROOM_COUNTS_ = null;   // "college|room" -> how many active people have it (set on each read)
function roomKey_(row, map) {
  var college = map['College'] ? String(row[map['College'] - 1] || '').trim().toLowerCase() : '';
  var room = map['Room Number'] ? String(row[map['Room Number'] - 1] || '').trim().toLowerCase() : '';
  return room ? college + '|' + room : '';
}
function roomCounts_(rows, map) {
  var counts = {};
  rows.forEach(function (row) {
    if (isHiddenRow_(row, map)) return;
    var k = roomKey_(row, map);
    if (k) counts[k] = (counts[k] || 0) + 1;
  });
  return counts;
}
var FOLLOWUP_TYPES_ = [
  ['Form not filled', /didn't fill out the form|never did the registration form/i],
  ['Room', /room/i],
  ['Airport pickup', /airport pickup|pickup time/i],
  ['Duplicate / email', /email|duplicate|signed up twice|same name/i],
  ['Temple', /temple/i],
  ['Ticket', /eventbrite|ticket/i],
  ['Shirt', /shirt/i],
  ['Name check', /list has|matched/i],
  ['Team', /team/i],
  ['Gender', /gender/i]
];
function followUpType_(note) {
  for (var i = 0; i < FOLLOWUP_TYPES_.length; i++) if (FOLLOWUP_TYPES_[i][1].test(note)) return FOLLOWUP_TYPES_[i][0];
  return 'Other';
}
function followUps_(row, map) {
  var issues = [];
  var flagCell = map['Flag'] ? row[map['Flag'] - 1] : '';
  var flagged = flagCell === true || /^(true|yes)$/i.test(String(flagCell).trim());
  var note = map['Flag Note'] ? String(row[map['Flag Note'] - 1] || '').trim() : '';
  if (flagged) issues.push({ type: followUpType_(note), note: note || 'Flagged on the Sheet (no note).', manual: true });
  if (!isHiddenRow_(row, map) && !isHelperRow_(row, map)) {
    var ticket = map['Ticket'] ? String(row[map['Ticket'] - 1] || '').trim().toLowerCase() : '';
    var k = roomKey_(row, map);
    if (ticket === 'on-site' && !k) issues.push({ type: 'Room', note: 'On-site ticket but no room yet.' });
    if (k && ROOM_COUNTS_ && ROOM_COUNTS_[k] > 1) {
      issues.push({ type: 'Room', note: 'Same room as someone else (' + String(row[map['College'] - 1] || '') + ' ' + String(row[map['Room Number'] - 1] || '') + ').' });
    }
    if (isYes_(map['Airport Pickup Needed'] ? row[map['Airport Pickup Needed'] - 1] : '') &&
        !String(map['Pickup Time'] ? row[map['Pickup Time'] - 1] : '').trim()) {
      issues.push({ type: 'Airport pickup', note: 'Airport pickup says Yes but no pickup time.' });
    }
  }
  return { flagged: flagged, flagNote: note, issues: issues };
}

// People whose Ticket column says Cancelled/Refunded or No ticket stay on the Sheet (so the
// committee can still see them) but are left out of the app: no list, no search, no lanyard.
// A Sheet without a Ticket column shows everyone, as before.
var HIDDEN_TICKET_RE = /^\s*(cancel|refund|no\s*ticket)/i;
function isHiddenRow_(row, map) {
  // A row with no QR ID isn't a person: usually an empty row under the list that some column
  // (a checkbox, a formula) still reaches, which makes getLastRow() run past the real data.
  if (map['QR ID'] && !String(row[map['QR ID'] - 1] == null ? '' : row[map['QR ID'] - 1]).trim()) return true;
  if (!map['Ticket']) return false;
  return HIDDEN_TICKET_RE.test(String(row[map['Ticket'] - 1] == null ? '' : row[map['Ticket'] - 1]));
}
function visibleRows_(reg) {
  return reg.rows.filter(function (row) { return !isHiddenRow_(row, reg.map); });
}

// On-site people have a room, so their lanyard also needs a room fob. Ticket wins; a Sheet
// without a Ticket answer falls back to the form's On-site / Off-site question.
var ONSITE_RE = /^\s*on[\s-]?site/i;
function isOnsiteRow_(row, map) {
  if (isHelperRow_(row, map)) return true;   // Helpers.gs
  var ticket = map['Ticket'] ? String(row[map['Ticket'] - 1] || '').trim() : '';
  if (ticket && /site/i.test(ticket)) return ONSITE_RE.test(ticket);
  var stay = map['On-site / Off-site'] ? String(row[map['On-site / Off-site'] - 1] || '').trim() : '';
  return ONSITE_RE.test(stay);
}

function col_(map, name) {
  var idx = map[name];
  if (!idx) throw new Error('Missing expected column: ' + name);
  return idx;
}

function actualName_(first, last) { return (String(first == null ? '' : first) + ' ' + String(last == null ? '' : last)).replace(/\s+/g, ' ').trim(); }

function rowToRegistrant_(row, map) {
  // Reading is forgiving: a column the sheet doesn't have just reads as blank. (Writes still
  // need their column, and QR ID is always required.)
  function g(name) { return map[name] ? row[map[name] - 1] : ''; }
  function opt(name) { return map[name] ? (String(row[map[name] - 1] || '').trim() || null) : null; }
  var yes = function (v) { return String(v).trim().toLowerCase() === 'yes'; };
  var dietDetail = realText_(g('Dietary Detail'));
  var dietAnswer = realText_(g('Dietary Restrictions'));
  var dietary = dietDetail || (isYes_(dietAnswer) ? 'Dietary requirement' : (dietAnswer && !/^y/i.test(dietAnswer) ? dietAnswer : '')) || null;
  var allergyDetail = realText_(g('Allergy Detail'));
  var allergyAnswer = realText_(g('Allergies'));
  var allergy = allergyDetail || (isYes_(allergyAnswer) ? 'Yes (see Details)' : (allergyAnswer && !/^y/i.test(allergyAnswer) ? allergyAnswer : '')) || null;
  var fu = followUps_(row, map);
  return {
    id: String(row[col_(map, 'QR ID') - 1]).trim(),
    helper: isHelperRow_(row, map) || undefined,   // Helpers.gs
    role: isHelperRow_(row, map) ? opt('Tag') : undefined,
    masterKey: isHelperRow_(row, map) ? hasMasterKey_(row, map) : undefined,
    // Their actual name. The preferred one is only sent when it's different, so searching it still finds them.
    name: actualName_(g('First Name') || g('Preferred Name'), g('Last Name')),
    preferred: actualName_(g('Preferred Name'), '').toLowerCase() === actualName_(g('First Name'), '').toLowerCase() ? null : (opt('Preferred Name')),
    firstName: g('First Name'),
    lastName: g('Last Name'),
    ward: g('Ward'),
    stake: g('Stake'),
    dietary: dietary,
    allergy: allergy,
    medical: !!realText_(g('Medical / Disability Notes')),
    checkedIn: yes(g('Checked In')),
    checkedInAt: asAppTime_(g('Checked In At')),
    qrPrinted: yes(g('QR Printed')),
    qrPrintedAt: asAppTime_(g('QR Printed At')),
    lost: yes(g('Lost')),
    lostAt: asAppTime_(g('Lost At')),
    needsPickup: isYes_(g('Airport Pickup Needed')),
    pickupTime: asAppTime_(g('Pickup Time')),
    team: g('Team') || null,
    photo: photoFor_(row, map),
    pickedUp: map['Picked Up'] ? yes(row[map['Picked Up'] - 1]) : false,
    pickedUpAt: map['Picked Up At'] ? asAppTime_(row[map['Picked Up At'] - 1]) : null,
    packGiven: map['Pack Given'] ? yes(row[map['Pack Given'] - 1]) : false,
    packGivenAt: map['Pack Given At'] ? asAppTime_(row[map['Pack Given At'] - 1]) : null,
    shirtGiven: map['Shirt Given'] ? yes(row[map['Shirt Given'] - 1]) : false,
    shirtGivenAt: map['Shirt Given At'] ? asAppTime_(row[map['Shirt Given At'] - 1]) : null,
    // Lanyard preparation (before convention). Separate from check-in: these never set Checked In.
    qrInserted: map['QR Inserted'] ? yes(row[map['QR Inserted'] - 1]) : false,
    qrInsertedAt: map['QR Inserted At'] ? asAppTime_(row[map['QR Inserted At'] - 1]) : null,
    fobAttached: map['Fob Attached'] ? yes(row[map['Fob Attached'] - 1]) : false,
    fobAttachedAt: map['Fob Attached At'] ? asAppTime_(row[map['Fob Attached At'] - 1]) : null,
    fobPrinted: map['Fob Label Printed'] ? yes(row[map['Fob Label Printed'] - 1]) : false,
    fobPrintedAt: map['Fob Label Printed At'] ? asAppTime_(row[map['Fob Label Printed At'] - 1]) : null,
    fobPrintedBy: opt('Fob Label Printed By'),
    fobLabelled: map['Fob Labelled'] ? yes(row[map['Fob Labelled'] - 1]) : false,
    fobLabelledAt: map['Fob Labelled At'] ? asAppTime_(row[map['Fob Labelled At'] - 1]) : null,
    fobLabelledBy: opt('Fob Labelled By'),
    // Handed over at the check-in desk (on-site people only).
    fobGiven: map['Fob Received'] ? yes(row[map['Fob Received'] - 1]) : false,
    fobGivenAt: map['Fob Received At'] ? asAppTime_(row[map['Fob Received At'] - 1]) : null,
    fobGivenBy: opt('Fob Received By'),
    // 'waiting' = on the quick print list, 'printed' = on it and already printed.
    quickPrint: quickPrintOf_(g('Quick Print')),
    late: lateTime_(map['Late Check-in'] ? row[map['Late Check-in'] - 1] : ''),   // around when they'll get here
    upgraded: isYes_(opt('Upgraded')) || undefined,   // off-site to on-site; the Upgraded column on Registrants
    gender: opt('Gender'),
    shirtsOrdered: opt('Shirts Ordered'),
    ticket: opt('Ticket'),
    onsite: isOnsiteRow_(row, map),
    walkin: map['Walk-in'] ? yes(row[map['Walk-in'] - 1]) : false,
    // Form Done is a source column on the master. Missing column means "don't block check-in"
    // (a sheet that never had the column isn't a room full of unregistered people).
    formDone: map['Form Done'] ? isYes_(g('Form Done')) : true,
    needsReprint: map['Needs Reprint'] ? isYes_(g('Needs Reprint')) : false,
    phone: phoneText_(g('Phone')),
    flagged: fu.flagged,
    flagNote: fu.flagNote || null,
    issues: fu.issues,
    checkedInBy: opt('Checked In By'),
    lostBy: opt('Lost By'),
    packGivenBy: opt('Pack Given By'),
    shirtGivenBy: opt('Shirt Given By'),
    qrInsertedBy: opt('QR Inserted By'),
    fobAttachedBy: opt('Fob Attached By'),
    pickedUpBy: opt('Picked Up By'),
    // Master Registrants headers. Blank is null. "??" is passed through so the
    // phone can show it as Unknown rather than a blank.
    college: opt('College'),
    room: opt('Room Number'),
    block: opt('Block'),
    // Temple day, printed on the back of the lanyard-holder card.
    templeOrdinance: opt('Temple Ordinance'),
    templeSession: clockText_(g('Temple Session Time')),
    templeBus: clockText_(g('Temple Bus')),
    shirtColour: opt('T-Shirt Colour'),
    shirtSize: opt('T-Shirt Size'),
    shirtPaid: opt('Shirt Paid')
  };
}

// "Around 7 PM" stays as typed; a real time in the cell reads "7:00 PM"; No or blank means not late.
function lateTime_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'h:mm a');
  var s = String(v == null ? '' : v).trim();
  return !s || /^(no|false)$/i.test(s) ? undefined : s;
}
function quickPrintOf_(v) {
  var t = String(v == null ? '' : v).trim().toLowerCase();
  return t === 'yes' ? 'waiting' : (t === 'printed' ? 'printed' : null);
}

// Phone numbers as text. Sheets drops the leading 0 off numbers typed without one (412 345 678).
function phoneText_(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) return null;
  if (/^\d{9}$/.test(s) && /^[2-578]/.test(s)) s = '0' + s;
  return s;
}

function findRowByQrId_(reg, id) {
  var qrCol = col_(reg.map, 'QR ID') - 1;
  for (var i = 0; i < reg.rows.length; i++) {
    if (String(reg.rows[i][qrCol]).trim() === String(id).trim()) {
      return reg.firstDataRow + i; // absolute sheet row number
    }
  }
  return -1;
}

// Time-only cells come back as Dates built in the spreadsheet's own time zone, so read them back in it.
var SHEET_TZ_ = null;
function sheetTz_() {
  if (!SHEET_TZ_) {
    try { SHEET_TZ_ = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(); } catch (e) { SHEET_TZ_ = null; }
    SHEET_TZ_ = SHEET_TZ_ || scriptTz_();
  }
  return SHEET_TZ_;
}

function scriptTz_() {
  return Session.getScriptTimeZone() || 'Australia/Brisbane';
}

function nowStamp_() {
  return Utilities.formatDate(new Date(), scriptTz_(), 'd MMM, h:mm a');
}

// Store stamps as plain text. A value like "2 Nov, 2:25 PM" is otherwise coerced
// into a date serial, and getValues() then hands the app a Date (JSON UTC).
function writeStamp_(sh, row, col, text) {
  var range = sh.getRange(row, col);
  if (!text) { range.setValue(''); return; }
  range.setNumberFormat('@');
  range.setValue(String(text));
}

// Brisbane-local text for the app. Time-only cells (pickup times) stay "h:mm a"
// so the phone can still sort them. Full stamps use "d MMM, h:mm a".
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); }

// A time-of-day cell as "8:00 am". Sheets hands time-only cells over as Dates (or a day fraction);
// typed text such as "10:00 am" passes through as written.
function clockText_(v) {
  if (v == null || v === '') return null;
  if (isDate_(v)) return Utilities.formatDate(v, sheetTz_(), 'h:mm a').toLowerCase();
  if (typeof v === 'number' && isFinite(v)) {
    var mins = Math.round((v % 1) * 1440), h = Math.floor(mins / 60) % 24, m = mins % 60;
    return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' am' : ' pm');
  }
  return String(v).trim() || null;
}

function asAppTime_(v) {
  if (v == null || v === '') return null;
  if (isDate_(v)) return formatSheetDate_(v, scriptTz_());
  if (typeof v === 'number' && isFinite(v)) {
    // Raw Sheets serial is a wall time, not a UTC instant.
    var utc = new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86400000));
    return formatSheetDate_(utc, 'UTC');
  }
  return v;
}

function formatSheetDate_(date, tz) {
  var year = Number(Utilities.formatDate(date, tz, 'yyyy'));
  if (year < 1970) return Utilities.formatDate(date, tz, 'h:mm a');
  return Utilities.formatDate(date, tz, 'd MMM, h:mm a');
}

// The check-in list. Set Checked In here once everything that applies to this person is Yes, so
// two phones can split the ticks and the person still ends up checked in.
// Pack: everyone. Fob: on-site people only (they have a room). Shirt: only people who ordered one.
function checkinHeaders_(row, map) {
  if (isHelperRow_(row, map)) return ['Fob Received'];   // Helpers.gs: no pack or shirt
  var out = ['Pack Given'];
  if (isOnsiteRow_(row, map)) out.push('Fob Received');
  if (hasShirtOrder_(row, map)) out.push('Shirt Given');
  return out;
}
var SHIRT_ORDER_HEADERS = ['Shirts Ordered', 'T-Shirt Colour', 'T-Shirt Size'];
function hasShirtOrder_(row, map) {
  return SHIRT_ORDER_HEADERS.some(function (h) {
    var v = map[h] ? String(row[map[h] - 1] == null ? '' : row[map[h] - 1]).trim() : '';
    return !!v && !/^(0|no|none|n\/?a|-+)$/i.test(v);
  });
}

function rowIsYes_(row, map, header) {
  if (!row || !map[header]) return false;
  return String(row[map[header] - 1] == null ? '' : row[map[header] - 1]).trim().toLowerCase() === 'yes';
}

// Remember a cell change and write the whole span once (flushDirty_) so a tick
// is one read plus one write while the lock is held, not a round-trip per cell.
function markDirty_(row, col, value, stamp) {
  if (!row._dirty) row._dirty = [];
  row._dirty.push({ col: col, value: value, stamp: !!stamp });
  row[col - 1] = value;
}

function putCell_(sh, map, rowNum, row, header, value) {
  markDirty_(row, col_(map, header), value, false);
}

function putStamp_(sh, map, rowNum, row, header, text) {
  markDirty_(row, col_(map, header), text || '', true);
}

function putBy_(sh, map, rowNum, row, header, body, on) {
  if (!map[header]) return;
  var v = on ? String((body && body.by) || '').slice(0, 60) : '';
  markDirty_(row, map[header], v, false);
}

function flushDirty_(sh, rowNum, row, map) {
  var dirty = row._dirty || [];
  delete row._dirty;
  if (!dirty.length) return;
  dirty.sort(function (a, b) { return a.col - b.col; });
  // Stamp columns only. Formatting the whole span would turn neighbouring
  // date cells into text when the row is written back.
  for (var i = 0; i < dirty.length; i++) {
    if (dirty[i].stamp) sh.getRange(rowNum, dirty[i].col).setNumberFormat('@');
  }
  // Usually one write for the whole span. The columns in between are written back as they were, so
  // only span across the app's own columns: others can hold formulas (temple session / bus) or real
  // dates, and writing those back would turn them into plain text. Those split it into two writes.
  var ownCols = {};
  EXTRA_COLUMNS.concat(['Activity Bookings']).forEach(function (h) { if (map && map[h]) ownCols[map[h]] = true; });
  function joins(a, b) { for (var c = a + 1; c < b; c++) if (!ownCols[c]) return false; return true; }
  var from = dirty[0].col, to = from;
  for (var j = 1; j <= dirty.length; j++) {
    var next = j < dirty.length ? dirty[j].col : 0;
    if (next && joins(to, next)) { to = next; continue; }
    sh.getRange(rowNum, from, 1, to - from + 1).setValues([row.slice(from - 1, to)]);
    from = to = next;
  }
}

// Uses the row already read for this write. No extra cell reads while the lock is held.
function syncCheckedInFromTasks_(sh, map, rowNum, row, body) {
  var allYes = checkinHeaders_(row, map).every(function (h) { return rowIsYes_(row, map, h); });
  if (!allYes || rowIsYes_(row, map, 'Checked In')) return false;
  putCell_(sh, map, rowNum, row, 'Checked In', 'Yes');
  putStamp_(sh, map, rowNum, row, 'Checked In At', nowStamp_());
  putBy_(sh, map, rowNum, row, 'Checked In By', body, true);
  return true;
}

// "Who did it" columns: the staff name the phone sends as body.by. Blank when cleared.
function writeBy_(sh, map, row, header, body, on) {
  if (!map[header]) return;
  sh.getRange(row, map[header]).setValue(on ? String((body && body.by) || '').slice(0, 60) : '');
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Optional access code: set Script Property ACCESS_CODE (Project Settings > Script Properties) and
// every request must carry the same code as "key", or it gets { ok:false, error:'locked' }.
// No ACCESS_CODE = open to anyone with the /exec link (the old behaviour).
function keyOk_(given) {
  var code = PropertiesService.getScriptProperties().getProperty('ACCESS_CODE');
  if (!code) return true;
  return String(given == null ? '' : given).trim() === String(code).trim();
}

// Admin check for risky actions (Reset printing): the phone's Device ID must be on the Staff tab,
// approved, with Role = Admin. If nobody is an approved Admin yet, everyone is allowed.
function isAdminDevice_(deviceId) {
  var access = staffAccessMap_();   // Staff.gs
  if (!hasApprovedAdmin_(access)) return true;
  var me = access[String(deviceId || '').trim()];
  return !!(me && me.status === 'Approved' && isAdminRole_(me.role));
}

function doGet(e) {
  routeSheet_('');   // Helpers.gs
  try {
    var action = (e.parameter.action || 'list');
    // Public registration lookup. The key here is the per-person HMAC, not ACCESS_CODE.
    // Checked before the staff lock so a missing access code can't read this as "locked".
    if (action === 'regInfo') return jsonOut_(regInfo_(e.parameter));
    if (action === 'walkinInfo') return jsonOut_(walkinInfo_(e.parameter));   // WalkinSelf.gs, public like regInfo
    if (!keyOk_(e.parameter.key)) return jsonOut_({ ok: false, error: 'locked' });
    // Approvals (Staff.gs): only staffStatus works before an Admin has approved this phone.
    if (action === 'staffStatus') return jsonOut_(staffStatus_(e.parameter));
    var blocked = accessError_(e.parameter.deviceId);
    if (blocked) return jsonOut_({ ok: false, error: blocked });
    routeSheet_(e.parameter.id);   // Helpers.gs
    if (action === 'list') {
      var reg = readRegistrants_();
      var shown = visibleRows_(reg);   // cancelled/refunded and no-ticket people stay out of the app
      // Optional paging (offset / limit) so the app can show a "340 of 1,000 loaded" count on first load.
      // Without them, everyone comes back in one go (used by the quiet background refresh).
      if (e.parameter.limit) {
        var offset = Math.max(0, parseInt(e.parameter.offset, 10) || 0);
        var limit = Math.max(1, Math.min(1000, parseInt(e.parameter.limit, 10) || 100));
        var pageRows = shown.slice(offset, offset + limit);
        var page = { ok: true, total: shown.length, offset: offset, registrants: pageRows.map(function (row) { return rowToRegistrant_(row, reg.map); }) };
        if (offset === 0) { page.walkinPrintedTo = getWalkinPrintedTo_(); page.rev = getRevNumber_(); var hp = helperPeople_(); page.helpers = hp.helpers; page.helperRoles = hp.helperRoles; }
        return jsonOut_(page);
      }
      var rev = getRevNumber_();   // read before the rows, so a change made meanwhile still shows as new
      var registrants = shown.map(function (row) { return rowToRegistrant_(row, reg.map); });
      var help = helperPeople_();   // Helpers.gs
      syncLostFromRegistrants_(registrants.concat(help.helpers));   // Live.gs
      return jsonOut_({ ok: true, rev: rev, registrants: registrants, helpers: help.helpers, helperRoles: help.helperRoles, walkinPrintedTo: getWalkinPrintedTo_() });
    }
    if (action === 'rev') return jsonOut_(revInfo_(e.parameter));   // Live.gs
    if (action === 'search') return jsonOut_(searchPeople_(e.parameter.q));
    if (action === 'person') {
      return jsonOut_(personDetails_(e.parameter.id));
    }
    if (action === 'photo') {
      return jsonOut_(photoDataUri_(e.parameter.id, e.parameter.size === 'full'));
    }
    if (action === 'problems') return jsonOut_(listProblems_());   // Problems.gs
    if (action === 'staff') return jsonOut_(listStaff_());         // Staff.gs
    if (action === 'heartbeat') return jsonOut_(staffHeartbeat_(e.parameter));   // Staff.gs
    if (action === 'regLink') return jsonOut_(regLink_(e.parameter));           // Register.gs
    if (action === 'regWatch') return jsonOut_(regWatch_(e.parameter));         // Register.gs
    if (action === 'log') return jsonOut_(logPage_(e.parameter));   // Log.gs
    if (action === 'printList') return jsonOut_(printList_());      // Lists.gs
    if (action === 'walkinLink') return jsonOut_(walkinLink_(e.parameter));     // WalkinSelf.gs
    if (action === 'walkinWaiting') return jsonOut_(walkinWaiting_());         // WalkinSelf.gs
    if (action === 'walkinPhoto') return jsonOut_(walkinPhoto_(e.parameter));  // WalkinSelf.gs
    if (action === 'walkinPending') return jsonOut_(walkinPending_(e.parameter));   // WalkinSelf.gs
    return jsonOut_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  routeSheet_('');   // Helpers.gs
  // Parse and reject bad requests before taking the script lock, so a wrong
  // code or an unapproved phone doesn't block the check-in desk.
  var body = {};
  try { body = JSON.parse(e.postData.contents); } catch (parseErr) {
    return jsonOut_({ ok: false, error: 'Bad JSON body: ' + parseErr });
  }
  try {
    // Public registration. Same HMAC as regInfo; no ACCESS_CODE and no staff approval.
    if (body.action === 'regInfo') return jsonOut_(regInfo_(body));
    if (body.action === 'regSubmit') return jsonOut_(regSubmit_(body));
    if (body.action === 'walkinSubmit') return jsonOut_(walkinSubmit_(body));   // WalkinSelf.gs
    if (!keyOk_(body.key)) return jsonOut_({ ok: false, error: 'locked' });
    // Approvals (Staff.gs): a phone that isn't approved can only sign up (registerStaff).
    if (body.action !== 'registerStaff') {
      var blockedP = accessError_(body.deviceId);
      if (blockedP) return jsonOut_({ ok: false, error: blockedP });
    }
    routeSheet_(body.id);   // Helpers.gs
    var res = handlePost_(body);
    if (res && res.ok && LOG_ONLY[body.action]) logOnly_(body, res);   // Log.gs
    return jsonOut_(res);
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

// tryLock returns false instead of throwing, so a busy Sheet still answers in JSON
// ("busy") and the phone keeps the change queued and retries it. 20s is the wait;
// the work inside the lock should be one row, not the whole Registrants tab.
function withSheetLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function commitWrite_(body, out) {
  if (out && out.ok && typeof REV_ACTIONS !== 'undefined' && REV_ACTIONS[body.action]) {
    // Outside the lock on purpose: holding it here made check-in several times slower with six phones.
    out._key = newLogKey_();              // Log.gs
    out._data = packUndo_(out._undo);     // Undo.gs
    bumpRev_(body, out);      // Live.gs
    logAction_(body, out);    // Log.gs
  }
  if (out) { delete out._undo; delete out._key; delete out._data; }
  return out;
}

// Sheet row for a QR ID, reading only that column. -1 if it isn't there.
function locateQrRow_(sh, map, id) {
  var col = col_(map, 'QR ID');
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return -1;
  var ids = sh.getRange(2, col, lastRow - 1, 1).getValues();
  var want = String(id == null ? '' : id).trim();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === want) return i + 2;
  }
  return -1;
}

// Duplicate-room flags on a write response. Check-in doesn't change rooms, so this
// stays outside the lock. Same rules as roomCounts_ / isHiddenRow_.
function loadRoomCounts_(sh, map) {
  var lastRow = sh.getLastRow();
  if (lastRow < 2 || !map['Room Number']) { ROOM_COUNTS_ = {}; return; }
  var n = lastRow - 1;
  function col(header) {
    if (!map[header]) return null;
    return sh.getRange(2, map[header], n, 1).getValues();
  }
  var rooms = col('Room Number');
  var colleges = col('College');
  var tickets = col('Ticket');
  var counts = {};
  for (var i = 0; i < rooms.length; i++) {
    if (tickets && HIDDEN_TICKET_RE.test(String(tickets[i][0] == null ? '' : tickets[i][0]))) continue;
    var room = String(rooms[i][0] || '').trim().toLowerCase();
    if (!room) continue;
    var college = colleges ? String(colleges[i][0] || '').trim().toLowerCase() : '';
    var k = college + '|' + room;
    counts[k] = (counts[k] || 0) + 1;
  }
  ROOM_COUNTS_ = counts;
}

function rowBlank_(row) {
  if (!row) return true;
  for (var i = 0; i < row.length; i++) {
    if (String(row[i] == null ? '' : row[i]).trim() !== '') return false;
  }
  return true;
}

// New Staff / Log / Problems rows go after the last row that has something in it.
// Cleared test rows leave blank gaps in the middle; writing into the first gap
// would sit above real rows and the next append could overwrite it.
function nextAppendRow_(sh, minWidth) {
  var width = Math.max(minWidth || 1, sh.getLastColumn(), 1);
  var last = sh.getLastRow();
  if (last < 2) return 2;
  var tail = sh.getRange(last, 1, 1, width).getValues()[0];
  if (!rowBlank_(tail)) return last + 1;
  var rows = sh.getRange(2, 1, last - 1, width).getValues();
  for (var i = rows.length - 1; i >= 0; i--) {
    if (!rowBlank_(rows[i])) return i + 3;
  }
  return 2;
}

function appendRecord_(sh, values) {
  var dest = nextAppendRow_(sh, values.length);
  sh.getRange(dest, 1, 1, values.length).setValues([values]);
  return dest;
}

function applyOneRow_(sh, map, rowNum, row, body) {
  var action = body.action;
  if (action === 'checkin') {
    var alreadyIn = rowIsYes_(row, map, 'Checked In');
    if (!alreadyIn) {
      putCell_(sh, map, rowNum, row, 'Checked In', 'Yes');
      putStamp_(sh, map, rowNum, row, 'Checked In At', nowStamp_());
      putBy_(sh, map, rowNum, row, 'Checked In By', body, true);
    }
    return { ok: true, already: alreadyIn };
  }

  // setLost carries an explicit true/false (same idea as markPickedUp) so a retry
  // can't flip the flag. toggleLost without a value is kept for older phones.
  if (action === 'setLost' || action === 'toggleLost') {
    var explicit = action === 'setLost' || body.value === true || body.value === false
      || String(body.value).toLowerCase() === 'true' || String(body.value).toLowerCase() === 'false';
    var newLost = explicit
      ? (body.value === true || String(body.value).toLowerCase() === 'true')
      : !rowIsYes_(row, map, 'Lost');
    putCell_(sh, map, rowNum, row, 'Lost', newLost ? 'Yes' : 'No');
    if (newLost) putStamp_(sh, map, rowNum, row, 'Lost At', nowStamp_());
    else putCell_(sh, map, rowNum, row, 'Lost At', '');
    putBy_(sh, map, rowNum, row, 'Lost By', body, newLost);
    return { ok: true };
  }

  if (action === 'markPickedUp') {
    var pickedOn = body.value === true || String(body.value).toLowerCase() === 'true';
    putCell_(sh, map, rowNum, row, 'Picked Up', pickedOn ? 'Yes' : 'No');
    if (pickedOn) putStamp_(sh, map, rowNum, row, 'Picked Up At', nowStamp_());
    else putCell_(sh, map, rowNum, row, 'Picked Up At', '');
    putBy_(sh, map, rowNum, row, 'Picked Up By', body, pickedOn);
    return { ok: true };
  }

  if (action === 'uncheckin') {
    putCell_(sh, map, rowNum, row, 'Checked In', 'No');
    putCell_(sh, map, rowNum, row, 'Checked In At', '');
    putBy_(sh, map, rowNum, row, 'Checked In By', body, false);
    return { ok: true };
  }

  // Check-in list ticks and lanyard preparation ticks (TASK_COLUMNS). Only the check-in ones check anyone in.
  if (action === 'markTask') {
    var cols = TASK_COLUMNS[body.task];
    if (!cols) return { ok: false, error: 'Unknown task: ' + body.task };
    var on = body.value === true || String(body.value).toLowerCase() === 'true';
    putCell_(sh, map, rowNum, row, cols[0], on ? 'Yes' : 'No');
    if (on) putStamp_(sh, map, rowNum, row, cols[1], nowStamp_());
    else putCell_(sh, map, rowNum, row, cols[1], '');
    putBy_(sh, map, rowNum, row, cols[2], body, on);
    // A QR card that's in the lanyard must have been printed.
    if (body.task === 'qr' && on && !rowIsYes_(row, map, 'QR Printed')) {
      putCell_(sh, map, rowNum, row, 'QR Printed', 'Yes');
      putStamp_(sh, map, rowNum, row, 'QR Printed At', nowStamp_());
    }
    // Likewise a fob that's been labelled must have had its label printed.
    if (body.task === 'foblabel' && on && map['Fob Label Printed'] && !rowIsYes_(row, map, 'Fob Label Printed')) {
      putCell_(sh, map, rowNum, row, 'Fob Label Printed', 'Yes');
      putStamp_(sh, map, rowNum, row, 'Fob Label Printed At', nowStamp_());
      putBy_(sh, map, rowNum, row, 'Fob Label Printed By', body, true);
    }
    var justIn = (body.task === 'pack' || body.task === 'shirt' || body.task === 'fobgiven') ? syncCheckedInFromTasks_(sh, map, rowNum, row, body) : false;
    return { ok: true, justCheckedIn: !!justIn };
  }

  // Person screen "Trash card": the printed card is binned, so it goes back to not printed
  // and the two lanyard prep ticks (QR in lanyard, fob attached) are cleared.
  if (action === 'trashCard') {
    putCell_(sh, map, rowNum, row, 'QR Printed', 'No');
    putCell_(sh, map, rowNum, row, 'QR Printed At', '');
    [['QR Inserted', 'QR Inserted At', 'QR Inserted By'], ['Fob Attached', 'Fob Attached At', 'Fob Attached By']].forEach(function (cols) {
      if (!map[cols[0]]) return;
      putCell_(sh, map, rowNum, row, cols[0], 'No');
      if (map[cols[1]]) putCell_(sh, map, rowNum, row, cols[1], '');
      putBy_(sh, map, rowNum, row, cols[2], body, false);
    });
    return { ok: true };
  }

  // Quick print list: value true = waiting to print, false = off the list.
  if (action === 'setQuickPrint') {
    var qpOn = isTrue_(body.value);
    putCell_(sh, map, rowNum, row, 'Quick Print', qpOn ? 'Yes' : '');
    if (qpOn) putStamp_(sh, map, rowNum, row, 'Quick Print At', nowStamp_());
    else putCell_(sh, map, rowNum, row, 'Quick Print At', '');
    return { ok: true };
  }

  // Person screen "Retake photo". The file was saved to Drive before the lock (setPhoto_).
  if (action === 'setPhoto') {
    if (!body.photoUrl) return { ok: false, error: 'No photo' };
    putCell_(sh, map, rowNum, row, 'Photo URL', body.photoUrl);
    return { ok: true };
  }

  // Person screen "Mark reprint done". Printing clears the same flag in markPrinted.
  if (action === 'clearReprint') {
    if (map['Needs Reprint']) putCell_(sh, map, rowNum, row, 'Needs Reprint', 'No');
    return { ok: true };
  }
  return { ok: false, error: 'Unknown action: ' + action };
}

// Yes/No column, time column, name column. "fob" is the old "Fob attached" tick, kept for phones
// still running an older copy of the app.
var TASK_COLUMNS = {
  pack: ['Pack Given', 'Pack Given At', 'Pack Given By'],
  fobgiven: ['Fob Received', 'Fob Received At', 'Fob Received By'],
  shirt: ['Shirt Given', 'Shirt Given At', 'Shirt Given By'],
  printed: ['QR Printed', 'QR Printed At', ''],
  qr: ['QR Inserted', 'QR Inserted At', 'QR Inserted By'],
  fobprinted: ['Fob Label Printed', 'Fob Label Printed At', 'Fob Label Printed By'],
  foblabel: ['Fob Labelled', 'Fob Labelled At', 'Fob Labelled By'],
  fob: ['Fob Attached', 'Fob Attached At', 'Fob Attached By']
};

// One person: find them from the QR ID column, then lock only around that row.
function postOneRow_(body) {
  if (body.action === 'markTask') {
    if (!TASK_COLUMNS.hasOwnProperty(body.task)) return { ok: false, error: 'Unknown task: ' + body.task };
  }
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS);
  var map = headerMap_(sh);
  var rowNum = locateQrRow_(sh, map, body.id);
  if (rowNum === -1) return { ok: false, error: 'Unknown ID: ' + body.id };
  loadRoomCounts_(sh, map);
  var wantId = String(body.id == null ? '' : body.id).trim();
  var out = withSheetLock_(function () {
    var qrCol = col_(map, 'QR ID');
    var width = Math.max(1, sh.getLastColumn());
    var row = sh.getRange(rowNum, 1, 1, width).getValues()[0];
    // The row number was found before the lock. If it moved (a row inserted above),
    // the QR on this row won't match and we look it up once more.
    if (String(row[qrCol - 1]).trim() !== wantId) {
      rowNum = locateQrRow_(sh, map, body.id);
      if (rowNum === -1) return { ok: false, error: 'Unknown ID: ' + body.id };
      row = sh.getRange(rowNum, 1, 1, width).getValues()[0];
    }
    var before = row.slice();
    var applied = applyOneRow_(sh, map, rowNum, row, body);
    if (!applied.ok) return applied;
    var undo = undoRowChange_(wantId, map, before, row);   // Undo.gs
    flushDirty_(sh, rowNum, row, map);
    var result = { ok: true, registrant: rowToRegistrant_(row, map), _undo: undo };
    if (applied.already !== undefined) result.already = applied.already;
    if (applied.justCheckedIn !== undefined) result.justCheckedIn = applied.justCheckedIn;
    return result;
  });
  // Rev and the log row happen after the lock, so the next phone can write its
  // row while this one records the audit. The cells are already saved.
  return commitWrite_(body, out);
}

// Printing and the two resets touch many rows. Read only the columns they change,
// and keep that read inside the lock so two phones can't overwrite each other.
function postBulk_(body) {
  // Helpers.gs: helpers' cards are on their own tab, so a mixed batch is two writes.
  var ids = body.action === 'markPrinted' ? (body.ids || (body.id ? [body.id] : [])) : [];
  var theirs = ids.filter(isHelperId_), others = ids.filter(function (id) { return !isHelperId_(id); });
  var write = function (list) {
    var part = {};
    Object.keys(body).forEach(function (k) { part[k] = body[k]; });
    if (list) { part.ids = list; routeSheet_(list[0]); }
    return writeBulk_(part);
  };
  if (!theirs.length) return commitWrite_(body, write(null));
  var out = write(theirs), undo = out._undo || [];
  if (out.ok && others.length) { out = write(others); undo = undo.concat(out._undo || []); }
  routeSheet_('');
  if (out.ok) { out.printed = ids; out._undo = undo; }
  return commitWrite_(body, out);
}
function writeBulk_(body) {
  var run = function () {
    ensureColumns_();
    var sh = getSheet_(SHEET_REGISTRANTS);
    var map = headerMap_(sh);
    var lastRow = sh.getLastRow();
    var action = body.action;

    if (action === 'markPrinted') {
      var ids = body.ids || (body.id ? [body.id] : []);
      if (lastRow < 2) return { ok: true, printed: ids };
      var stamp = nowStamp_();
      var wanted = {};
      ids.forEach(function (id) { wanted[String(id).trim()] = true; });
      var nM = lastRow - 1;
      var qrColM = col_(map, 'QR ID'), pCol = col_(map, 'QR Printed'), paCol = col_(map, 'QR Printed At');
      var qrVals = sh.getRange(2, qrColM, nM, 1).getValues();
      var pNow = sh.getRange(2, pCol, nM, 1).getValues();
      var paNow = sh.getRange(2, paCol, nM, 1).getValues();
      var pVals = [], paVals = [], changed = 0;
      for (var j = 0; j < nM; j++) {
        if (wanted[String(qrVals[j][0]).trim()]) {
          pVals.push(['Yes']); paVals.push([stamp]); changed++;
        } else {
          pVals.push([pNow[j][0]]); paVals.push([paNow[j][0]]);
        }
      }
      if (changed) {
        sh.getRange(2, pCol, pVals.length, 1).setValues(pVals);
        sh.getRange(2, paCol, paVals.length, 1).setNumberFormat('@').setValues(paVals);
      }
      // A lanyard printed from the reprint list (or the person-screen button) is done.
      // Only write the column when one of these cards was actually flagged, so a normal
      // print of people who don't need a reprint stays two writes.
      if (map['Needs Reprint'] && changed) {
        var nrCol = map['Needs Reprint'];
        var nrNow = sh.getRange(2, nrCol, nM, 1).getValues();
        var nrVals = [];
        var nrChanged = 0;
        for (var nr = 0; nr < nM; nr++) {
          if (wanted[String(qrVals[nr][0]).trim()] && isYes_(nrNow[nr][0])) {
            nrVals.push(['No']); nrChanged++;
          } else nrVals.push([nrNow[nr][0]]);
        }
        if (nrChanged) sh.getRange(2, nrCol, nrVals.length, 1).setValues(nrVals);
      }
      // Anyone printed who was waiting on the quick print list moves to its "printed" part.
      if (map['Quick Print'] && changed) {
        var qkCol = map['Quick Print'];
        var qkNow = sh.getRange(2, qkCol, nM, 1).getValues();
        var qkChanged = false;
        var qkVals = qkNow.map(function (v, k) {
          if (wanted[String(qrVals[k][0]).trim()] && quickPrintOf_(v[0]) === 'waiting') { qkChanged = true; return ['Printed']; }
          return [v[0]];
        });
        if (qkChanged) sh.getRange(2, qkCol, nM, 1).setValues(qkVals);
      }
      return { ok: true, printed: ids };
    }

    // Print > Envelope stickers "Mark as printed": tick Fob label printed for a whole batch.
    if (action === 'markFobPrinted') {
      var fobIds = {}, fobCount = 0;
      (body.ids || []).forEach(function (id) { fobIds[String(id).trim()] = true; });
      if (lastRow < 2) return { ok: true, count: 0 };
      var nF = lastRow - 1, idsF = sh.getRange(2, col_(map, 'QR ID'), nF, 1).getValues();
      var cols3 = ['Fob Label Printed', 'Fob Label Printed At', 'Fob Label Printed By'].map(function (h) { return col_(map, h); });
      var vals3 = cols3.map(function (c) { return sh.getRange(2, c, nF, 1).getValues(); });
      var set3 = ['Yes', nowStamp_(), String(body.by || '').slice(0, 60)];
      for (var f = 0; f < nF; f++) {
        if (!fobIds[String(idsF[f][0]).trim()] || String(vals3[0][f][0]).trim().toLowerCase() === 'yes') continue;
        fobCount++;
        for (var q = 0; q < 3; q++) vals3[q][f] = [set3[q]];
      }
      if (fobCount) cols3.forEach(function (c, q) {
        var rng = sh.getRange(2, c, nF, 1);
        if (q === 1) rng.setNumberFormat('@');
        rng.setValues(vals3[q]);
      });
      return { ok: true, count: fobCount };
    }

    // Settings "Reset check-in data" (Admin only): everyone back to not checked in, no pack, fob or shirt
    // given and no airport pickup, with the times and staff names cleared. Lost flags and printing
    // are left alone. One write per column.
    if (action === 'resetCheckins') {
      if (!isAdminDevice_(body.deviceId)) return { ok: false, error: 'admin only' };
      var RESET_GROUPS = [
        ['Checked In', 'Checked In At', 'Checked In By'],
        ['Pack Given', 'Pack Given At', 'Pack Given By'],
        ['Fob Received', 'Fob Received At', 'Fob Received By'],
        ['Shirt Given', 'Shirt Given At', 'Shirt Given By'],
        ['Picked Up', 'Picked Up At', 'Picked Up By']
      ];
      var counts = { checkedIn: 0, pack: 0, fob: 0, shirt: 0, pickedUp: 0 };
      var countKeys = ['checkedIn', 'pack', 'fob', 'shirt', 'pickedUp'];
      if (lastRow < 2) return { ok: true, counts: counts };
      var n = lastRow - 1;
      RESET_GROUPS.forEach(function (g, gi) {
        if (!map[g[0]]) return;
        var flagVals = sh.getRange(2, map[g[0]], n, 1).getValues();
        flagVals.forEach(function (r) { if (String(r[0]).trim().toLowerCase() === 'yes') counts[countKeys[gi]]++; });
        var nos = [], blanks = [];
        for (var i = 0; i < n; i++) { nos.push(['No']); blanks.push(['']); }
        sh.getRange(2, map[g[0]], n, 1).setValues(nos);
        for (var k = 1; k < g.length; k++) {
          if (!map[g[k]]) continue;
          sh.getRange(2, map[g[k]], n, 1).setValues(blanks);
        }
      });
      return { ok: true, counts: counts };
    }

    // Print tab "Reset printing": everyone back to not printed, except walk-ins (their blank card is their lanyard).
    if (action === 'resetPrinted') {
      if (!isAdminDevice_(body.deviceId)) return { ok: false, error: 'admin only' };
      if (lastRow < 2) return { ok: true, reset: 0 };
      var nP = lastRow - 1;
      var qpCol = col_(map, 'QR Printed'), qaCol = col_(map, 'QR Printed At');
      var printedNow = sh.getRange(2, qpCol, nP, 1).getValues();
      var printedAtNow = sh.getRange(2, qaCol, nP, 1).getValues();
      var walkins = map['Walk-in'] ? sh.getRange(2, map['Walk-in'], nP, 1).getValues() : null;
      var resetCount = 0;
      var printedVals = [], printedAtVals = [];
      for (var p = 0; p < nP; p++) {
        var isWalkin = walkins && String(walkins[p][0]).trim().toLowerCase() === 'yes';
        if (isWalkin) { printedVals.push([printedNow[p][0]]); printedAtVals.push([printedAtNow[p][0]]); continue; }
        if (String(printedNow[p][0]).trim().toLowerCase() === 'yes') resetCount++;
        printedVals.push(['No']); printedAtVals.push(['']);
      }
      sh.getRange(2, qpCol, nP, 1).setValues(printedVals);
      sh.getRange(2, qaCol, nP, 1).setValues(printedAtVals);
      return { ok: true, reset: resetCount };
    }

    return { ok: false, error: 'Unknown action: ' + action };
  };
  return withSheetLock_(function () { return undoWatchBulk_(body.action, run); });   // Undo.gs
}

function handlePost_(body) {
  var action = body.action;
  // These don't touch the Registrants tab. Still one writer at a time.
  if (action === 'walkinPrinted') return withSheetLock_(function () { return setWalkinPrintedTo_(body); });   // Walkin.gs
  if (action === 'reportProblem') return withSheetLock_(function () { return reportProblem_(body); });        // Problems.gs
  if (action === 'setProblemStatus') return withSheetLock_(function () { return setProblemStatus_(body); });  // Problems.gs
  if (action === 'registerStaff') return withSheetLock_(function () { return registerStaff_(body); });        // Staff.gs
  if (action === 'setStaffAccess') return withSheetLock_(function () { return setStaffAccess_(body); });      // Staff.gs (Super Admin only)
  if (action === 'setPhoto') return setPhoto_(body);             // Signup.gs
  if (action === 'staffRegister') return staffRegister_(body);   // Register.gs
  if (action === 'addPerson') {
    var addedP = withSheetLock_(function () { return addPerson_(body); });   // Signup.gs
    return commitWrite_(body, addedP);
  }
  if (action === 'undo') return commitWrite_(body, withSheetLock_(function () { return undoAction_(body); }));   // Undo.gs
  if (action === 'walkinClear') return withSheetLock_(function () { return walkinClear_(body); });   // WalkinSelf.gs
  if (action === 'registerWalkin') {
    var walked = withSheetLock_(function () {
      ensureColumns_();
      return registerWalkin_(body);   // Walkin.gs
    });
    return commitWrite_(body, walked);
  }
  if (action === 'resetWalkins') {
    var wiped = withSheetLock_(function () {
      return resetWalkins_(body);   // Walkin.gs — does not touch the printed-card counter
    });
    return commitWrite_(body, wiped);
  }
  if (action === 'checkin' || action === 'uncheckin' || action === 'setLost' || action === 'toggleLost' || action === 'markPickedUp' || action === 'markTask' || action === 'clearReprint' || action === 'trashCard' || action === 'setQuickPrint') {
    return postOneRow_(body);
  }
  if (action === 'markPrinted' || action === 'markFobPrinted' || action === 'resetPrinted' || action === 'resetCheckins') return postBulk_(body);
  return { ok: false, error: 'Unknown action: ' + action };
}

// ===================== Photo / pickup / full-details additions =====================
// Added columns are created automatically on the Registrants tab the first time the script runs.
// Columns the app writes to. Any that are missing get added to the right of the Registrants tab.
var EXTRA_COLUMNS = ['Team', 'QR Printed', 'QR Printed At', 'Checked In', 'Checked In At', 'Lost', 'Lost At',
  'Photo URL', 'Picked Up', 'Picked Up At', 'Pack Given', 'Pack Given At', 'Shirt Given', 'Shirt Given At',
  'Checked In By', 'Lost By', 'Pack Given By', 'Shirt Given By', 'Picked Up By', 'Needs Reprint',
  'QR Inserted', 'QR Inserted At', 'QR Inserted By', 'Fob Attached', 'Fob Attached At', 'Fob Attached By',
  'Fob Labelled', 'Fob Labelled At', 'Fob Labelled By', 'Fob Received', 'Fob Received At', 'Fob Received By',
  'Quick Print', 'Quick Print At', 'Fob Label Printed', 'Fob Label Printed At', 'Fob Label Printed By'];
// Columns that are never sent to phones (government-style ID images etc.). Edit to suit.
var HIDE_COLUMNS = [/id photo/i, /passport/i, /licen[cs]e/i, /^please attach a clear/i];

// Checked at most every 10 minutes (CacheService), so a normal "list" request never writes.
function ensureColumns_() {
  var cache = CacheService.getScriptCache();
  var key = 'colsOk' + (SHEET_REGISTRANTS === SHEET_HELPERS ? 'Helpers' : '') + EXTRA_COLUMNS.length;
  if (cache.get(key)) return;
  var sh = getSheet_(SHEET_REGISTRANTS);
  addMissingColumns_(sh, EXTRA_COLUMNS);
  cache.put(key, '1', 600);
}

// Adds any of these headers that aren't there yet, to the right. The Registrants tab can be exactly
// as wide as its data, and writing past the edge of a sheet fails, so make room first.
function addMissingColumns_(sh, names) {
  var lastCol = sh.getLastColumn();
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  var missing = names.filter(function (c) { return headers.indexOf(c) === -1; });
  if (!missing.length) return;
  var short = lastCol + missing.length - sh.getMaxColumns();
  if (short > 0) sh.insertColumnsAfter(sh.getMaxColumns(), short);
  sh.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
}

function driveIdFrom_(url) {
  var m = String(url).match(/\/d\/([a-zA-Z0-9_-]{20,})/) || String(url).match(/[?&]id=([a-zA-Z0-9_-]{20,})/);
  return m ? m[1] : '';
}

// The photo link for a row: the "Photo URL" column if filled in, otherwise the form's own
// "Please attach a clear and suitable photo..." column (Drive links from the registration form).
function photoRaw_(row, map) {
  var cols = [map['Photo URL']];
  Object.keys(map).forEach(function (h) { if (/^please attach a clear/i.test(h)) cols.push(map[h]); });
  for (var i = 0; i < cols.length; i++) {
    if (!cols[i]) continue;
    var raw = String(row[cols[i] - 1] || '').trim();
    if (raw) return raw;
  }
  return '';
}

// URL the app can drop into an <img>. Plain links pass through; Drive links become thumbnails.
function photoFor_(row, map) {
  var raw = photoRaw_(row, map);
  if (!raw) return null;
  var id = driveIdFrom_(raw);
  return id ? 'https://drive.google.com/thumbnail?id=' + id + '&sz=w200' : raw;
}

// Fallback the app uses if a photo URL fails to load (e.g. a private Drive file): send it as base64.
// full = true is for the full-screen photo viewer: sends the original image (up to ~6 MB)
// instead of Drive's small thumbnail, so staff can actually recognise the person.
function photoDataUri_(regId, full) {
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS);
  var map = headerMap_(sh);
  var i = locateQrRow_(sh, map, regId);
  if (i === -1) return { ok: false, error: 'Unknown ID: ' + regId };
  var raw = photoRaw_(sh.getRange(i, 1, 1, sh.getLastColumn()).getValues()[0], map);
  return drivePhotoUri_(raw, full);
}

function drivePhotoUri_(raw, full) {
  if (!raw) return { ok: false, error: 'No photo' };
  try {
    var id = driveIdFrom_(raw);
    if (!id) return { ok: false, error: 'Not a Drive photo' };
    var file = DriveApp.getFileById(id);
    var blob = null;
    // HEIC (iPhone) photos can't be shown by most browsers, so those always go as Drive's JPEG thumbnail.
    if (full && /^image\/(jpe?g|png|gif|webp)$/i.test(file.getMimeType()) && file.getSize() <= 6000000) blob = file.getBlob();
    if (!blob) blob = file.getThumbnail() || file.getBlob();
    var bytes = blob.getBytes();
    if (bytes.length > 6000000) return { ok: false, error: 'Photo too large' };
    return { ok: true, dataUri: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(bytes) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

// Desk search for someone without their lanyard: phone number (any format, +61 or 0, spaces),
// email (any part), or name. Done here so phone numbers and emails aren't sent to every phone.
function digitsOnly_(v) {
  var d = String(v == null ? '' : v).replace(/\D/g, '');
  if (d.indexOf('61') === 0 && d.length >= 11) d = '0' + d.slice(2);   // +61 4xx -> 04xx
  if (d.length === 9 && d.charAt(0) === '4') d = '0' + d;               // 4xx xxx xxx -> 04xx
  return d;
}
function searchPeople_(q) {
  q = String(q == null ? '' : q).trim();
  if (q.length < 3) return { ok: true, results: [] };
  var reg = readRegistrants_();
  var map = reg.map;
  var qDigits = digitsOnly_(q);
  var qLower = q.toLowerCase();
  var byPhone = qDigits.length >= 6 && qDigits.length >= q.replace(/[\s+()-]/g, '').length - 1;
  var out = [];
  for (var i = 0; i < reg.rows.length && out.length < 20; i++) {
    var row = reg.rows[i];
    if (isHiddenRow_(row, map)) continue;
    var hit = '';
    if (byPhone) {
      ['Phone', 'Emergency Contact Mobile'].forEach(function (h) {
        if (hit || !map[h]) return;
        var d = digitsOnly_(row[map[h] - 1]);
        if (d && d.indexOf(qDigits) !== -1) hit = h === 'Phone' ? 'phone' : 'emergency contact phone';
      });
    } else {
      if (map['Email'] && String(row[map['Email'] - 1]).toLowerCase().indexOf(qLower) !== -1) hit = 'email';
      if (!hit) {
        var nm = [map['First Name'], map['Preferred Name'], map['Last Name']].map(function (c) { return c ? String(row[c - 1]) : ''; }).join(' ').toLowerCase();
        if (nm.indexOf(qLower) !== -1) hit = 'name';
      }
    }
    if (hit) {
      var r = rowToRegistrant_(row, map);
      r.matchedOn = hit;
      out.push(r);
    }
  }
  return { ok: true, results: out };
}

// One person's whole Sheet row, as [header, value] pairs in column order (for the Details tab).
function personDetails_(regId) {
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS);
  var i = locateQrRow_(sh, headerMap_(sh), regId);
  if (i === -1) return { ok: false, error: 'Unknown ID: ' + regId };
  var lastCol = sh.getLastColumn();
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  var rawVals = sh.getRange(i, 1, 1, lastCol).getValues()[0];
  var dispVals = sh.getRange(i, 1, 1, lastCol).getDisplayValues()[0];
  var out = [];
  for (var c = 0; c < lastCol; c++) {
    var h = String(headers[c]).trim();
    if (!h) continue;
    if (HIDE_COLUMNS.some(function (re) { return re.test(h); })) continue;
    var shown = dispVals[c];
    if (/ at$/i.test(h) || h === 'Pickup Time' || h === 'Registered At') {
      var friendly = asAppTime_(rawVals[c]);
      if (friendly) shown = String(friendly);
    }
    out.push([h, shown]);
  }
  return { ok: true, details: out };
}

// Run this once from the editor to fill the Photo URL column with stock portraits (test data only).
function seedStockPhotos() {
  ensureColumns_();
  var reg = readRegistrants_();
  var c = reg.map['Photo URL'];
  var g = reg.map['Gender'];
  if (!reg.rows.length) return;
  var out = reg.rows.map(function (row, i) {
    if (String(row[c - 1] || '').trim()) return [row[c - 1]];
    var gender = g ? String(row[g - 1]).toLowerCase() : '';
    var folder = gender.indexOf('f') === 0 ? 'women' : (gender.indexOf('m') === 0 ? 'men' : (i % 2 ? 'women' : 'men'));
    return ['https://randomuser.me/api/portraits/' + folder + '/' + (i % 90) + '.jpg'];
  });
  reg.sheet.getRange(2, c, out.length, 1).setValues(out);
}

// Run once from the editor to grant Drive access (needed for private Drive photos).
function testDriveAccess() {
  return DriveApp.getRootFolder().getName();
}
