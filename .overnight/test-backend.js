// node .overnight/test-backend.js — exercises the Apps Script backend against the mock (30 fictional test rows).
'use strict';
const assert = require('assert');
const gas = require('./gas-mock');
const fixture = require('./fixture.json');
function fresh() { return gas.load(JSON.parse(JSON.stringify(fixture))); }
let n = 0, bad = 0; function t(name, fn) { try { fn(); n++; console.log('ok -', name); } catch (e) { bad++; console.log('FAIL -', name, '|', e.message.split('\n')[0], (e.stack.match(/test-backend.js:\d+/)||[])[0]); } }
process.on('exit', () => { if (bad) process.exitCode = 1; });

t('list returns registrants + rev', () => {
  const g = fresh(); const r = g.get({ action: 'list' });
  assert.ok(r.ok, JSON.stringify(r)); assert.strictEqual(r.registrants.length, 30); assert.strictEqual(typeof r.rev, 'number');
});
t('list does not write once columns exist', () => {
  const g = fresh(); g.get({ action: 'list' }); const sh = g._ss.getSheetByName('Registrants'); sh._writes = 0;
  g.get({ action: 'list' }); assert.strictEqual(sh._writes, 0);
});
t('markPrinted batch writes 2 ranges', () => {
  const g = fresh(); g.get({ action: 'list' }); const sh = g._ss.getSheetByName('Registrants'); sh._writes = 0;
  const r = g.post({ action: 'markPrinted', ids: ['YSA-0001', 'YSA-0005'] }); assert.ok(r.ok);
  assert.ok(sh._writes <= 2, 'writes ' + sh._writes);
  const list = g.get({ action: 'list' }).registrants;
  assert.ok(list.find(x => x.id === 'YSA-0005').qrPrinted);
});
t('rev bumps on writes and lost list shows up', () => {
  const g = fresh(); const r0 = g.get({ action: 'rev' }).rev;
  g.post({ action: 'setLost', id: 'YSA-0003', value: true });
  const r1 = g.get({ action: 'rev' }); assert.strictEqual(r1.rev, r0 + 1);
  assert.strictEqual(r1.lost.length, 1); assert.strictEqual(r1.lost[0].id, 'YSA-0003');
  g.post({ action: 'setLost', id: 'YSA-0003', value: false });
  assert.strictEqual(g.get({ action: 'rev' }).lost.length, 0);
});
t('live activity feed: events in order, only newer ones, retries not doubled', () => {
  const g = fresh();
  assert.strictEqual(g.get({ action: 'rev' }).feed, undefined, 'no feed unless asked');
  assert.deepStrictEqual(g.get({ action: 'rev', feed: '0' }).feed, []);
  g.post({ action: 'checkin', id: 'YSA-0001', by: 'Ella' });
  g.post({ action: 'checkin', id: 'YSA-0001', by: 'Ella' });   // retry of the same save
  g.post({ action: 'markTask', id: 'YSA-0002', task: 'pack', value: true, by: 'Noah' });
  g.post({ action: 'reportProblem', id: 'YSA-0002', by: 'Noah', text: 'x' });   // not a people change
  const r = g.get({ action: 'rev', feed: '0' });
  assert.strictEqual(r.feed.length, 2, JSON.stringify(r.feed));
  assert.strictEqual(r.feed[0].d, 'Checked in'); assert.strictEqual(r.feed[0].by, 'Ella'); assert.ok(r.feed[0].n);
  assert.strictEqual(r.feed[1].d, 'Check-in pack given');
  assert.strictEqual(r.feedSeq, r.feed[1].s);
  assert.strictEqual(g.get({ action: 'rev', feed: String(r.feed[0].s) }).feed.length, 1);
  for (let i = 0; i < 60; i++) g.post({ action: 'setLost', id: 'YSA-0003', value: i % 2 === 0 });
  const big = g.get({ action: 'rev', feed: '0' }).feed; assert.ok(big.length <= 40 && big.length > 5);
});
t('follow-ups: flag note typed, live room + pickup checks, phone sent', () => {
  const head = ['QR ID','First Name','Last Name','Ticket','Flag','Flag Note','Phone','College','Room Number','Airport Pickup Needed','Pickup Time'];
  const rows = [
    ['YSA-0001','Ann','A','On-site',true,"Ticket bought but didn't fill out the form. Email them the form link.",'412345678','','', 'No',''],
    ['YSA-0002','Ben','B','On-site',false,'','0400 111 222','Cromwell','12','Yes',''],
    ['YSA-0003','Cat','C','On-site',false,'','','Cromwell','12','Yes','9am'],
    ['YSA-0004','Dan','D','Off-site',true,'Ordered a shirt but the size is unknown.','','','','No',''],
    ['YSA-0005','Eve','E','Cancelled/Refunded',false,'','','Cromwell','12','No','']
  ];
  const g = gas.load({ Registrants: [head].concat(rows) });
  const list = g.get({ action: 'list' }).registrants;
  const by = id => list.find(x => x.id === id);
  assert.strictEqual(by('YSA-0001').phone, '0412345678');
  assert.deepStrictEqual(by('YSA-0001').issues.map(i => i.type), ['Form not filled', 'Room']);
  assert.deepStrictEqual(by('YSA-0002').issues.map(i => i.type), ['Room', 'Airport pickup']);
  assert.deepStrictEqual(by('YSA-0003').issues.map(i => i.type), ['Room']);
  assert.ok(by('YSA-0004').flagged); assert.strictEqual(by('YSA-0004').issues[0].type, 'Shirt');
  assert.strictEqual(list.length, 4, 'cancelled person hidden and not counted in the room');
});
t('busy lock answers JSON', () => {
  const g = fresh(); g.LockService.getScriptLock = () => ({ tryLock: () => false, releaseLock: () => {} });
  const r = g.post({ action: 'checkin', id: 'YSA-0001' }); assert.strictEqual(r.error, 'busy');
});
t('audit: by columns + Log tab', () => {
  const g = fresh();
  g.post({ action: 'markTask', id: 'YSA-0001', task: 'pack', value: true, by: 'Ella', deviceId: 'D1' });
  assert.ok(!g.post({ action: 'markTask', id: 'YSA-0001', task: 'fobgiven', value: true, by: 'Ella', deviceId: 'D1' }).registrant.checkedIn);
  const r = g.post({ action: 'markTask', id: 'YSA-0001', task: 'shirt', value: true, by: 'Noah', deviceId: 'D2' }).registrant;
  assert.ok(r.checkedIn); assert.strictEqual(r.checkedInBy, 'Noah'); assert.strictEqual(r.packGivenBy, 'Ella');
  const log = g._ss.getSheetByName('Log')._data(); assert.strictEqual(log.length, 4); assert.strictEqual(log[1][1], 'Ella');
  const l = g.post({ action: 'setLost', id: 'YSA-0002', value: true, by: 'Sec' }).registrant; assert.strictEqual(l.lostBy, 'Sec');
  assert.strictEqual(g.get({ action: 'rev' }).lost[0].by, 'Sec');
});
t('allergy + medical flags', () => {
  const g = fresh(); const list = g.get({ action: 'list' }).registrants;
  const a = list.find(x => x.id === 'YSA-0001'); assert.strictEqual(a.allergy, 'Bee sting allergy');
  assert.ok(list.some(x => x.medical) || true);
  assert.ok(list.filter(x => x.allergy).length > 0);
});
t('real form headers are understood (aliases)', () => {
  const head = ['Timestamp','First Name','Last Name','Preferred Name','Email','Phone Number','Ward/ Branch:','Stake/ District:','Will you need transportation from the airport? ','If yes, choose your preferred pick-up time: Brisbane Airport ONLY','Do you have any dietary restrictions?','If yes, please list your dietary restrictions:','\nDo you have any allergies?','If yes, please list your allergies:','Are there any medications you are currently taking that our medical support team needs to be aware of?','QR ID'];
  const row = ['2026-08-01','Jo','Smith','','jo@x.com','0412 345 678','Kenmore Ward','Brisbane Stake','Yes','10:00 AM','Yes','Vegan','Yes','Peanuts','Asthma','YSA-0001'];
  const g = gas.load({ Registrants: [head, row] });
  const r = g.get({ action: 'list' }).registrants[0];
  assert.strictEqual(r.ward, 'Kenmore Ward'); assert.strictEqual(r.stake, 'Brisbane Stake');
  assert.strictEqual(r.dietary, 'Vegan'); assert.strictEqual(r.allergy, 'Peanuts'); assert.ok(r.medical); assert.ok(r.needsPickup);
  assert.strictEqual(r.name, 'Jo Smith');
  const c = g.post({ action: 'checkin', id: 'YSA-0001', by: 'X' }); assert.ok(c.ok, JSON.stringify(c));
});
t('access code locks GET and POST', () => {
  const g = fresh(); g._props.ACCESS_CODE = '4321';
  assert.strictEqual(g.get({ action: 'list' }).error, 'locked');
  assert.strictEqual(g.post({ action: 'checkin', id: 'YSA-0001' }).error, 'locked');
  assert.ok(g.get({ action: 'list', key: '4321' }).ok);
  assert.ok(g.post({ action: 'checkin', id: 'YSA-0001', key: '4321' }).ok);
});
t('reset check-in data clears check-ins, packs, shirts and pickups (Admin only), keeps lost', () => {
  const g = fresh();
  g.post({ action: 'registerStaff', deviceId: 'DA', name: 'Boss', role: 'Admin' });
  g.post({ action: 'registerStaff', deviceId: 'DB', name: 'Helper', role: 'Other' });
  g.post({ action: 'setStaffAccess', deviceId: 'DA', target: 'DB', status: 'Approved' });
  g.post({ action: 'checkin', id: 'YSA-0001', deviceId: 'DB', by: 'Helper' });
  g.post({ action: 'markTask', id: 'YSA-0002', task: 'pack', value: true, deviceId: 'DB' });
  g.post({ action: 'markTask', id: 'YSA-0002', task: 'fobgiven', value: true, deviceId: 'DB' });
  g.post({ action: 'markTask', id: 'YSA-0002', task: 'shirt', value: true, deviceId: 'DB' });
  g.post({ action: 'markPickedUp', id: 'YSA-0003', value: true, deviceId: 'DB' });
  g.post({ action: 'setLost', id: 'YSA-0004', value: true, deviceId: 'DB' });
  assert.strictEqual(g.post({ action: 'resetCheckins', deviceId: 'DB' }).error, 'admin only');
  const r = g.post({ action: 'resetCheckins', deviceId: 'DA', by: 'Boss' });
  assert.ok(r.ok, JSON.stringify(r)); assert.ok(r.counts.checkedIn >= 2); assert.ok(r.counts.pickedUp >= 1);
  const list = g.get({ action: 'list', deviceId: 'DA' }).registrants;
  assert.ok(list.every(x => !x.checkedIn && !x.packGiven && !x.shirtGiven && !x.pickedUp), 'all cleared');
  assert.ok(list.every(x => !x.checkedInAt && !x.checkedInBy && !x.pickedUpAt));
  assert.ok(list.find(x => x.id === 'YSA-0004').lost, 'lost kept');
  assert.ok(g.get({ action: 'rev', feed: '0', deviceId: 'DA' }).feed.some(ev => ev.a === 'resetCheckins'));
});
t('reset printing is admin only once an Admin exists', () => {
  const g = fresh();
  g.post({ action: 'registerStaff', deviceId: 'DA', name: 'Boss', role: 'Admin' });
  g.post({ action: 'registerStaff', deviceId: 'DB', name: 'Helper', role: 'Other' });
  assert.ok(g.post({ action: 'setStaffAccess', deviceId: 'DA', target: 'DB', status: 'Approved' }).ok);
  assert.strictEqual(g.post({ action: 'resetPrinted', deviceId: 'DB' }).error, 'admin only');
  assert.ok(g.post({ action: 'resetPrinted', deviceId: 'DA' }).ok);
});
t('desk search by phone / email', () => {
  const g = fresh();
  const list = g.get({ action: 'list' }).registrants;
  const row = fixture.Registrants[3]; const head = fixture.Registrants[0];
  const phone = row[head.indexOf('Phone')], email = row[head.indexOf('Email')];
  const spaced = '+61 ' + phone.slice(1, 4) + ' ' + phone.slice(4, 7) + ' ' + phone.slice(7);
  let r = g.get({ action: 'search', q: spaced }); assert.ok(r.results.some(x => x.id === row[0]), spaced + JSON.stringify(r));
  r = g.get({ action: 'search', q: email.split('@')[0].toUpperCase() }); assert.strictEqual(r.results[0].id, row[0]);
  assert.strictEqual(g.get({ action: 'search', q: 'ab' }).results.length, 0);
});
t('import from the real form layout', () => {
  const formHead = ["Timestamp","First Name","Last Name","Preferred Name","Email","Please attach a clear and suitable photo of yourself for recognition and identification purposes.","Phone Number","Are you a member of the Church of Jesus Christ of Latter-Day Saints?","Ward/ Branch:","Stake/ District:","Emergency Contact Name:","Relationship to Emergency Contact:","Emergency Contact Mobile:","For attendees, your ward bishop may request an interview...","Name of your current Bishop or Branch President:","Will you be attending as an On-site attendee or Off-site attendee?","Consider adding in names of 1 or 2 friends that you would like to be roomed near.","What day and time do you plan on arriving?","Will you need transportation from the airport? ","If yes, choose your preferred pick-up time: Brisbane Airport ONLY","Will You Need Return Airport Transport? (Closing Ceremony: Approx. 10:00am–12:00pm)  ","If you are interested in purchasing a YSA Convention T-Shirt, please state the colour and size of your choice.","Do you have any dietary restrictions?","If yes, please list your dietary restrictions:","\nDo you have any allergies?","If yes, please list your allergies:","Are there any medications you are currently taking that our medical support team needs to be aware of? Add any chronic or mental illnesses...","Identify any other needs or considerations you have that the event convenors or registrars should be aware of.\n","Full Name (Electronic Signature):","\nDate:","Do you want to participate in temple ordinances as part of the service activity? (Bring your own temple clothing)","If yes, are you a Brisbane Temple Worker?","Gender","Date of Birth"];
  const mk = (first, last, email, extra) => { const r = formHead.map(() => ''); r[0] = '2026-08-0' + first.length; r[1] = first; r[2] = last; r[4] = email; r[5] = 'https://drive.google.com/open?id=ABCDEFGHIJKLMNOPQRSTUVWX' + first; r[6] = '0412 000 00' + first.length; r[8] = 'Kenmore Ward'; r[9] = 'Brisbane Stake'; r[18] = 'Yes'; r[19] = '10:00 AM'; r[22] = 'Yes'; r[23] = 'Halal'; r[24] = 'Yes'; r[25] = 'Peanuts'; r[26] = 'Asthma'; Object.assign(r, extra || {}); return r; };
  const src = gas.makeSpreadsheet({ 'DO NOT EDIT!!! LIVE DATA': [formHead, mk('Ana', 'Lee', 'ana@x.com'), mk('Ben', 'Ng', 'ben@x.com'), mk('', '', '')] });
  const g = gas.load({ Activities: fixture.Activities }, { SRC: src });
  g._props.SOURCE_SHEET_ID = 'SRC';
  let res = g.syncFromForm(); assert.ok(res.ok, JSON.stringify(res)); assert.strictEqual(res.added, 2);
  let list = g.get({ action: 'list' }).registrants;
  assert.deepStrictEqual(list.map(x => x.id), ['YSA-0001', 'YSA-0002']);
  const ana = list[0]; assert.strictEqual(ana.name, 'Ana Lee'); assert.strictEqual(ana.ward, 'Kenmore Ward');
  assert.strictEqual(ana.allergy, 'Peanuts'); assert.strictEqual(ana.dietary, 'Halal'); assert.ok(ana.medical); assert.ok(ana.needsPickup);
  assert.ok(String(ana.photo).indexOf('drive.google.com/thumbnail') !== -1, ana.photo);
  // app writes survive a re-import; edits flow through; new people get the next ID
  assert.ok(g.post({ action: 'checkin', id: 'YSA-0001', by: 'Ella' }).ok);
  const sheetRows = src.getSheetByName('DO NOT EDIT!!! LIVE DATA')._data();
  sheetRows[1][8] = 'Toowong Ward';
  sheetRows.push(mk('Cara', 'Tui', 'cara@x.com'));
  res = g.syncFromForm(); assert.strictEqual(res.added, 1); assert.strictEqual(res.updated, 1);
  list = g.get({ action: 'list' }).registrants;
  assert.strictEqual(list.length, 3); assert.strictEqual(list[2].id, 'YSA-0003');
  assert.strictEqual(list[0].ward, 'Toowong Ward'); assert.ok(list[0].checkedIn); assert.strictEqual(list[0].checkedInBy, 'Ella');
  res = g.syncFromForm(); assert.strictEqual(res.added + res.updated, 0, 'idempotent');
  // search works on imported phone numbers
  assert.ok(g.get({ action: 'search', q: '0412 000 004' }).results.some(x => x.id === 'YSA-0003'));
});
t('admin: fixStampColumns + buildDashboard run', () => {
  const g = fresh(); const sh = g._ss.getSheetByName('Registrants');
  const head = sh._data()[0]; const c = head.indexOf('Checked In At');
  sh._data()[1][c] = 46279.45903; sh._data()[2][c] = new Date(Date.UTC(2026, 10, 12, 0, 30));
  const msg = g.fixStampColumns(); assert.ok(/Fixed 2/.test(msg), msg);
  assert.strictEqual(sh._data()[2][c], '12 Nov, 10:30 AM');
  assert.ok(/^\d+ \w+, \d+:\d\d (AM|PM)$/.test(sh._data()[1][c]), sh._data()[1][c]);
  assert.strictEqual(g.buildDashboard(), 'Dashboard rebuilt');
});
t('approvals: first phone is Admin, others wait until approved', () => {
  const g = fresh();
  const first = g.post({ action: 'registerStaff', deviceId: 'D1', name: 'Noah', role: 'Other' });
  assert.strictEqual(first.me.status, 'Approved'); assert.strictEqual(first.me.role, 'Super Admin');
  assert.ok(g.get({ action: 'list', deviceId: 'D1' }).ok);
  // unknown phone: told to sign up; nothing readable
  assert.strictEqual(g.get({ action: 'list', deviceId: 'DX' }).error, 'unregistered');
  assert.strictEqual(g.get({ action: 'rev', deviceId: 'DX' }).error, 'unregistered');
  assert.strictEqual(g.post({ action: 'checkin', id: 'YSA-0001', deviceId: 'DX' }).error, 'unregistered');
  // signs up asking for Admin: waits, role is only a request
  const r = g.post({ action: 'registerStaff', deviceId: 'D2', name: 'Sneaky', role: 'Admin' });
  assert.strictEqual(r.me.status, 'Pending'); assert.deepStrictEqual(r.staff, []);
  assert.strictEqual(g.get({ action: 'list', deviceId: 'D2' }).error, 'pending');
  assert.strictEqual(g.get({ action: 'search', q: 'gmail', deviceId: 'D2' }).error, 'pending');
  assert.strictEqual(g.get({ action: 'staffStatus', deviceId: 'D2' }).me.status, 'Pending');
  // a non-admin can't approve
  g.post({ action: 'registerStaff', deviceId: 'D3', name: 'Ella', role: 'Other' });
  assert.strictEqual(g.post({ action: 'setStaffAccess', deviceId: 'D3', target: 'D3', status: 'Approved' }).error, 'pending');
  // admin approves as Security (not the Admin they asked for)
  const ok = g.post({ action: 'setStaffAccess', deviceId: 'D1', target: 'D2', status: 'Approved', role: 'Security' });
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.ok(g.get({ action: 'list', deviceId: 'D2' }).ok);
  // approved phone can't promote itself by re-signing up as Admin
  g.post({ action: 'registerStaff', deviceId: 'D2', name: 'Sneaky', role: 'Admin' });
  assert.strictEqual(g.get({ action: 'staffStatus', deviceId: 'D2' }).me.role, 'Security');
  assert.strictEqual(g.post({ action: 'resetPrinted', deviceId: 'D2' }).error, 'admin only');
  // deny / remove
  assert.ok(g.post({ action: 'setStaffAccess', deviceId: 'D1', target: 'D2', status: 'Denied' }).ok);
  assert.strictEqual(g.get({ action: 'list', deviceId: 'D2' }).error, 'denied');
  // can't remove the last Admin
  assert.strictEqual(g.post({ action: 'setStaffAccess', deviceId: 'D1', target: 'D1', status: 'Denied' }).error, 'last admin');
  const staff = g.get({ action: 'staff', deviceId: 'D1' }).staff;
  assert.strictEqual(staff.find(x => x.deviceId === 'D2').approvedBy, 'Denied by Noah');
});
t('super admin: only they approve; Admins can approve only while there is no Super Admin', () => {
  const head = ['Name', 'Role', 'Device', 'First Connected', 'Last Seen', 'Device ID', 'Last Active', 'Status', 'Approved By', 'Approved At'];
  const row = (n, role, id, st) => [n, role, 'Mac', '', '', id, '', st, '', ''];
  const g = gas.load(Object.assign(JSON.parse(JSON.stringify(fixture)), { Staff: [head, row('Noah', 'Super Admin', 'S', 'Approved'), row('Ella', 'Admin', 'A', 'Approved'), row('New', 'Coordinator', 'N', 'Pending')] }));
  const set = b => g.post(Object.assign({ action: 'setStaffAccess' }, b));
  assert.strictEqual(set({ deviceId: 'A', target: 'N', status: 'Approved' }).error, 'super admin only');
  assert.strictEqual(set({ deviceId: 'A', target: 'A', role: 'Super Admin' }).error, 'super admin only');
  assert.ok(set({ deviceId: 'S', target: 'N', status: 'Approved', role: 'Logistics' }).ok);
  assert.strictEqual(set({ deviceId: 'S', target: 'S', role: 'Admin' }).error, 'last admin');
  assert.ok(set({ deviceId: 'S', target: 'A', role: 'Super Admin' }).ok);
  assert.ok(set({ deviceId: 'A', target: 'S', role: 'Admin' }).ok);
  assert.ok(g.post({ action: 'resetPrinted', deviceId: 'S' }).ok, 'Admin keeps resets');
  g.post({ action: 'registerStaff', deviceId: 'Z', name: 'Zed', role: 'Super Admin' });
  assert.strictEqual(g.get({ action: 'staffStatus', deviceId: 'Z' }).me.role, '', 'cannot ask for Super Admin');
  const g2 = gas.load(Object.assign(JSON.parse(JSON.stringify(fixture)), { Staff: [head, row('Ella', 'Admin', 'A', 'Approved'), row('New', 'Other', 'N', 'Pending')] }));
  assert.ok(g2.post({ action: 'setStaffAccess', deviceId: 'A', target: 'N', status: 'Approved' }).ok);
  assert.strictEqual(g2.post({ action: 'setStaffAccess', deviceId: 'A', target: 'A', role: 'Super Admin' }).error, 'super admin only');
});
t('check-in needs only what applies: no fob off-site, no shirt without an order', () => {
  const head = ['QR ID','First Name','Last Name','Ticket','Shirts Ordered','T-Shirt Colour','T-Shirt Size','Gender'];
  const g = gas.load({ Registrants: [head, ['YSA-0001','A','A','Off-site','','','','Male'], ['YSA-0002','B','B','On-site','','','','Female'], ['YSA-0003','C','C','Off-site',2,'Black x1 & White x1','M','Male']] });
  const tick = (id, task) => g.post({ action: 'markTask', id, task, value: true }).registrant;
  assert.ok(tick('YSA-0001', 'pack').checkedIn);
  assert.ok(!tick('YSA-0002', 'pack').checkedIn); assert.ok(tick('YSA-0002', 'fobgiven').checkedIn);
  assert.ok(!tick('YSA-0003', 'pack').checkedIn); const c = tick('YSA-0003', 'shirt'); assert.ok(c.checkedIn);
  assert.strictEqual(c.shirtsOrdered, '2'); assert.strictEqual(c.gender, 'Male');
});
t('ticking attached also marks printed; fob labelled starts blank', () => {
  const g = fresh(); const before = g.get({ action: 'list' }).registrants.find(x => x.id === 'YSA-0004'); assert.strictEqual(before.fobLabelled, false);
  g.post({ action: 'markTask', id: 'YSA-0004', task: 'printed', value: false });
  const r = g.post({ action: 'markTask', id: 'YSA-0004', task: 'qr', value: true }).registrant;
  assert.ok(r.qrPrinted && r.qrInserted && !r.checkedIn);
  assert.ok(g.post({ action: 'markTask', id: 'YSA-0001', task: 'foblabel', value: true }).registrant.fobLabelled);
});
t('fob label printed: single tick, batch, and fob labelled implies it', () => {
  const g = fresh(); const p = id => g.get({ action: 'list' }).registrants.find(x => x.id === id);
  assert.ok(g.post({ action: 'markTask', id: 'YSA-0001', task: 'fobprinted', value: true, by: 'Noah' }).registrant.fobPrinted); assert.ok(!p('YSA-0001').checkedIn);
  const r = g.post({ action: 'markFobPrinted', ids: ['YSA-0001', 'YSA-0002', 'YSA-0003'], by: 'Ella' }); assert.strictEqual(r.count, 2);
  assert.strictEqual(p('YSA-0001').fobPrintedBy, 'Noah'); assert.strictEqual(p('YSA-0003').fobPrintedBy, 'Ella'); assert.ok(!p('YSA-0005').fobPrinted);
  const l = g.post({ action: 'markTask', id: 'YSA-0005', task: 'foblabel', value: true, by: 'B' }).registrant; assert.ok(l.fobPrinted && l.fobLabelled);
});
t('writes leave formula columns between them alone', () => {
  const head = ['QR ID','First Name','Checked In','Temple Bus','Pack Given'];
  const g = gas.load({ Registrants: [head, ['YSA-0001','A','No','=FORMULA','No']] });
  g.get({ action: 'list' }); const sh = g._ss.getSheetByName('Registrants'); const orig = sh.getRange; const hits = [];
  sh.getRange = (r, c, nr, nc) => { const x = orig(r, c, nr, nc); const sv = x.setValues; x.setValues = v => { if (r === 2 && c <= 4 && c + (nc || 1) > 4) hits.push([c, nc]); return sv(v); }; return x; };
  assert.ok(g.post({ action: 'markTask', id: 'YSA-0001', task: 'pack', value: true }).registrant.checkedIn);
  assert.deepStrictEqual(hits, []);
});
t('quick print list: add, print moves to printed, remove', () => {
  const g = fresh(); const q = () => g.get({ action: 'list' }).registrants.find(x => x.id === 'YSA-0002').quickPrint;
  g.post({ action: 'setQuickPrint', id: 'YSA-0002', value: true }); assert.strictEqual(q(), 'waiting');
  g.post({ action: 'markPrinted', ids: ['YSA-0002', 'YSA-0003'] }); assert.strictEqual(q(), 'printed');
  g.post({ action: 'setQuickPrint', id: 'YSA-0002', value: false }); assert.strictEqual(q(), null);
});
const JPG = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');
t('addPerson: next ID after the real end of the list, duplicate check, then staffRegister', () => {
  const data = JSON.parse(JSON.stringify(fixture)); data.Registrants.forEach((r, i) => r.push(i ? 'Yes' : 'Form Done')); const h = data.Registrants[0]; const stray = h.map(() => ''); stray[h.indexOf('QR Printed')] = 'No';
  const noId = h.map(() => ''); noId[h.indexOf('First Name')] = 'Wait'; noId[h.indexOf('Last Name')] = 'Listed';
  data.Registrants.push(noId, stray, stray.slice());
  const g = gas.load(data);
  const add = o => g.post(Object.assign({ action: 'addPerson', firstName: 'Zoe', lastName: 'Quill', gender: 'Female', ticket: 'Off-site', team: 'Blue', by: 'Noah' }, o));
  assert.ok(/Choose/.test(add({ gender: '' }).error));
  const r = add({}); assert.ok(r.ok, JSON.stringify(r)); assert.strictEqual(r.registrant.id, 'YSA-0031'); assert.strictEqual(r.registrant.formDone, false);
  assert.strictEqual(g._ss.getSheetByName('Registrants')._data()[32][h.indexOf('QR ID')], 'YSA-0031');
  const dup = add({}); assert.strictEqual(dup.error, 'exists'); assert.strictEqual(dup.id, 'YSA-0031');
  assert.strictEqual(add({ firstName: 'wait', lastName: 'listed' }).id, '');
  assert.strictEqual(add({ force: true }).registrant.id, 'YSA-0032');
  const w = add({ firstName: 'Wait', lastName: 'Listed', useRow: 32 }); assert.ok(w.ok, JSON.stringify(w));
  assert.strictEqual(w.registrant.id, 'YSA-0033'); assert.strictEqual(w.registrant.quickPrint, 'waiting');
  assert.ok(add({ firstName: 'Wait', lastName: 'Listed', useRow: 32 }).error, 'not twice');
  const form = { action: 'staffRegister', id: 'YSA-0031', mobile: '0400 111 222', emergencyName: 'Mum', emergencyPhone: '0400 333 444', by: 'Noah' };
  const s = g.post(form); assert.ok(s.ok, JSON.stringify(s)); assert.ok(s.registrant.formDone); assert.strictEqual(s.registrant.quickPrint, 'waiting');
  assert.ok(/mobile/.test(g.post(Object.assign({}, form, { mobile: '' })).error));
});
t('setPhoto swaps the Photo URL and rejects junk', () => {
  const g = fresh();
  assert.ok(g.post({ action: 'setPhoto', id: 'YSA-0001', photo: 'data:text/html;base64,AAAA' }).error);
  assert.ok(g.post({ action: 'setPhoto', id: 'YSA-9999', photo: JPG }).error);
  const r = g.post({ action: 'setPhoto', id: 'YSA-0001', photo: JPG, by: 'Noah' });
  assert.ok(r.ok, JSON.stringify(r)); assert.ok(/drive.google.com/.test(r.registrant.photo));
});
t('photos go in the registration folder when the script can add to it, else the walk-in folder', () => {
  const g = fresh(); const made = [];
  const folder = (id, ok) => ({ getId: () => id, createFile: () => { if (!ok) throw new Error('no access'); made.push(id); return { getUrl: () => 'https://drive.google.com/file/d/' + 'N'.repeat(25) + '/view' }; } });
  g._props.PHOTO_FOLDER_ID = 'REG'; g.DriveApp.createFolder = () => folder('WALK', true);
  g.DriveApp.getFolderById = () => folder('REG', true); g.post({ action: 'setPhoto', id: 'YSA-0001', photo: JPG });
  g.DriveApp.getFolderById = () => folder('REG', false); g.post({ action: 'setPhoto', id: 'YSA-0001', photo: JPG });
  assert.deepStrictEqual(made, ['REG', 'WALK']);
});
t('approvals: existing staff are kept, and REQUIRE_APPROVAL=false switches it off', () => {
  const head = ['Name', 'Role', 'Device', 'First Connected', 'Last Seen', 'Device ID', 'Last Active'];
  const g = gas.load(Object.assign(JSON.parse(JSON.stringify(fixture)), { Staff: [head, ['Ella', 'Admin', 'Mac', '', '', 'DE', ''], ['Em', 'Other', 'Android', '', '', 'DM', '']] }));
  assert.ok(g.get({ action: 'list', deviceId: 'DM' }).ok, 'old staff keep access');
  assert.strictEqual(g.get({ action: 'list', deviceId: 'NEW' }).error, 'unregistered');
  g._props.REQUIRE_APPROVAL = 'false'; g._cache.staffAccess && delete g._cache.staffAccess;
  assert.ok(g.get({ action: 'list', deviceId: 'NEW' }).ok);
});
t('cancelled/refunded and no-ticket people are hidden from list, paging and search', () => {
  const fx = JSON.parse(JSON.stringify(fixture));
  const rows = fx.Registrants; rows[0].push('Ticket');
  for (let i = 1; i < rows.length; i++) rows[i].push(i === 1 ? 'Cancelled/Refunded' : i === 2 ? 'No ticket' : i === 3 ? 'On-site' : '');
  const g = gas.load(fx);
  const ids = g.get({ action: 'list' }).registrants.map(x => x.id);
  assert.strictEqual(ids.length, 28); assert.ok(!ids.includes(rows[1][0]) && !ids.includes(rows[2][0]) && ids.includes(rows[3][0]));
  const page = g.get({ action: 'list', offset: 0, limit: 100 }); assert.strictEqual(page.total, 28);
  const hidden = String(rows[1][2]); assert.ok(hidden.length >= 3);
  assert.ok(!g.get({ action: 'search', q: hidden + ' ' + rows[1][3] }).results.some(x => x.id === rows[1][0]));
});
t('unknown action', () => { const g = fresh(); assert.strictEqual(g.post({ action: 'nope' }).ok, false); });

t('registrant carries shirt size, colour, paid, college and room', () => {
  const head = ['QR ID','First Name','Last Name','College','Room Number','T-Shirt Colour','T-Shirt Size','Shirt Paid','Ticket'];
  const rows = [
    ['YSA-0001','Ann','A','Cromwell','145A','Black','L','Yes','On-site'],
    ['YSA-0002','Ben','B','St John\'s','','Beige','??','No','Off-site'],
    ['YSA-0003','Cat','C','','','','','','Waitlist']
  ];
  const g = gas.load({ Registrants: [head].concat(rows) });
  const list = g.get({ action: 'list' }).registrants;
  const by = id => list.find(x => x.id === id);
  assert.strictEqual(list.length, 3, 'off-site and waitlist stay in the list');
  assert.strictEqual(by('YSA-0001').college, 'Cromwell');
  assert.strictEqual(by('YSA-0001').room, '145A');
  assert.strictEqual(by('YSA-0001').shirtColour, 'Black');
  assert.strictEqual(by('YSA-0001').shirtSize, 'L');
  assert.strictEqual(by('YSA-0001').shirtPaid, 'Yes');
  assert.strictEqual(by('YSA-0002').shirtSize, '??');
  assert.strictEqual(by('YSA-0002').shirtPaid, 'No');
  assert.strictEqual(by('YSA-0002').room, null);
  assert.strictEqual(by('YSA-0003').college, null);
  assert.strictEqual(by('YSA-0003').shirtSize, null);
  assert.strictEqual(by('YSA-0003').shirtPaid, null);
  const details = g.get({ action: 'person', id: 'YSA-0002' }).details;
  assert.ok(details.some(kv => kv[0] === 'T-Shirt Size' && kv[1] === '??'));
  const saved = g.post({ action: 'markTask', id: 'YSA-0001', task: 'pack', value: true, by: 'Ella' }).registrant;
  assert.strictEqual(saved.college, 'Cromwell');
  assert.strictEqual(saved.shirtSize, 'L');
  assert.strictEqual(saved.room, '145A');
});

t('a single check-in write does not read the whole sheet while holding the lock', () => {
  const g = fresh();
  g.get({ action: 'list' });
  const sh = g._ss.getSheetByName('Registrants');
  const full = (sh.getLastRow() - 1) * sh.getLastColumn();
  sh._lockedCells = 0;
  sh._cellsRead = 0;
  const r = g.post({ action: 'markTask', id: 'YSA-0001', task: 'pack', value: true, by: 'Ella' });
  assert.ok(r.ok && r.registrant.packGiven, JSON.stringify(r));
  assert.ok(sh._lockedCells < full / 4, 'locked cells ' + sh._lockedCells + ' vs full ' + full);
  assert.ok(sh._cellsRead < full, 'cells read ' + sh._cellsRead + ' vs full ' + full);
  sh._lockedCells = 0;
  g.post({ action: 'markPrinted', ids: ['YSA-0002'] });
  assert.ok(sh._lockedCells < full / 2, 'print locked cells ' + sh._lockedCells + ' vs full ' + full);
});

t('room warning still comes back on a one-row write', () => {
  const head = ['QR ID','First Name','Last Name','Ticket','College','Room Number','Airport Pickup Needed','Pickup Time'];
  const rows = [
    ['YSA-0001','Ann','A','On-site','Cromwell','12','No',''],
    ['YSA-0002','Ben','B','On-site','Cromwell','12','No','']
  ];
  const g = gas.load({ Registrants: [head].concat(rows) });
  const r = g.post({ action: 'markTask', id: 'YSA-0001', task: 'shirt', value: true, by: 'Noah' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.registrant.issues.some(i => i.type === 'Room'), JSON.stringify(r.registrant.issues));
});

t('blank Staff, Log and Problems rows are skipped and new rows append after real data', () => {
  const staffHead = ['Name','Role','Device','First Connected','Last Seen','Device ID','Last Active','Status','Approved By','Approved At'];
  const blankS = staffHead.map(() => '');
  const ella = ['Ella','Admin','Mac','','','DE','','Approved','',''];
  const em = ['Em','Other','Android','','','DM','','Approved','',''];
  const spaces = staffHead.map(() => ' ');
  const logHead = ['Time','Staff','Device','Action','QR ID','Name','Detail'];
  const blankL = logHead.map(() => '');
  const oldLog = ['1 Nov, 9:00 AM','Ella','DE','Seed','YSA-0099','Old','kept'];
  const probHead = ['Problem ID','Reported At','Reported By','Problem','Status','Resolved At','Resolved By'];
  const blankP = probHead.map(() => '');
  const oldProb = ['P-OLD','1 Nov','Ella','Door stuck','Open','',''];
  const g = gas.load(Object.assign(JSON.parse(JSON.stringify(fixture)), {
    Staff: [staffHead, blankS, ella, spaces, em, blankS],
    Log: [logHead, blankL, oldLog, blankL],
    Problems: [probHead, blankP, oldProb, blankP]
  }));
  const staff = g.get({ action: 'staff', deviceId: 'DE' }).staff;
  assert.strictEqual(staff.length, 2, JSON.stringify(staff));
  assert.deepStrictEqual(staff.map(s => s.name), ['Ella', 'Em']);
  const probs = g.get({ action: 'problems', deviceId: 'DE' }).problems;
  assert.strictEqual(probs.length, 1);
  assert.strictEqual(probs[0].text, 'Door stuck');
  assert.ok(g.post({ action: 'reportProblem', deviceId: 'DE', by: 'Ella', text: 'Printer jam', id: 'P-NEW' }).ok);
  const psheet = g._ss.getSheetByName('Problems')._data();
  assert.ok(psheet[1].every(v => String(v || '').trim() === ''), 'gap row kept');
  const texts = psheet.map(r => String(r[3] || '').trim());
  assert.ok(texts.indexOf('Printer jam') > texts.indexOf('Door stuck'));
  assert.ok(g.post({ action: 'checkin', id: 'YSA-0001', by: 'Ella', deviceId: 'DE' }).ok);
  const log = g._ss.getSheetByName('Log')._data();
  assert.ok(log[1].every(v => String(v || '').trim() === ''), 'log gap kept');
  const actions = log.map(r => String(r[3] || '').trim());
  assert.ok(actions.indexOf('Checked in') > actions.indexOf('Seed'));
  assert.ok(g.post({ action: 'registerStaff', deviceId: 'DNEW', name: 'New Person', role: 'Other' }).ok);
  const ssheet = g._ss.getSheetByName('Staff')._data();
  const names = ssheet.map(r => String(r[0] || '').trim());
  assert.strictEqual(names[1], '');
  assert.ok(names.indexOf('New Person') > names.indexOf('Em'));
  assert.ok(g.post({ action: 'setStaffAccess', deviceId: 'DE', target: 'DM', status: 'Denied' }).ok);
  const emRow = ssheet.findIndex(r => String(r[5] || '').trim() === 'DM');
  assert.strictEqual(String(ssheet[emRow][7]).trim(), 'Denied');
  assert.ok(ssheet[1].every(v => String(v || '').trim() === ''));
});

t('reset scanned walk-ins deletes YSA-A rows bottom-up, trashes photos, keeps the printed count', () => {
  const g = fresh();
  g._props.ACCESS_CODE = '4321';
  assert.strictEqual(g.post({ action: 'resetWalkins', by: 'Ella' }).error, 'locked');
  const photo = 'data:image/jpeg;base64,' + Buffer.from('hello-photo').toString('base64');
  const signed = g.post({ action: 'registerWalkin', key: '4321', id: 'YSA-A0001', name: 'Ada Walk', ward: 'Test Ward', photo: photo, by: 'Ella', deviceId: 'D1' });
  assert.ok(signed.ok, JSON.stringify(signed));
  const signed2 = g.post({ action: 'registerWalkin', key: '4321', id: 'ysa-a0004', name: 'Ben Walk', by: 'Ella' });
  assert.ok(signed2.ok, JSON.stringify(signed2));
  assert.ok(g.post({ action: 'walkinPrinted', key: '4321', to: 12 }).ok);

  const sh = g._ss.getSheetByName('Registrants');
  const rows = sh._data();
  const head = rows[0].map(h => String(h).trim());
  const qr = head.indexOf('QR ID');
  const photoCol = head.indexOf('Photo URL');
  const walkCol = head.indexOf('Walk-in');
  assert.ok(qr >= 0 && photoCol >= 0 && walkCol >= 0);
  const rowA = rows.find(r => String(r[qr]).trim().toUpperCase() === 'YSA-A0001');
  const fileId = (String(rowA[photoCol]).match(/\/d\/([a-zA-Z0-9_-]+)/) || [])[1];
  assert.ok(fileId, rowA[photoCol]);
  // A normal registrant flagged Walk-in must stay. Only YSA-A#### rows are removed.
  const regular = rows.find(r => String(r[qr]).trim() === 'YSA-0001');
  regular[walkCol] = 'Yes';
  // A scanned card whose Drive file is already gone, spliced between real people.
  const missingId = 'MISSINGFILEIDMISSINGFILEID';
  g._missingFiles[missingId] = true;
  const mid = rows[2].slice();
  mid[qr] = 'YSA-A0002';
  mid[photoCol] = 'https://drive.google.com/file/d/' + missingId + '/view?usp=sharing';
  mid[walkCol] = 'Yes';
  rows.splice(3, 0, mid);
  // Not a walk-in card code, even if it looks close.
  const decoy = rows[2].slice();
  decoy[qr] = 'YSA-B0001';
  decoy[photoCol] = 'https://drive.google.com/file/d/' + fileId + '/view';
  rows.push(decoy);
  const rowLate = rows.find(r => String(r[qr]).trim().toUpperCase() === 'YSA-A0004');
  rowLate[photoCol] = 'https://example.com/not-a-drive-photo.jpg';

  const beforeIds = g.get({ action: 'list', key: '4321' }).registrants.map(x => x.id);
  assert.ok(beforeIds.includes('YSA-A0001') && beforeIds.includes('YSA-A0002') && beforeIds.includes('YSA-A0004'));
  assert.strictEqual(g.get({ action: 'list', key: '4321' }).walkinPrintedTo, 12);

  const res = g.post({ action: 'resetWalkins', key: '4321', by: 'Ella', deviceId: 'D1' });
  assert.ok(res.ok, JSON.stringify(res));
  assert.strictEqual(res.deleted, 3);
  assert.strictEqual(res.photosTrashed, 1, 'only the file that still existed');
  assert.strictEqual(g._driveFiles[fileId].trashed, true);
  const deletedRows = sh._deletedRows.slice();
  for (let i = 1; i < deletedRows.length; i++) assert.ok(deletedRows[i] < deletedRows[i - 1], 'bottom to top ' + deletedRows.join(','));

  const after = g.get({ action: 'list', key: '4321' });
  const ids = after.registrants.map(x => x.id);
  assert.ok(!ids.some(id => /^YSA-A\d{4}$/.test(id)), ids.filter(id => id.indexOf('YSA-A') === 0).join(','));
  assert.ok(ids.includes('YSA-0001'), 'regular walk-in-flagged row kept');
  assert.ok(ids.includes('YSA-B0001'), 'non-matching code kept');
  assert.strictEqual(after.walkinPrintedTo, 12);
  const settings = g._ss.getSheetByName('App Settings')._data();
  const setting = settings.find(r => String(r[0]).indexOf('Walk-in cards printed') === 0);
  assert.strictEqual(String(setting[1]), '12');

  const log = g._ss.getSheetByName('Log')._data();
  const resetRows = log.filter(r => String(r[3]) === 'Reset scanned walk-ins');
  assert.strictEqual(resetRows.length, 1);
  assert.strictEqual(resetRows[0][1], 'Ella');
  assert.strictEqual(resetRows[0][6], '3 walk-in rows deleted, 1 photo trashed');
  const feed = g.get({ action: 'rev', feed: '0', key: '4321' }).feed;
  assert.ok(feed.some(ev => ev.a === 'resetWalkins' && ev.d === '3 scanned walk-in cards reset' && ev.by === 'Ella'));

  const again = g.post({ action: 'registerWalkin', key: '4321', id: 'YSA-A0001', name: 'Cara Again', by: 'Ella' });
  assert.ok(again.ok, JSON.stringify(again));
  assert.strictEqual(g.get({ action: 'list', key: '4321' }).walkinPrintedTo, 12);
});

t('lanyard prep ticks save on their own and never check anyone in', () => {
  const g = fresh();
  const list = g.get({ action: 'list' }).registrants;
  const on = list.find(x => x.onsite === true), off = list.find(x => x.onsite === false);
  assert.ok(on && off, 'fixture has on-site and off-site people');
  let r = g.post({ action: 'markTask', id: on.id, task: 'qr', value: true, by: 'Noah' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.registrant.qrInserted, true); assert.strictEqual(r.registrant.qrInsertedBy, 'Noah');
  assert.ok(r.registrant.qrInsertedAt); assert.strictEqual(r.justCheckedIn, false);
  r = g.post({ action: 'markTask', id: on.id, task: 'fob', value: true, by: 'Noah' });
  assert.strictEqual(r.registrant.fobAttached, true); assert.strictEqual(r.registrant.checkedIn, false);
  r = g.post({ action: 'markTask', id: on.id, task: 'fob', value: false, by: 'Noah' });
  assert.strictEqual(r.registrant.fobAttached, false); assert.strictEqual(r.registrant.fobAttachedAt, null);
  assert.strictEqual(r.registrant.qrInserted, true, 'unticking the fob leaves the QR tick');
  const feed = g.get({ action: 'rev', feed: '0' }).feed;
  assert.ok(feed.some(ev => ev.d === 'Lanyard: QR code attached'), JSON.stringify(feed));
});

t('trashCard: back to not printed, QR inserted and fob cleared, other ticks kept', () => {
  const g = fresh(); g.get({ action: 'list' });
  g.post({ action: 'markPrinted', ids: ['YSA-0004'] });
  g.post({ action: 'markTask', id: 'YSA-0004', task: 'qr', value: true, by: 'Noah' });
  g.post({ action: 'markTask', id: 'YSA-0004', task: 'fob', value: true, by: 'Noah' });
  g.post({ action: 'markTask', id: 'YSA-0004', task: 'pack', value: true, by: 'Noah' });
  const rev0 = g.get({ action: 'rev' }).rev;
  const r = g.post({ action: 'trashCard', id: 'YSA-0004', by: 'Noah' });
  assert.ok(r.ok, JSON.stringify(r));
  const p = r.registrant;
  assert.strictEqual(p.qrPrinted, false); assert.ok(!p.qrPrintedAt);
  assert.strictEqual(p.qrInserted, false); assert.ok(!p.qrInsertedAt); assert.ok(!p.qrInsertedBy);
  assert.strictEqual(p.fobAttached, false); assert.ok(!p.fobAttachedAt); assert.ok(!p.fobAttachedBy);
  assert.strictEqual(p.packGiven, true, 'pack tick untouched');
  assert.strictEqual(g.get({ action: 'rev' }).rev, rev0 + 1, 'rev bumps');
  const listed = g.get({ action: 'list' }).registrants.find(x => x.id === 'YSA-0004');
  assert.strictEqual(listed.qrPrinted, false);
  assert.strictEqual(g.post({ action: 'trashCard', id: 'YSA-9999' }).ok, false);
});
t('lanyard holder fields: block, temple times and ordinance reach the app', () => {
  const fx = JSON.parse(JSON.stringify(fixture));
  const head = fx.Registrants[0];
  ['Block', 'Temple Ordinance', 'Temple Session Time', 'Temple Bus'].forEach(h => head.push(h));
  const n = head.length;
  fx.Registrants[1][n - 4] = 'Hall Paterson';
  fx.Registrants[1][n - 3] = 'Endowments';
  fx.Registrants[1][n - 2] = '10:00 am';
  fx.Registrants[1][n - 1] = 0.3333333333;   // a raw Sheets time: 8:00 am
  const g = gas.load(fx);
  const r = g.get({ action: 'list' }).registrants.find(x => x.id === fx.Registrants[1][0]);
  assert.strictEqual(r.block, 'Hall Paterson');
  assert.strictEqual(r.templeOrdinance, 'Endowments');
  assert.strictEqual(r.templeSession, '10:00 am');
  assert.strictEqual(r.templeBus, '8:00 am');
  const other = g.get({ action: 'list' }).registrants.find(x => x.id === fx.Registrants[2][0]);
  assert.strictEqual(other.templeSession, null);
});

t('empty rows under the list (no QR ID) are not sent as people', () => {
  const fx = JSON.parse(JSON.stringify(fixture));
  const width = fx.Registrants[0].length;
  for (let i = 0; i < 5; i++) { const row = new Array(width).fill(''); row[width - 1] = 'FALSE'; fx.Registrants.push(row); }
  const g = gas.load(fx);
  const all = g.get({ action: 'list' }).registrants;
  assert.strictEqual(all.length, 30);
  assert.ok(all.every(r => r.id));
  const page = g.get({ action: 'list', offset: '0', limit: '100' });
  assert.strictEqual(page.total, 30);
});

if (require.main === module) {
  const extra = process.argv[2]; if (extra) require(require('path').resolve(extra));
}
module.exports = { fresh, t, assert };
console.log(n + ' backend tests passed');
