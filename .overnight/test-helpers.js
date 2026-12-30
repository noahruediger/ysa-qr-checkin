// node .overnight/test-helpers.js — the Helpers tab, against the local Apps Script mock.
'use strict';
const assert = require('assert'); const gas = require('./gas-mock');
const H = ['First Name', 'Last Name', 'Tag', 'College', 'Block', 'Level', 'Room Number', 'Key', 'Fob Given', 'Check'];
const g = gas.load({ Registrants: [['QR ID', 'First Name', 'Last Name'], ['YSA-0001', 'A', 'B']], Helpers: [H,
  ['Pat & Lee', 'Doe', 'Medical', 'Cromwell', 'Lockley', 'Mid', 179, 'Master key', false, ''], ['Pat & Lee', 'Doe', 'Couple', 'Cromwell', 'Steele Craik', 'House', '220', 'Room fob', false, ''], ['', '', '', '', '', '', '', '', false, '']] });
g._props.REQUIRE_APPROVAL = 'false';
const tab = () => g._ss.getSheetByName('Helpers')._data();
let l = g.get({ action: 'helpers' }); if (!l.ok) console.log(l); assert.ok(l.ok); assert.strictEqual(l.helpers.length, 2);   // same couple, two rooms, two lines
const b = l.helpers[1]; assert.strictEqual(b.room, '220'); assert.strictEqual(b.given, false);
let r = g.post({ action: 'helperFob', helper: b.k, value: true, by: 'Zed', deviceId: 'd' }); assert.ok(r.ok);
assert.deepStrictEqual(r.helpers.map(h => h.given), [false, true]); assert.strictEqual(tab()[1][8], false); assert.strictEqual(tab()[2][8], true);
g.post({ action: 'helperFob', helper: b.k, value: true }); assert.strictEqual(tab()[2][8], true);   // sent twice is fine
[tab()[1], tab()[2]] = [tab()[2], tab()[1]];
r = g.post({ action: 'helperFob', helper: b.k, value: false }); assert.strictEqual(r.helpers.filter(h => h.given).length, 0);   // still right after sorting
assert.strictEqual(g.post({ action: 'helperFob', helper: 'nobody', value: true }).ok, false);
const log = g._ss.getSheetByName('Log')._data(); assert.ok(log.some(x => x[3] === 'Helper fob' && x[5] === 'Pat & Lee Doe (Steele Craik 220)' && x[6] === 'Fob given'));
g._props.ACCESS_CODE = 's'; assert.strictEqual(g.get({ action: 'helpers' }).error, 'locked');
console.log('helpers tests passed');
