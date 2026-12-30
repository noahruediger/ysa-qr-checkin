/**
 * Helpers: AV, medical, security and couples who stay on site and help run the convention. They live on their
 * own "Helpers" tab, not on Registrants, so attendee counts and room checks never include them.
 *
 * In the app they work like anyone else (search, own page, photo, quick print, lanyard, lost, undo). Their IDs
 * are YSA-H001 onward, and any request about one of those IDs is pointed at the Helpers tab by routeSheet_.
 * Their check-in list is only the fob. Tag is printed on the lanyard where the team goes; Key = "Master key"
 * adds MASTER KEY to the on-site label.
 *
 * Someone who is also an attendee keeps their normal QR ID in the QR ID column: then only their Tag and Key
 * are read from here, and everything else stays on Registrants.
 *
 * To add someone, type a new row and leave QR ID empty. The app gives them an ID the next time it loads.
 *
 * Setup: add this file next to Code.gs (+ next to Files > Script, name it "Helpers"). Then
 * Deploy > Manage deployments > Edit > New version.
 */
var SHEET_HELPERS = 'Helpers';
var HELPER_ID_RE = /^YSA-H\d+$/;

function isHelperId_(id) { return HELPER_ID_RE.test(String(id == null ? '' : id).trim()); }
function isHelperRow_(row, map) { return !!map['QR ID'] && isHelperId_(row[map['QR ID'] - 1]); }

// Every function that reads or writes one person uses SHEET_REGISTRANTS. This picks the tab for this request.
function routeSheet_(id) { SHEET_REGISTRANTS = isHelperId_(id) ? SHEET_HELPERS : 'Registrants'; }

// { helpers: [people], helperRoles: { 'YSA-0001': { role, masterKey, room } } } for the people list.
function helperPeople_() {
  var out = { helpers: [], helperRoles: {} };
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_HELPERS);
  if (!sh || sh.getLastRow() < 2) return out;
  var map = headerMap_(sh);
  if (!map['QR ID'] || !map['Tag']) return out;
  var rows = helperRows_(sh);
  if (rows.some(function (row) { return helperNeedsId_(row, map); })) rows = giveHelperIds_(sh, map) || rows;
  rows.forEach(function (row) {
    var id = String(row[map['QR ID'] - 1] || '').trim();
    if (isHelperId_(id)) out.helpers.push(rowToRegistrant_(row, map));
    else if (id) out.helperRoles[id] = { role: String(row[map['Tag'] - 1] || '').trim(), masterKey: hasMasterKey_(row, map),
      room: [map['Block'], map['Room Number']].map(function (c) { return c ? String(row[c - 1] || '').trim() : ''; }).join(' ').trim() };
  });
  return out;
}

function helperRows_(sh) { return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues(); }
function hasMasterKey_(row, map) { return !!map['Key'] && /master/i.test(String(row[map['Key'] - 1] || '')); }
function helperNeedsId_(row, map) { return !String(row[map['QR ID'] - 1] || '').trim() && !!String(row[(map['First Name'] || 1) - 1] || '').trim(); }

function giveHelperIds_(sh, map) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return null;   // busy: they get one on the next load
  try {
    var rows = helperRows_(sh), top = 0;
    rows.forEach(function (row) { var m = /^YSA-H(\d+)$/.exec(String(row[map['QR ID'] - 1]).trim()); if (m) top = Math.max(top, Number(m[1])); });
    rows.forEach(function (row, i) {
      if (!helperNeedsId_(row, map)) return;
      row[map['QR ID'] - 1] = 'YSA-H' + ('00' + (++top)).slice(-Math.max(3, String(top).length));
      sh.getRange(i + 2, map['QR ID']).setValue(row[map['QR ID'] - 1]);
    });
    return rows;
  } finally { lock.releaseLock(); }
}
