/**
 * Live updates for the YSA QR Check-In app: a change counter ("rev") and the list of lost people.
 *
 * Every change made through the app (and any hand edit in the Sheet, via onEdit) bumps a number
 * kept in Script Properties. Phones ask for it every few seconds with doGet action=rev. That
 * request doesn't read the Sheet at all, so it's cheap. A phone only downloads the full people
 * list when the number has changed. The same answer carries everyone currently marked lost,
 * which is how the red "LOST" banner reaches every phone within seconds.
 *
 * Setup: add this file next to Code.gs (+ next to Files > Script, name it "Live"). Code.gs
 * already routes to it. Then Deploy > Manage deployments > Edit > New version.
 */

// App actions that change people. Anything else (problems, staff, walk-in card count) doesn't bump rev.
var REV_ACTIONS = {
  checkin: 1, uncheckin: 1, setLost: 1, toggleLost: 1, markPrinted: 1,
  markPickedUp: 1, markTask: 1, resetPrinted: 1, resetCheckins: 1, registerWalkin: 1, resetWalkins: 1,
  regSubmit: 1, clearReprint: 1, trashCard: 1, setQuickPrint: 1, markFobPrinted: 1, setPhoto: 1, addPerson: 1, staffRegister: 1, undo: 1
};

var LOST_PROP = 'lostPeople';   // JSON { "YSA-0001": { name, team, at, by } }
var REV_PROP = 'rev';

function getRevNumber_() {
  return parseInt(PropertiesService.getScriptProperties().getProperty(REV_PROP), 10) || 0;
}

// Called after a successful app write (after the sheet write lock is released) and from onEdit.
// A short script lock around the counter and lost map stops two phones writing the same rev
// or dropping a lost flag when they finish together.
function bumpRev_(body, out) {
  var lock = LockService.getScriptLock();
  var locked = false;
  try { locked = lock.tryLock(10000); } catch (lockErr) { locked = false; }
  var rev = 0;
  try {
    var props = PropertiesService.getScriptProperties();
    rev = (parseInt(props.getProperty(REV_PROP), 10) || 0) + 1;
    props.setProperty(REV_PROP, String(rev));
    if (body && out) addFeedEvent_(body, out);
    if (body && (body.action === 'setLost' || body.action === 'toggleLost' || body.action === 'undo') && out && out.registrant) {
      var lost = readLostMap_();
      var r = out.registrant;
      if (r.lost) lost[r.id] = { name: r.name, team: r.team || '', at: r.lostAt || '', by: r.lostBy || '' };
      else delete lost[r.id];
      writeLostMap_(lost);
    }
  } finally {
    if (locked) try { lock.releaseLock(); } catch (relErr) { /* write already saved */ }
  }
  return rev;
}

function readLostMap_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(LOST_PROP) || '{}') || {}; }
  catch (e) { return {}; }
}

function writeLostMap_(map) {
  PropertiesService.getScriptProperties().setProperty(LOST_PROP, JSON.stringify(map));
}

// Rebuilt from the real data every time a phone downloads the full list, so the quick lost
// list can't drift from the Sheet for long (e.g. after someone edits the Lost column by hand).
function syncLostFromRegistrants_(registrants) {
  var lost = {};
  registrants.forEach(function (r) {
    if (r.lost) lost[r.id] = { name: r.name, team: r.team || '', at: r.lostAt || '', by: r.lostBy || '' };
  });
  var before = PropertiesService.getScriptProperties().getProperty(LOST_PROP) || '{}';
  var after = JSON.stringify(lost);
  if (before !== after) writeLostMap_(lost);
}

// ---------- live activity feed (Dashboard "Live activity" card) ----------
// The last few changes, kept in Script Properties so the cheap "rev" poll can hand them out
// without reading the Sheet. Each event: s = sequence number, t = time (ms), a = action,
// id / n / tm = person, d = detail, by = staff name.
var FEED_PROP = 'activityFeed';
var FEED_MAX = 40;

function readFeed_() {
  try {
    var f = JSON.parse(PropertiesService.getScriptProperties().getProperty(FEED_PROP) || '{}') || {};
    if (!f.items) f.items = [];
    if (!f.seq) f.seq = 0;
    return f;
  } catch (e) { return { seq: 0, items: [] }; }
}

function feedDetail_(body, r, out) {
  var a = body.action, on = isTrue_(body.value);
  if (a === 'undo') return String(out.detail || 'Undone').slice(0, 160);   // Undo.gs
  if (a === 'checkin') return 'Checked in';
  if (a === 'uncheckin') return 'Check-in undone';
  if (a === 'setLost' || a === 'toggleLost') return r && r.lost ? 'Reported LOST' : 'Found';
  if (a === 'markPickedUp') return on ? 'Picked up from the airport' : 'Airport pickup undone';
  if (a === 'markTask') {
    if (body.task === 'printed') return on ? 'Lanyard: QR code printed' : 'Lanyard: printed untick';
    if (body.task === 'qr') return on ? 'Lanyard: QR code attached' : 'Lanyard: QR code untick';
    if (body.task === 'fobprinted') return on ? 'Lanyard: fob label printed' : 'Lanyard: fob label printed untick';
    if (body.task === 'foblabel') return on ? 'Lanyard: fob labelled' : 'Lanyard: fob label untick';
    if (body.task === 'fobgiven') return 'Fob' + (on ? ' given' : ' untick') + (on && out && out.justCheckedIn ? ' \u2014 now checked in' : '');
    if (body.task === 'fob') return on ? 'Lanyard: fob attached' : 'Lanyard: fob untick';
    var what = body.task === 'pack' ? 'Check-in pack' : body.task === 'shirt' ? 'Shirt' : String(body.task);
    return what + (on ? ' given' : ' untick') + (on && out && out.justCheckedIn ? ' \u2014 now checked in' : '');
  }
  if (a === 'markPrinted') { var n = (body.ids || (body.id ? [body.id] : [])).length; return n + ' lanyard' + (n === 1 ? '' : 's') + ' printed'; }
  if (a === 'resetPrinted') return 'Printing reset';
  if (a === 'resetCheckins') return 'Check-ins, packs, shirts and airport pickups reset';
  if (a === 'resetWalkins') {
    var nWalk = out && out.deleted ? out.deleted : 0;
    return nWalk + ' scanned walk-in card' + (nWalk === 1 ? '' : 's') + ' reset';
  }
  if (a === 'registerWalkin') return 'Walk-in signed up';
  if (a === 'regSubmit') return 'Registered on the day';
  if (a === 'clearReprint') return 'Lanyard reprint done';
  if (a === 'trashCard') return 'Lanyard card trashed';
  if (a === 'setQuickPrint') return on ? 'Added to the quick print list' : 'Taken off the quick print list';
  if (a === 'markFobPrinted') return ((out && out.count) || 0) + ' fob label' + (out && out.count === 1 ? '' : 's') + ' printed';
  if (a === 'setPhoto') return 'Photo retaken';
  if (a === 'addPerson') return 'Added at the desk';
  if (a === 'staffRegister') return 'Signed up at the desk';
  return String(a);
}

function addFeedEvent_(body, out) {
  try {
    if (out.already) return;   // e.g. scanned someone who was already checked in: nothing changed
    var r = out.registrant || null;
    var ev = {
      t: new Date().getTime(),
      a: String(body.action || ''),
      id: body.action === 'markPrinted' || body.action === 'resetPrinted' || body.action === 'resetCheckins' || body.action === 'resetWalkins' ? '' : String(body.id || (r && r.id) || ''),
      n: r ? String(r.name || '').trim().slice(0, 60) : '',
      tm: r ? String(r.team || '').slice(0, 20) : '',
      d: feedDetail_(body, r, out),
      by: String(body.by || '').slice(0, 40)
    };
    var feed = readFeed_();
    var last = feed.items.length ? feed.items[feed.items.length - 1] : null;
    // A phone retrying the same save shouldn't show up twice.
    // (If it changed something it isn't a retry: e.g. two people's cards printed one after the other.)
    if (!(out._undo && out._undo.length) && last && last.a === ev.a && last.id === ev.id && last.d === ev.d && ev.t - last.t < 120000) return;
    feed.seq += 1;
    ev.s = feed.seq;
    if (out.of) ev.of = out.of;   // the event this one undid
    if (out._key) ev.k = out._key;   // its line in the Log tab, where the undo data is
    if (out._data) ev.u = 1;
    feed.items.push(ev);
    var dropped = feed.items.length > FEED_MAX ? feed.items.splice(0, feed.items.length - FEED_MAX) : [];
    var json = JSON.stringify(feed);
    while (json.length > 8500 && feed.items.length > 5) { dropped.push(feed.items.shift()); json = JSON.stringify(feed); }
    PropertiesService.getScriptProperties().setProperty(FEED_PROP, json);
    if (dropped.length || feed.seq % 50 === 0) dropUndo_(dropped, feed);
  } catch (err) { /* the change itself already worked */ }
}

// doGet action=rev — cheap: no Sheet read.
// With feed=<last seen number>, also returns the activity events after it.
function revInfo_(params) {
  var lost = readLostMap_();
  var list = Object.keys(lost).map(function (id) {
    var p = lost[id];
    return { id: id, name: p.name, team: p.team, at: p.at, by: p.by };
  });
  var info = { ok: true, rev: getRevNumber_(), lost: list, serverTime: new Date().getTime() };
  if (params && params.feed != null && params.feed !== '') {
    var since = parseInt(params.feed, 10) || 0;
    var feed = readFeed_();
    info.feedSeq = feed.seq;
    info.feed = feed.items.filter(function (ev) { return ev.s > since; });
  }
  return info;
}

// Simple trigger: a hand edit on the Registrants tab also counts as a change, so phones pick it up.
function onEdit(e) {
  try {
    var sh = e && e.range ? e.range.getSheet() : null;
    if (!sh || sh.getName() !== SHEET_REGISTRANTS) return;
    bumpRev_(null, null);
  } catch (err) { /* simple triggers must never throw at the user */ }
}
