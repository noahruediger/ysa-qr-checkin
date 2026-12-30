/**
 * Undo for the Dashboard's Live activity list.
 *
 * Every change made through the app saves what each cell was before and after (in Script Properties,
 * next to the activity feed). Undo puts the old values back, but only for people whose cells still hold
 * what that action wrote: anyone changed again since is left alone and counted as skipped. An undo is an
 * action too, so it shows in the list, goes in the Log tab, and can be undone itself.
 *
 * Works for: ticks, check-ins, lost, airport pickup, printing, quick print, trash card, retaken photos,
 * the two resets (Admin only) and activating a walk-in's card. Not for adding or registering people.
 *
 * Setup: add this file next to Code.gs (+ next to Files > Script, name it "Undo"). Then
 * Deploy > Manage deployments > Edit > New version.
 */

var UNDO_MAX_CHARS = 150000, UNDO_CHUNK = 8000;
// Columns each whole-list action can change.
var UNDO_BULK = {
  markPrinted: ['QR Printed', 'QR Printed At', 'Needs Reprint', 'Quick Print'],
  resetPrinted: ['QR Printed', 'QR Printed At'],
  markFobPrinted: ['Fob Label Printed', 'Fob Label Printed At', 'Fob Label Printed By'],
  resetCheckins: ['Checked In', 'Checked In At', 'Checked In By', 'Pack Given', 'Pack Given At', 'Pack Given By',
    'Fob Received', 'Fob Received At', 'Fob Received By', 'Shirt Given', 'Shirt Given At', 'Shirt Given By', 'Picked Up', 'Picked Up At', 'Picked Up By']
};

// Real dates survive the trip through JSON as "\u0001<ms>".
function undoEnc_(v) { return Object.prototype.toString.call(v) === '[object Date]' ? '\u0001' + v.getTime() : (v == null ? '' : v); }
function undoDec_(v) { return typeof v === 'string' && v.charAt(0) === '\u0001' ? new Date(Number(v.slice(1))) : v; }

// One person's change, from the cells applyOneRow_ marked. A change is { id, h: [headers], o: [old], n: [new] }.
function undoRowChange_(id, map, before, row) {
  var cols = {}, ch = { id: String(id).trim(), h: [], o: [], n: [] };
  (row._dirty || []).forEach(function (d) { cols[d.col] = 1; });
  Object.keys(map).forEach(function (h) {
    if (!cols[map[h]]) return;
    delete cols[map[h]];   // a column can be known by two names
    var o = undoEnc_(before[map[h] - 1]), n = undoEnc_(row[map[h] - 1]);
    if (o !== n) { ch.h.push(h); ch.o.push(o); ch.n.push(n); }
  });
  return ch.h.length ? [ch] : [];
}

function undoSnap_(sh, map, headers) {
  var n = sh.getLastRow() - 1, out = { ids: [], cols: {} };
  if (n < 1) return out;
  out.ids = sh.getRange(2, col_(map, 'QR ID'), n, 1).getValues().map(function (r) { return String(r[0]).trim(); });
  headers.forEach(function (h) { if (map[h]) out.cols[h] = sh.getRange(2, map[h], n, 1).getValues().map(function (r) { return undoEnc_(r[0]); }); });
  return out;
}

// Runs a whole-list write (inside the sheet lock) and notes what it changed.
function undoWatchBulk_(action, run) {
  var headers = UNDO_BULK[action];
  if (!headers) return run();
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS), map = headerMap_(sh), a = undoSnap_(sh, map, headers);
  var out = run();
  if (!out || !out.ok) return out;
  var b = undoSnap_(sh, map, headers), list = [];
  a.ids.forEach(function (id, i) {
    if (!id || b.ids[i] !== id) return;
    var ch = { id: id, h: [], o: [], n: [] };
    headers.forEach(function (h) { if (a.cols[h] && a.cols[h][i] !== b.cols[h][i]) { ch.h.push(h); ch.o.push(a.cols[h][i]); ch.n.push(b.cols[h][i]); } });
    if (ch.h.length) list.push(ch);
  });
  out._undo = list;
  return out;
}

// Saves the changes and returns the key kept on the activity event ('' = can't be undone).
// People with the same before and after share one entry, so printing 200 cards stays small.
function saveUndo_(changes) {
  if (!changes || !changes.length) return '';
  try {
    var heads = [], groups = {}, order = [];
    changes.forEach(function (c) {
      var hs = c.h.map(function (h) { var i = heads.indexOf(h); return i === -1 ? heads.push(h) - 1 : i; });
      var k = JSON.stringify([hs, c.o, c.n]);
      if (!groups[k]) { groups[k] = [hs, c.o, c.n, []]; order.push(k); }
      groups[k][3].push(c.id);
    });
    // Plain ASCII, so the size limit (which counts bytes) is the same as the length.
    var json = JSON.stringify({ h: heads, g: order.map(function (k) { return groups[k]; }) }).replace(/[\u007f-\uffff]/g, function (c) { return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4); });
    if (json.length > UNDO_MAX_CHARS) return '';
    var key = Utilities.getUuid().replace(/-/g, '').slice(0, 10), parts = {}, n = 0;
    for (var i = 0; i < json.length; i += UNDO_CHUNK) parts['undo_' + key + '_' + (n++)] = json.slice(i, i + UNDO_CHUNK);
    PropertiesService.getScriptProperties().setProperties(parts, false);
    return key + '.' + n;
  } catch (err) { return ''; }
}

function loadUndo_(u) {
  var bits = String(u).split('.'), props = PropertiesService.getScriptProperties(), json = '';
  for (var i = 0; i < Number(bits[1]); i++) json += props.getProperty('undo_' + bits[0] + '_' + i) || '';
  var d = JSON.parse(json), out = [];
  d.g.forEach(function (g) { g[3].forEach(function (id) { out.push({ id: id, h: g[0].map(function (i) { return d.h[i]; }), o: g[1], n: g[2] }); }); });
  return out;
}

// Called when events drop off the end of the feed. Now and then also clears anything left behind.
function dropUndo_(events, feed) {
  try {
    var props = PropertiesService.getScriptProperties();
    events.forEach(function (ev) {
      var bits = String(ev.u || '').split('.');
      for (var i = 0; bits[1] && i < Number(bits[1]); i++) props.deleteProperty('undo_' + bits[0] + '_' + i);
    });
    if (feed.seq % 50 !== 0) return;
    var live = {};
    feed.items.forEach(function (ev) { if (ev.u) live[String(ev.u).split('.')[0]] = 1; });
    Object.keys(props.getProperties()).forEach(function (k) { if (k.indexOf('undo_') === 0 && !live[k.split('_')[1]]) props.deleteProperty(k); });
  } catch (err) { /* tidying only */ }
}

// Which events have been undone (an undo that was itself undone doesn't count). Newest first.
function undoneEvents_(items) {
  var gone = {};
  items.slice().sort(function (a, b) { return b.s - a.s; }).forEach(function (ev) { if (ev.a === 'undo' && !gone[ev.s]) gone[ev.of] = true; });
  return gone;
}

// Printing from before undo existed: the people are found by their print time, which the whole batch shares.
function oldPrintChanges_(sh, map, ev) {
  var snap = undoSnap_(sh, map, ['QR Printed', 'QR Printed At', 'QR Inserted', 'Quick Print']), want = parseInt(ev.d, 10) || 0;
  for (var back = 0; back <= 1; back++) {
    var stamp = Utilities.formatDate(new Date(ev.t - back * 60000), scriptTz_(), 'd MMM, h:mm a'), list = [];
    snap.ids.forEach(function (id, i) {
      if (!id || snap.cols['QR Printed At'][i] !== stamp || !isYes_(snap.cols['QR Printed'][i])) return;
      var c = { id: id, h: ['QR Printed At'], o: [''], n: [stamp] };
      // A card that's already in a lanyard had been printed before this batch.
      if (!isYes_(snap.cols['QR Inserted'][i])) { c.h.push('QR Printed'); c.o.push('No'); c.n.push(snap.cols['QR Printed'][i]); }
      if (String(snap.cols['Quick Print'][i]) === 'Printed') { c.h.push('Quick Print'); c.o.push('Yes'); c.n.push('Printed'); }
      list.push(c);
    });
    if (list.length) return list.length <= want ? list : [];
  }
  return [];
}

// Turns an activated walk-in's card off again. If they signed up on their own phone they go back to Waiting.
function undoWalkin_(sh, map, id) {
  var rowNum = WALKIN_ID_RE.test(id) ? locateQrRow_(sh, map, id) : -1;
  if (rowNum === -1) return { ok: false, error: 'That card isn’t activated any more.' };
  var reg = rowToRegistrant_(sh.getRange(rowNum, 1, 1, sh.getLastColumn()).getValues()[0], map);
  var photo = map['Photo URL'] ? String(sh.getRange(rowNum, map['Photo URL']).getValue() || '') : '';
  var self = walkinSelfSheet_(false), selfRow = walkinSelfRow_(self, id);
  if (selfRow !== -1) self.getRange(selfRow, 7, 1, 5).setValues([['Waiting', '', '', self.getRange(selfRow, 10).getValue(), photo]]);
  else trashPhoto_(photo);
  sh.deleteRow(rowNum);
  return { ok: true, done: 1, skipped: 0, registrant: reg };
}

function undoAction_(body) {
  var want = parseInt(body.event, 10), items = readFeed_().items;
  var ev = items.filter(function (x) { return x.s === want; })[0];
  if (!ev) return { ok: false, error: 'That’s too old to undo now.' };
  if (undoneEvents_(items)[ev.s]) return { ok: false, error: 'That’s already been undone.' };
  if (/^reset/.test(ev.a) && !isAdminDevice_(body.deviceId)) return { ok: false, error: 'admin only' };
  ensureColumns_();
  var sh = getSheet_(SHEET_REGISTRANTS), map = headerMap_(sh), out, list;
  if (ev.a === 'registerWalkin') out = undoWalkin_(sh, map, ev.id);
  else {
    try { list = ev.u ? loadUndo_(ev.u) : ev.a === 'markPrinted' ? oldPrintChanges_(sh, map, ev) : []; } catch (err) { list = []; }
    if (!list.length) return { ok: false, error: 'There’s nothing saved to undo that one.' };
    out = putBack_(sh, map, list, body);
  }
  if (!out.ok) return out;
  out.of = ev.s;
  out.detail = 'Undid: ' + String(ev.d).replace(/^Undid: Undid: /, '') + (out.skipped ? ' (' + out.skipped + ' changed since, left alone)' : '');
  return out;
}

function putBack_(sh, map, list, body) {
  var ids = sh.getRange(2, col_(map, 'QR ID'), Math.max(1, sh.getLastRow() - 1), 1).getValues(), rowOf = {}, redo = [], reg = null, skipped = 0;
  ids.forEach(function (r, i) { var id = String(r[0]).trim(); if (id && !(id in rowOf)) rowOf[id] = i; });
  function flip(c) { return { id: c.id, h: c.h, o: c.n, n: c.o }; }
  if (list.length > 12) {   // whole columns at once
    var cols = {}, n = ids.length;
    list.forEach(function (c) { c.h.forEach(function (h) { if (map[h] && !cols[h]) cols[h] = sh.getRange(2, map[h], n, 1).getValues(); }); });
    list.forEach(function (c) {
      var i = rowOf[c.id];
      if (i === undefined || !c.h.every(function (h, k) { return cols[h] && undoEnc_(cols[h][i][0]) === c.n[k]; })) { skipped++; return; }
      c.h.forEach(function (h, k) { cols[h][i] = [undoDec_(c.o[k])]; });
      redo.push(flip(c));
    });
    if (redo.length) Object.keys(cols).forEach(function (h) {
      var rng = sh.getRange(2, map[h], n, 1);
      if (/ At$/.test(h)) rng.setNumberFormat('@');
      rng.setValues(cols[h]);
    });
  } else {
    list.forEach(function (c) {
      var i = rowOf[c.id];
      if (i === undefined) { skipped++; return; }
      var row = sh.getRange(i + 2, 1, 1, sh.getLastColumn()).getValues()[0], before = row.slice();
      if (!c.h.every(function (h, k) { return map[h] && undoEnc_(row[map[h] - 1]) === c.n[k]; })) { skipped++; return; }
      var tasks = checkinHeaders_(row, map), full = function () { return tasks.length && tasks.every(function (h) { return rowIsYes_(row, map, h); }); }, wasFull = full();
      c.h.forEach(function (h, k) { (/ At$/.test(h) ? putStamp_ : putCell_)(sh, map, i + 2, row, h, undoDec_(c.o[k])); });
      // Same as unticking by hand: a finished check-in list that no longer is one isn't checked in.
      if (wasFull && !full() && rowIsYes_(row, map, 'Checked In') && c.h.indexOf('Checked In') === -1) {
        putCell_(sh, map, i + 2, row, 'Checked In', 'No'); putCell_(sh, map, i + 2, row, 'Checked In At', ''); putBy_(sh, map, i + 2, row, 'Checked In By', body, false);
      }
      redo = redo.concat(undoRowChange_(c.id, map, before, row));
      flushDirty_(sh, i + 2, row, map);
      if (list.length === 1) reg = rowToRegistrant_(row, map);
    });
  }
  if (!redo.length) return { ok: false, error: 'It’s been changed again since, so it was left alone.' };
  var out = { ok: true, done: redo.length, skipped: skipped, _undo: redo };
  if (reg) out.registrant = reg;
  return out;
}
