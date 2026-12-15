// node .overnight/test-selfreg.js — on-the-day registration, against the local Apps Script mock.
// Does not call Google.
'use strict';
const assert = require('assert');
const gas = require('./gas-mock');

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok -', name); }

const HEAD = [
  'QR ID', 'First Name', 'Last Name', 'Phone', 'Emergency Contact Name', 'Emergency Contact Mobile',
  'Allergies', 'Allergy Detail', 'Dietary Restrictions', 'Dietary Detail', 'Medical / Disability Notes',
  'Form Done', 'Photo URL', 'Walk-in', 'Checked In', 'Lost', 'QR Printed', 'Ward', 'Stake'
];

function row(id, first, last, extra) {
  const r = HEAD.map(() => '');
  const set = (h, v) => { r[HEAD.indexOf(h)] = v; };
  set('QR ID', id);
  set('First Name', first);
  set('Last Name', last);
  set('Checked In', 'No');
  set('Lost', 'No');
  set('QR Printed', 'Yes');
  set('Form Done', 'No');
  set('Ward', 'Kenmore Ward');
  set('Stake', 'Brisbane Stake');
  Object.keys(extra || {}).forEach(h => set(h, extra[h]));
  return r;
}

function sheet() {
  return {
    Registrants: [
      HEAD,
      row('YSA-1042', 'Mia', 'Hale'),
      row('YSA-1043', 'Ben', 'Ng', { Phone: '0400000000', 'Form Done': 'Yes', 'Emergency Contact Name': 'Keep Me' }),
      row('YSA-1044', 'Walk', 'In', { 'Walk-in': 'Yes', 'Form Done': 'No' })
    ]
  };
}
function fresh(opts) { return gas.load(JSON.parse(JSON.stringify(sheet())), null, opts || {}); }

function cell(g, id, header) {
  const data = g._ss.getSheetByName('Registrants')._data();
  const col = data[0].indexOf(header);
  const found = data.find(r => String(r[0]).trim() === id);
  assert.ok(found, 'row ' + id);
  return found[col];
}

const JPEG = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xD9]).toString('base64');

function answers(over) {
  return Object.assign({
    mobile: '0412 345 678',
    emergencyName: 'Helena Hale',
    emergencyPhone: '0499 111 222',
    allergies: 'Peanuts',
    medical: 'Carries an inhaler',
    photo: JPEG
  }, over || {});
}

t('timing-safe compare does not treat a prefix as a match', () => {
  const g = fresh();
  assert.strictEqual(g.timingSame_('abc', 'abc'), true);
  assert.strictEqual(g.timingSame_('abc', 'abd'), false);
  assert.strictEqual(g.timingSame_('ab', 'abc'), false);
  assert.strictEqual(g.timingSame_('', ''), true);
});

t('REG_SECRET is created once and the mac is stable', () => {
  const g = fresh();
  const a = g.regMac_('YSA-1042');
  assert.ok(g._props.REG_SECRET);
  assert.strictEqual(g.regMac_('YSA-1042'), a);
  assert.notStrictEqual(g.regMac_('YSA-1043'), a);
  g._props.REG_SECRET = 'different-secret';
  assert.notStrictEqual(g.regMac_('YSA-1042'), a);
});

t('a sheet without Form Done does not mark everyone unregistered', () => {
  const g = gas.load(JSON.parse(JSON.stringify(require('./fixture.json'))));
  const people = g.get({ action: 'list' }).registrants;
  assert.ok(people.length > 0);
  assert.ok(people.every(p => p.formDone === true && p.needsReprint === false));
});

t('Form Done No is formDone false; Yes is true', () => {
  const g = fresh();
  const list = g.get({ action: 'list' }).registrants;
  assert.strictEqual(list.find(p => p.id === 'YSA-1042').formDone, false);
  assert.strictEqual(list.find(p => p.id === 'YSA-1043').formDone, true);
});

t('regInfo returns only the first name and registered, and a bad key returns nothing', () => {
  const g = fresh();
  const bad = g.get({ action: 'regInfo', id: 'YSA-1042', key: 'nope' });
  const missing = g.get({ action: 'regInfo', id: 'YSA-9999', key: g.regMac_('YSA-9999') });
  const wrongPerson = g.get({ action: 'regInfo', id: 'YSA-1043', key: g.regMac_('YSA-1042') });
  assert.deepStrictEqual(bad, { ok: false, error: 'invalid' });
  assert.deepStrictEqual(missing, { ok: false, error: 'invalid' });
  assert.deepStrictEqual(wrongPerson, { ok: false, error: 'invalid' });
  assert.ok(!JSON.stringify(bad).includes('Mia') && !JSON.stringify(missing).includes('Hale'));
  const info = g.get({ action: 'regInfo', id: 'ysa-1042', key: g.regMac_('YSA-1042') });
  assert.deepStrictEqual(Object.keys(info).sort(), ['firstName', 'ok', 'registered']);
  assert.strictEqual(info.firstName, 'Mia');
  assert.strictEqual(info.registered, false);
  const done = g.get({ action: 'regInfo', id: 'YSA-1043', key: g.regMac_('YSA-1043') });
  assert.strictEqual(done.registered, true);
  assert.strictEqual(done.firstName, 'Ben');
  assert.ok(!JSON.stringify(done).includes('0400000000'));
  assert.ok(!JSON.stringify(done).includes('Ng'));
});

t('registration page defaults to GitHub Pages, accepts localhost, and ignores other hosts', () => {
  const g = fresh();
  const local = g.get({ action: 'regLink', id: 'YSA-1042', page: 'http://127.0.0.1:8765/register.html?x=1' });
  assert.strictEqual(new URL(local.url).origin, 'http://127.0.0.1:8765');
  assert.ok(new URL(local.url).pathname.endsWith('/register.html'));
  const evil = g.get({ action: 'regLink', id: 'YSA-1042', page: 'https://evil.example/register.html' });
  assert.strictEqual(new URL(evil.url).origin, 'https://noahruediger.github.io');
  g._props.REG_PAGE = 'https://example.com/custom/register.html';
  const forced = g.get({ action: 'regLink', id: 'YSA-1042', page: 'http://localhost:9/register.html' });
  assert.strictEqual(new URL(forced.url).href.split('?')[0], 'https://example.com/custom/register.html');
});

t('walk-ins are rejected without revealing the name', () => {
  const g = fresh();
  const link = g.get({ action: 'regLink', id: 'YSA-1044' });
  assert.strictEqual(link.ok, false);
  assert.ok(/walk-in/i.test(link.error));
  const pub = g.get({ action: 'regInfo', id: 'YSA-1044', key: g.regMac_('YSA-1044') });
  assert.deepStrictEqual(pub, { ok: false, error: 'invalid' });
  assert.ok(!JSON.stringify(pub).includes('Walk'));
});

t('regLink needs the staff access code; regInfo and regSubmit do not', () => {
  const g = fresh();
  g._props.ACCESS_CODE = '4321';
  assert.strictEqual(g.get({ action: 'list' }).error, 'locked');
  assert.strictEqual(g.get({ action: 'regLink', id: 'YSA-1042' }).error, 'locked');
  assert.strictEqual(g.post({ action: 'checkin', id: 'YSA-1042' }).error, 'locked');
  assert.strictEqual(g.get({ action: 'regWatch', id: 'YSA-1042' }).error, 'locked');
  const link = g.get({ action: 'regLink', id: 'YSA-1042', key: '4321' });
  assert.strictEqual(link.ok, true, JSON.stringify(link));
  const u = new URL(link.url);
  assert.strictEqual(u.searchParams.get('id'), 'YSA-1042');
  assert.strictEqual(u.origin + u.pathname, 'https://noahruediger.github.io/ysa-qr-checkin/register.html');
  assert.strictEqual(u.searchParams.get('api'), 'https://script.google.com/macros/s/TEST/exec');
  const info = g.get({ action: 'regInfo', id: u.searchParams.get('id'), key: u.searchParams.get('key') });
  assert.strictEqual(info.ok, true);
  assert.strictEqual(info.firstName, 'Mia');
  const saved = g.post(Object.assign({ action: 'regSubmit', id: 'YSA-1042', key: u.searchParams.get('key') }, answers()));
  assert.deepStrictEqual(saved, { ok: true, registered: true });
  assert.ok(!JSON.stringify(saved).includes('0412'));
  assert.ok(!JSON.stringify(saved).includes('Hale'));
});

t('an unapproved phone cannot use staff actions, and can still submit their own link', () => {
  const g = fresh();
  g.post({ action: 'registerStaff', deviceId: 'DA', name: 'Noah', role: 'Admin' });
  g.post({ action: 'registerStaff', deviceId: 'DB', name: 'Wait', role: 'Other' });
  assert.strictEqual(g.get({ action: 'regLink', id: 'YSA-1042', deviceId: 'DB' }).error, 'pending');
  assert.strictEqual(g.post({ action: 'checkin', id: 'YSA-1043', deviceId: 'DB' }).error, 'pending');
  const link = g.get({ action: 'regLink', id: 'YSA-1042', deviceId: 'DA' });
  const key = new URL(link.url).searchParams.get('key');
  const saved = g.post(Object.assign({ action: 'regSubmit', id: 'YSA-1042', key: key }, answers()));
  assert.deepStrictEqual(saved, { ok: true, registered: true });
  assert.strictEqual(g.get({ action: 'list', deviceId: 'DA' }).registrants.find(p => p.id === 'YSA-1042').formDone, true);
});

t('regSubmit writes the matching columns, the photo, Form Done, the reprint flag and the log', () => {
  const g = fresh();
  const key = g.regMac_('YSA-1042');
  const beforePhotos = g._photos.length;
  const saved = g.post(Object.assign({
    action: 'regSubmit', id: 'YSA-1042', key: key,
    row: 3, lastName: 'Hacker', 'Checked In': 'Yes'
  }, answers({ medical: '=cmd' })));
  assert.deepStrictEqual(saved, { ok: true, registered: true });
  assert.strictEqual(g._photos.length, beforePhotos + 1);
  assert.strictEqual(cell(g, 'YSA-1042', 'Phone'), '0412 345 678');
  assert.strictEqual(cell(g, 'YSA-1042', 'Emergency Contact Name'), 'Helena Hale');
  assert.strictEqual(cell(g, 'YSA-1042', 'Emergency Contact Mobile'), '0499 111 222');
  assert.strictEqual(cell(g, 'YSA-1042', 'Allergies'), 'Yes');
  assert.strictEqual(cell(g, 'YSA-1042', 'Allergy Detail'), 'Peanuts');
  assert.strictEqual(cell(g, 'YSA-1042', 'Dietary Restrictions'), 'Yes');
  assert.strictEqual(cell(g, 'YSA-1042', 'Dietary Detail'), 'Peanuts');
  assert.strictEqual(cell(g, 'YSA-1042', 'Medical / Disability Notes'), "'=cmd");
  assert.strictEqual(cell(g, 'YSA-1042', 'Form Done'), 'Yes');
  assert.strictEqual(cell(g, 'YSA-1042', 'Needs Reprint'), 'Yes');
  assert.ok(String(cell(g, 'YSA-1042', 'Photo URL')).indexOf('drive.google.com') !== -1);
  assert.strictEqual(cell(g, 'YSA-1042', 'Last Name'), 'Hale');
  assert.strictEqual(cell(g, 'YSA-1042', 'Checked In'), 'No');
  assert.strictEqual(cell(g, 'YSA-1043', 'Phone'), '0400000000');
  assert.strictEqual(cell(g, 'YSA-1043', 'Form Done'), 'Yes');
  assert.strictEqual(cell(g, 'YSA-1043', 'Needs Reprint'), '');
  const person = g.get({ action: 'regWatch', id: 'YSA-1042' }).registrant;
  assert.strictEqual(person.formDone, true);
  assert.strictEqual(person.needsReprint, true);
  assert.strictEqual(person.allergy, 'Peanuts');
  assert.strictEqual(person.dietary, 'Peanuts');
  assert.strictEqual(person.medical, true);
  assert.strictEqual(person.phone, '0412 345 678');
  const log = g._ss.getSheetByName('Log')._data();
  const entry = log.find(r => r[3] === 'Self-registered');
  assert.ok(entry, JSON.stringify(log));
  assert.strictEqual(entry[4], 'YSA-1042');
  assert.strictEqual(entry[5], 'Mia Hale');
  assert.strictEqual(entry[6], 'On-the-day registration');
  assert.ok(!entry.join(' ').includes('0412'));
  const again = g.get({ action: 'regInfo', id: 'YSA-1042', key: key });
  assert.strictEqual(again.registered, true);
});

t('regSubmit rejects bad types, long text and oversized or fake photos without writing', () => {
  const g = fresh();
  const key = g.regMac_('YSA-1042');
  const base = () => answers();
  function refuse(over, re) {
    const photos = g._photos.length;
    const res = g.post(Object.assign({ action: 'regSubmit', id: 'YSA-1042', key: key }, base(), over));
    assert.strictEqual(res.ok, false, JSON.stringify(res));
    if (re) assert.ok(re.test(res.error), res.error);
    assert.strictEqual(g._photos.length, photos);
    assert.strictEqual(cell(g, 'YSA-1042', 'Form Done'), 'No');
    assert.strictEqual(cell(g, 'YSA-1042', 'Phone'), '');
    assert.ok(!res.registrant && !res.firstName);
  }
  refuse({ mobile: 412345678 });
  refuse({ mobile: '123' }, /mobile/i);
  refuse({ emergencyName: 'M' }, /emergency contact name/i);
  refuse({ emergencyName: ['Helena'] });
  refuse({ emergencyPhone: 'call me' }, /phone/i);
  refuse({ allergies: 'x'.repeat(501) }, /shorter/i);
  refuse({ medical: 'y'.repeat(801) }, /shorter/i);
  refuse({ photo: 'data:image/jpeg;base64,' + 'A'.repeat(1700000) }, /too large/i);
  refuse({ photo: 'data:image/gif;base64,R0lGODlh' }, /JPEG or PNG/i);
  refuse({ photo: 'data:image/jpeg;base64,' + Buffer.from([1, 2, 3, 4]).toString('base64') }, /JPEG or PNG/i);
  refuse({ photo: '' }, /selfie/i);
  const post = g.post({ action: 'regSubmit', id: 'YSA-1042', key: 'wrong', mobile: '0412345678' });
  assert.deepStrictEqual(post, { ok: false, error: 'invalid' });
});

t('blank allergies clear the yes/no columns', () => {
  const g = fresh();
  const key = g.regMac_('YSA-1042');
  assert.ok(g.post(Object.assign({ action: 'regSubmit', id: 'YSA-1042', key: key }, answers({ allergies: '', medical: '' }))).ok);
  assert.strictEqual(cell(g, 'YSA-1042', 'Allergies'), 'No');
  assert.strictEqual(cell(g, 'YSA-1042', 'Allergy Detail'), '');
  assert.strictEqual(cell(g, 'YSA-1042', 'Dietary Restrictions'), 'No');
  assert.strictEqual(cell(g, 'YSA-1042', 'Dietary Detail'), '');
  assert.strictEqual(cell(g, 'YSA-1042', 'Medical / Disability Notes'), '');
  assert.strictEqual(g.get({ action: 'regWatch', id: 'YSA-1042' }).registrant.medical, false);
});

t('printing or marking done clears only that reprint flag', () => {
  const g = fresh();
  const key = g.regMac_('YSA-1042');
  g.post(Object.assign({ action: 'regSubmit', id: 'YSA-1042', key: key }, answers()));
  g.post(Object.assign({ action: 'regSubmit', id: 'YSA-1043', key: g.regMac_('YSA-1043') }, answers({ mobile: '0411000000', emergencyPhone: '0422000000' })));
  assert.strictEqual(cell(g, 'YSA-1042', 'Needs Reprint'), 'Yes');
  assert.strictEqual(cell(g, 'YSA-1043', 'Needs Reprint'), 'Yes');
  assert.ok(g.post({ action: 'markPrinted', ids: ['YSA-1042'] }).ok);
  assert.strictEqual(cell(g, 'YSA-1042', 'Needs Reprint'), 'No');
  assert.strictEqual(cell(g, 'YSA-1043', 'Needs Reprint'), 'Yes');
  assert.strictEqual(cell(g, 'YSA-1042', 'QR Printed'), 'Yes');
  const cleared = g.post({ action: 'clearReprint', id: 'YSA-1043' });
  assert.strictEqual(cleared.ok, true);
  assert.strictEqual(cleared.registrant.needsReprint, false);
  assert.strictEqual(cell(g, 'YSA-1043', 'Needs Reprint'), 'No');
  const log = g._ss.getSheetByName('Log')._data().map(r => r[3]);
  assert.ok(log.indexOf('Reprint done') !== -1);
});

t('regSubmit does nothing when Form Done column is missing', () => {
  const head = HEAD.filter(h => h !== 'Form Done');
  const r = row('YSA-1042', 'Mia', 'Hale').filter((_, i) => HEAD[i] !== 'Form Done');
  const g = gas.load({ Registrants: [head, r] });
  const photos = g._photos.length;
  const res = g.post(Object.assign({ action: 'regSubmit', id: 'YSA-1042', key: g.regMac_('YSA-1042') }, answers()));
  assert.strictEqual(res.ok, false);
  assert.strictEqual(g._photos.length, photos);
  assert.strictEqual(g.get({ action: 'regLink', id: 'YSA-1042' }).ok, false);
});

console.log(n + ' self-registration tests passed');
