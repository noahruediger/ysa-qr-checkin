/**
 * Other > Helpers: AV, medical, security and couples who have a room and a fob but no lanyard. They live on
 * their own "Helpers" tab (one row = one fob), not on Registrants. The app only reads the tab and ticks
 * "Fob Given". Rows are matched by name and room, so the tab can be sorted or added to at any time.
 *
 * Setup: add this file next to Code.gs (+ next to Files > Script, name it "Helpers"). Then
 * Deploy > Manage deployments > Edit > New version.
 */
var SHEET_HELPERS = 'Helpers';

function readHelpers_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_HELPERS);
  if (!sh || sh.getLastRow() < 2) return { sh: sh, col: 0, rows: [] };
  var data = sh.getRange(1, 1, sh.getLastRow(), Math.max(1, sh.getLastColumn())).getValues(), at = {};
  data[0].forEach(function (h, i) { at[String(h).trim().toLowerCase()] = i; });
  var seen = {}, rows = [];
  data.slice(1).forEach(function (row, i) {
    function g(h) { var c = at[h]; return c === undefined || row[c] == null ? '' : String(row[c]).replace(/\s+/g, ' ').trim(); }
    var name = (g('first name') + ' ' + g('last name')).trim();
    if (!name) return;
    var key = [name, g('block'), g('room number')].join('|').toLowerCase();
    if (seen[key]) return;
    seen[key] = 1;
    rows.push({ row: i + 2, k: key, name: name, tag: g('tag'), college: g('college'), block: g('block'), level: g('level'), room: g('room number'), key: g('key'), given: isTrue_(g('fob given')) || isYes_(g('fob given')) });
  });
  return { sh: sh, col: (at['fob given'] === undefined ? -1 : at['fob given']) + 1, rows: rows };
}

function helpersReply_(rows) {
  return { ok: true, helpers: rows.map(function (h) { return { k: h.k, name: h.name, tag: h.tag, college: h.college, block: h.block, level: h.level, room: h.room, key: h.key, given: h.given }; }) };
}

function listHelpers_() { return helpersReply_(readHelpers_().rows); }

function helperFob_(body) {
  var all = readHelpers_(), want = String(body.helper || ''), on = isTrue_(body.value);
  if (!all.col) return { ok: false, error: 'The Helpers tab needs a Fob Given column.' };
  var h = all.rows.filter(function (x) { return x.k === want; })[0];
  if (!h) return { ok: false, error: 'They aren\u2019t on the Helpers tab any more, or their room was changed.' };
  if (h.given !== on) all.sh.getRange(h.row, all.col).setValue(on);
  h.given = on;
  var out = helpersReply_(all.rows);
  out.who = h.name + ' (' + [h.block, h.room].filter(function (x) { return x; }).join(' ') + ')';
  return out;
}
