// node .overnight/test-walkin.js — walk-ins typing in their own details, against the local Apps Script mock.
'use strict';
const assert = require('assert'); const gas = require('./gas-mock');
let n = 0; function t(name, fn) { fn(); n++; console.log('ok -', name); }
const HEAD = ['QR ID', 'First Name', 'Last Name', 'Email', 'Phone', 'Ward', 'Checked In', 'Photo URL', 'Walk-in', 'Form Done'];
const T1 = 'a'.repeat(32), T2 = 'b'.repeat(32), PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const fresh = () => { const g = gas.load({ Registrants: [HEAD, ['YSA-0001', 'Mia', 'Hale', 'm@x.co', '0411111111', 'W', 'No', '', '', 'Yes']], 'App Settings': [['Setting', 'Value'], ['Walk-in cards printed up to', '20']] }); g._props.REQUIRE_APPROVAL = 'false'; g.K = g.regMac_('WALKIN-SIGNUP'); return g; };
const sub = (g, o) => g.post(Object.assign({ action: 'walkinSubmit', key: g.K, token: T1, id: 'YSA-A0003', name: 'Sam Lee', mobile: '0412 345 678', email: 'sam@example.com', ward: 'Kenmore' }, o));
const tab = g => { const s = g._ss.getSheetByName('Walk-in Sign-ups'); return s ? s._data() : null; };
const reg = g => g._ss.getSheetByName('Registrants')._data().filter(r => r[0]);
t('needs the right key, and writes nothing without it', () => { const g = fresh();
  for (const key of ['', 'x', g.regMac_('YSA-0001')]) { assert.strictEqual(sub(g, { key }).error, 'invalid'); assert.strictEqual(g.get({ action: 'walkinInfo', key }).error, 'invalid'); }
  assert.strictEqual(tab(g), null); });
t('the key does not open anything else', () => { const g = fresh(); g._props.ACCESS_CODE = 'secret';
  for (const a of ['list', 'person', 'walkinPending', 'walkinLink', 'staff', 'search']) assert.strictEqual(g.get({ action: a, id: 'YSA-0001', key: g.K }).error, 'locked');
  assert.strictEqual(g.post({ action: 'registerWalkin', id: 'YSA-A0003', name: 'X', key: g.K }).error, 'locked');
  assert.deepStrictEqual(g.get({ action: 'regInfo', id: 'YSA-0001', key: g.K }), { ok: false, error: 'invalid' }); });
t('waiting only: not on Registrants, and the reply holds no details', () => { const g = fresh(); const rev = g._props.rev;
  assert.deepStrictEqual(sub(g), { ok: true }); assert.strictEqual(reg(g).length, 2); assert.strictEqual(g._props.rev, rev);
  assert.deepStrictEqual(tab(g)[1].slice(0, 5), ['YSA-A0003', 'Sam Lee', '0412 345 678', 'sam@example.com', 'Kenmore']); assert.strictEqual(tab(g)[1][6], 'Waiting');
  assert.deepStrictEqual(g.get({ action: 'walkinInfo', key: g.K, id: 'YSA-A0003', token: T2 }), { ok: false, error: 'used' }); });
t('same phone can fix it, another phone cannot', () => { const g = fresh(); sub(g);
  assert.ok(sub(g, { name: 'Samuel Lee' }).ok); assert.strictEqual(tab(g).length, 2); assert.strictEqual(tab(g)[1][1], 'Samuel Lee');
  assert.strictEqual(sub(g, { token: T2, name: 'Bad Guy' }).error, 'used'); assert.strictEqual(tab(g)[1][1], 'Samuel Lee'); });
t('rejects bad cards and bad details', () => { const g = fresh();
  for (const id of ['YSA-0001', 'YSA-A0000', 'YSA-A9999', '=1+1', '']) assert.strictEqual(sub(g, { id }).error, 'notcard');
  for (const o of [{ name: '' }, { name: '=HYPERLINK("x")' }, { name: 'x'.repeat(81) }, { name: { a: 1 } }, { mobile: '12' }, { mobile: '=1' }, { email: 'nope' }, { email: '=a@b.co' }, { email: '+a@b.co' }, { ward: 'x'.repeat(81) }, { token: '' }]) assert.strictEqual(sub(g, o).ok, false, JSON.stringify(o));
  assert.strictEqual(tab(g), null); });
t('staff activate it: phone, email and ward land on Registrants', () => { const g = fresh(); sub(g);
  const p = g.get({ action: 'walkinPending', id: 'YSA-A0003' }).pending; assert.strictEqual(p.name, 'Sam Lee'); assert.strictEqual(p.phone, '0412 345 678');
  const r = g.post({ action: 'registerWalkin', id: 'YSA-A0003', name: p.name, phone: p.phone, email: p.email, ward: p.ward, photo: PHOTO, by: 'Noah' }); assert.ok(r.ok && r.registrant.walkin);
  const row = reg(g)[2]; assert.strictEqual(row[3], 'sam@example.com'); assert.strictEqual(row[4], '0412 345 678'); assert.strictEqual(tab(g)[1][6], 'Activated'); assert.strictEqual(tab(g)[1][8], 'Noah');
  assert.strictEqual(g.get({ action: 'walkinPending', id: 'YSA-A0003' }).pending, null); assert.strictEqual(sub(g).error, 'used'); });
t('+61 numbers work, here and on the registration form', () => { const g = fresh(); assert.ok(sub(g, { mobile: '+61 412 345 678' }).ok); assert.strictEqual(tab(g)[1][2], '+61 412 345 678'); assert.strictEqual(g.guardPhone_('+61412345678'), '+61412345678'); assert.strictEqual(g.guardPhone_('=1234567890'), null); });
t('works with no self sign-up, and an old app that sends no phone', () => { const g = fresh(); assert.strictEqual(g.get({ action: 'walkinPending', id: 'YSA-A0004' }).pending, null); assert.ok(g.post({ action: 'registerWalkin', id: 'YSA-A0004', name: 'Al B', ward: '' }).ok); });
t('reset clears the waiting details so the card is blank again', () => { const g = fresh(); sub(g); assert.ok(g.post({ action: 'resetWalkins' }).ok); assert.ok(sub(g, { token: T2 }).ok); });
t('the link', () => { const g = fresh(); const u = new URL(g.get({ action: 'walkinLink' }).url); assert.ok(u.pathname.endsWith('/walkin.html')); assert.strictEqual(u.searchParams.get('key'), g.K); assert.ok(g.get({ action: 'walkinInfo', key: g.K }).ok);
  assert.ok(new URL(g.get({ action: 'walkinLink', page: 'https://evil.example/register.html' }).url).hostname === 'noahruediger.github.io'); });
console.log(n + ' walk-in tests passed');
