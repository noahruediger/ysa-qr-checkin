// node .overnight/test-undo.js — Undo on the Dashboard's Live activity list, against the local Apps Script mock.
'use strict';
const assert = require('assert'), gas = require('./gas-mock'), fixture = require('./fixture.json');
let n = 0; const t = (name, fn) => { try { fn(); n++; console.log('ok -', name); } catch (e) { process.exitCode = 1; console.log('FAIL -', name, '|', String(e.message).slice(0, 300), (e.stack.match(/test-undo.js:\d+:\d+/) || [''])[0]); } };
const fresh = () => { const g = gas.load(JSON.parse(JSON.stringify(fixture))); g.get({ action: 'list' }); return g; };
const feed = g => g.get({ action: 'rev', feed: '0' }).feed, last = g => { const f = feed(g); return f[f.length - 1]; };
const cells = g => JSON.stringify(g._ss.getSheetByName('Registrants')._data().map(r => r.map(c => c === 'No' ? '' : c)));   // "No" and blank mean the same
const row = (g, id) => g.get({ action: 'list' }).registrants.find(r => r.id === id);
const undo = (g, ev, o) => g.post(Object.assign({ action: 'undo', event: (ev || last(g)).s, by: 'Noah' }, o));
const ids = fixture.Registrants.slice(1, 26).map(r => r[fixture.Registrants[0].indexOf('QR ID')]);
t('every one-person action goes back exactly, and never leaks its workings', () => {
  for (const a of [{ action: 'checkin' }, { action: 'setLost', value: true }, { action: 'markPickedUp', value: true }, { action: 'setQuickPrint', value: true }, { action: 'trashCard' },
    ...['pack', 'fobgiven', 'shirt', 'printed', 'qr', 'fobprinted', 'foblabel'].map(task => ({ action: 'markTask', task, value: true }))]) {
    const g = fresh(); g.post({ action: a.task === 'printed' ? 'trashCard' : 'markPrinted', id: 'YSA-0003', ids: ['YSA-0003'] }); const was = cells(g);
    const r = g.post(Object.assign({ id: 'YSA-0003', by: 'Ella' }, a)); assert.ok(r.ok && !('_undo' in r)); assert.ok(cells(g) !== was, JSON.stringify(a));
    const u = undo(g); assert.ok(u.ok && !('_undo' in u), JSON.stringify([a, u])); assert.ok(cells(g) === was, JSON.stringify(a));
    assert.ok(last(g).d.startsWith('Undid: ')); assert.strictEqual(last(g).n, row(g, 'YSA-0003').name.trim());
  }
});
t('ticking off then undoing puts the time and name back', () => { const g = fresh(); g.post({ action: 'markTask', id: 'YSA-0002', task: 'pack', value: true, by: 'Ella' }); const was = cells(g);
  g.post({ action: 'markTask', id: 'YSA-0002', task: 'pack', value: false, by: 'Bo' }); undo(g); assert.ok(cells(g) === was, 'cells differ'); assert.strictEqual(row(g, 'YSA-0002').packGivenBy, 'Ella'); });
t('print a quick print batch, undo it, redo it', () => { const g = fresh(); ids.forEach(id => g.post({ action: 'setQuickPrint', id, value: true })); const was = cells(g);
  g.post({ action: 'markPrinted', ids, by: 'Noah' }); const ev = last(g), printed = cells(g); assert.strictEqual(row(g, ids[0]).quickPrint, 'printed');
  const u = undo(g, ev); assert.strictEqual(u.done, 25); assert.ok(cells(g) === was, 'cells differ'); assert.strictEqual(row(g, ids[0]).quickPrint, 'waiting');
  assert.ok(/already/.test(undo(g, ev).error)); undo(g); assert.ok(cells(g) === printed, 'cells differ'); assert.ok(undo(g, ev).ok, 'can be undone again after a redo'); assert.ok(cells(g) === was, 'cells differ'); });
t('anyone changed since is left alone', () => { const g = fresh(); g.post({ action: 'markPrinted', ids }); const ev = last(g); g.post({ action: 'trashCard', id: ids[3] }); g.post({ action: 'markTask', id: ids[3], task: 'printed', value: true, at: 'x' });
  g._ss.getSheetByName('Registrants')._data().find(r => r[0] === ids[4] || r.includes(ids[4]))[g.headerMap_(g.getSheet_('Registrants'))['QR Printed At'] - 1] = 'by hand';
  const u = undo(g, ev); assert.ok(u.skipped >= 1 && u.done + u.skipped === 25, JSON.stringify(u)); assert.ok(row(g, ids[4]).qrPrinted); assert.ok(/25 Oct/.test(row(g, ids[5]).qrPrintedAt), 'back to its earlier print'); assert.ok(/changed since/.test(last(g).d)); });
t('nothing to do: says so and changes nothing', () => { const g = fresh(); g.post({ action: 'setLost', id: 'YSA-0003', value: true, by: 'A' }); const ev = last(g); g.post({ action: 'setLost', id: 'YSA-0003', value: false }); const was = cells(g); assert.ok(/changed again/.test(undo(g, ev).error)); assert.ok(cells(g) === was, 'cells differ'); assert.ok(/too old/.test(undo(g, { s: 999 }).error)); });
t('undoing LOST clears the red banner', () => { const g = fresh(); g.post({ action: 'setLost', id: 'YSA-0003', value: true }); undo(g); assert.strictEqual(g.get({ action: 'rev' }).lost.length, 0); undo(g); assert.strictEqual(g.get({ action: 'rev' }).lost.length, 1); });
t('undoing the tick that checked them in, or an earlier one, also un-checks them in', () => { const g = fresh(); const id = 'YSA-0004'; for (const task of ['pack', 'fobgiven', 'shirt']) g.post({ action: 'markTask', id, task, value: true }); assert.ok(row(g, id).checkedIn);
  const ev = feed(g).find(e => /pack/.test(e.d)); assert.ok(undo(g, ev).ok); assert.ok(!row(g, id).checkedIn && !row(g, id).packGiven); });
t('both resets come back, admins only', () => { const g = fresh(); ids.forEach((id, i) => g.post({ action: 'markTask', id, task: 'pack', value: true, by: 'S' + i })); g.post({ action: 'markPrinted', ids }); const was = cells(g);
  g.post({ action: 'resetCheckins', deviceId: 'd' }); undo(g, null, { deviceId: 'd' }); assert.ok(cells(g) === was, 'cells differ'); g.post({ action: 'resetPrinted', deviceId: 'd' }); assert.ok(!row(g, ids[0]).qrPrinted);
  const keep = g.isAdminDevice_; g.isAdminDevice_ = () => false; assert.strictEqual(undo(g).error, 'admin only'); g.isAdminDevice_ = keep; undo(g); assert.ok(cells(g) === was, 'cells differ'); });
t('a print from before undo existed', () => { const g = fresh(); ids.forEach(id => g.post({ action: 'setQuickPrint', id, value: true })); g.post({ action: 'markTask', id: ids[1], task: 'qr', value: true }); g.post({ action: 'markPrinted', ids });
  const f = JSON.parse(g._props.activityFeed); f.items.forEach(e => delete e.u); g._props.activityFeed = JSON.stringify(f); const u = undo(g); assert.strictEqual(u.done, 25, JSON.stringify(u));
  assert.ok(ids.every(id => row(g, id).quickPrint === 'waiting')); assert.ok(row(g, ids[1]).qrPrinted, 'already in a lanyard: still printed'); assert.ok(!row(g, ids[2]).qrPrinted); });
t('activated walk-in goes back to waiting', () => { const g = fresh(); g._props.REQUIRE_APPROVAL = 'false'; const K = g.regMac_('WALKIN-SIGNUP'); g.saveWalkinPhoto_ = () => 'https://drive.google.com/file/d/PHOTOPHOTOPHOTOPHOTO0001/view'; let trashed = 0; g.trashPhoto_ = u => { if (u) trashed++; };
  assert.ok(g.post({ action: 'walkinSubmit', key: K, token: 'a'.repeat(32), id: 'YSA-A0003', name: 'Sam Lee', mobile: '0412345678', email: 'a@b.co', photo: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }).ok);
  g.post({ action: 'registerWalkin', id: 'YSA-A0003', name: 'Sam Lee', by: 'N' }); assert.strictEqual(g.get({ action: 'walkinWaiting' }).waiting.length, 0); assert.ok(undo(g).ok); assert.ok(!row(g, 'YSA-A0003')); const w = g.get({ action: 'walkinWaiting' }).waiting; assert.strictEqual(w.length, 1); assert.ok(w[0].photo); assert.strictEqual(trashed, 0);
  assert.ok(g.post({ action: 'registerWalkin', id: 'YSA-A0003', name: 'Sam Lee' }).ok, 'and can be activated again'); });
t('saved changes are cleared as events drop off, and all fit', () => { const g = fresh(); for (let i = 0; i < 130; i++) g.post({ action: 'setLost', id: ids[i % 25], value: i % 50 < 25 }); const k = Object.keys(g._props).filter(x => x.startsWith('undo_')).length; assert.ok(k <= 41, 'kept ' + k); assert.ok(feed(g).length > 25, 'feed ' + feed(g).length); assert.ok(feed(g).every(e => e.u)); });
t('an unapproved phone cannot undo', () => { const g = fresh(); g.post({ action: 'checkin', id: 'YSA-0001' }); g._props.ACCESS_CODE = 'x'; assert.strictEqual(undo(g, { s: 1 }).error, 'locked'); });
console.log(n + ' undo tests passed');
