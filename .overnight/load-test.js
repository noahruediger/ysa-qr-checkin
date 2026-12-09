#!/usr/bin/env node
/**
 * Six-phone check-in load test.
 *
 * NEVER call the live master sheet or its web app. Real convention data lives there
 * (spreadsheet 1SZ-PeVBimGUhiblZxMYUsOspmaehhv1MtRw0WxBy-GU). The test Apps Script
 * /exec URL is not in this repo, so this script does not use the network at all.
 * It drives the real .gs files on an in-memory sheet the size of Registrants
 * (1,063 rows x 67 columns) and then replays those calls on a clock.
 *
 * The clock is a model of Apps Script round-trips, not a stopwatch on Google's
 * servers (we must not hit the master, and we cannot reach the test deployment
 * from here). Each SpreadsheetApp / PropertiesService / CacheService call costs:
 *
 *   read     80ms + 0.035ms per cell     (~2.6s for the full 71,221-cell grid,
 *                                         ~80ms for one row)
 *   write    160ms for one cell, or 140ms + 0.01ms per cell for a batch
 *   format   60ms                          (setNumberFormat on a stamp)
 *   append   220ms
 *   prop     90ms                          (Script Properties get or set)
 *   cache    15ms
 *   lock     25ms added while the script lock is held
 *
 * Those rates sit in the range published for Apps Script: a getValues of a few
 * tens of thousands of cells is on the order of 1–3 seconds, and each setValue
 * is its own round-trip around 100–200ms. Service time is then jittered ±10%
 * so a queue forms the way it would on a shared backend. The script lock is
 * exclusive. tryLock waits up to 20 seconds, then the call returns "busy".
 * Each phone sends one write at a time and retries with the app's backoff
 * (2s, 4s, 8s … capped at 60s). A response that would take over 45 seconds
 * is the app's fetch timeout: the phone retries, and the original run still
 * finishes (a duplicate execution of an idempotent write).
 *
 * One "check-in" on the old app is three writes: markTask pack, markTask shirt,
 * then checkin. The new app skips that extra checkin write, because the shirt
 * or pack tick already sets Checked In when both are Yes. Arrivals run for 3 minutes,
 * one check-in per phone every 4 seconds (±0.5s), all six starting together,
 * plus three moments when all six hit YSA-0042 at once.
 *
 * Usage (from the repo root):  node .overnight/load-test.js
 * Compares main (before the lock change) with the working tree (after).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const gas = require('./gas-mock');

const MASTER_SHEET_ID = '1SZ-PeVBimGUhiblZxMYUsOspmaehhv1MtRw0WxBy-GU';
if (process.argv.join(' ').indexOf(MASTER_SHEET_ID) !== -1) {
  console.error('Refusing to run: the master spreadsheet id was passed. This test must not touch live convention data.');
  process.exit(1);
}

const PHONES = 6;
const ARRIVAL_MS = 3 * 60 * 1000;
const INTERVAL_MS = 4000;
const JITTER_MS = 500;
const LOCK_WAIT_MS = 20000;
const CLIENT_TIMEOUT_MS = 45000;
const DRAIN_CAP_MS = 15 * 60 * 1000;
const CLASH_ID = 'YSA-0042';
const CLASH_AT = [45000, 90000, 135000];
const ROWS = 1063;
const SEED = 20261231;

const HEADERS = [
  'QR ID', 'First Name', 'Last Name', 'Ticket', 'Flag', 'Flag Note', 'Form Done', 'Preferred Name', 'Email', 'Phone',
  'LDS Member', 'Ward', 'Stake', 'Bishop / Branch President', 'Emergency Contact Name', 'Emergency Contact Relationship',
  'Emergency Contact Mobile', 'On-site / Off-site', 'Requested Roommates', 'College', 'Room Number', 'Arrival Day/Time',
  'Arrival (tidy)', 'Airport Pickup Needed', 'Pickup Time', 'Return Airport Transport Needed', 'Shirts Ordered',
  'T-Shirt Colour', 'T-Shirt Size', 'Shirt Paid', 'Dietary Restrictions', 'Dietary Detail', 'Dietary (tidy)', 'Allergies',
  'Allergy Detail', 'Allergy (tidy)', 'Medical / Disability Notes', 'Other Needs for Convenors',
  'Interested in Temple Ordinances', 'Brisbane Temple Worker', 'Temple Ordinance', 'Temple Priority', 'Temple Session Time',
  'Temple Bus', 'Gender', 'DOB', 'Registration Timestamp', 'Team', 'QR Printed', 'QR Printed At', 'Checked In',
  'Checked In At', 'Lost', 'Lost At', 'Activity Bookings', 'Photo URL', 'Picked Up', 'Picked Up At', 'Pack Given',
  'Pack Given At', 'Shirt Given', 'Shirt Given At', 'Checked In By', 'Lost By', 'Pack Given By', 'Shirt Given By',
  'Picked Up By'
];
if (HEADERS.length !== 67) throw new Error('header count ' + HEADERS.length);

function padId(n) { return 'YSA-' + ('0000' + n).slice(-4); }

function bigSheet() {
  const col = {};
  HEADERS.forEach((h, i) => { col[h] = i; });
  const rows = [HEADERS];
  for (let i = 1; i <= ROWS; i++) {
    const row = HEADERS.map(() => '');
    row[col['QR ID']] = padId(i);
    row[col['First Name']] = 'Person';
    row[col['Last Name']] = String(i);
    row[col['Ticket']] = i % 47 === 0 ? 'Cancelled/Refunded' : (i % 17 === 0 ? 'Off-site' : (i % 19 === 0 ? 'Waitlist' : 'On-site'));
    row[col['College']] = i % 3 === 0 ? "St John's" : (i % 3 === 1 ? 'Cromwell' : "Women's");
    row[col['Room Number']] = String((i % 350) + 1);
    row[col['T-Shirt Colour']] = i % 11 === 0 ? '' : 'Black';
    row[col['T-Shirt Size']] = i % 13 === 0 ? '??' : 'L';
    row[col['Shirt Paid']] = i % 11 === 0 ? '' : (i % 29 === 0 ? 'No' : 'Yes');
    row[col['Checked In']] = 'No';
    row[col['Pack Given']] = 'No';
    row[col['Shirt Given']] = 'No';
    row[col['QR Printed']] = 'Yes';
    rows.push(row);
  }
  return { Registrants: rows };
}

function opMs(op) {
  const cells = op.cells || 0;
  if (op.kind === 'read') return 80 + cells * 0.035;
  if (op.kind === 'write') return cells <= 1 ? 160 : 140 + cells * 0.01;
  if (op.kind === 'format') return 60;
  if (op.kind === 'append') return 220;
  if (op.kind === 'prop') return 90;
  if (op.kind === 'cache') return 15;
  return 30;
}

function phasesOf(trace) {
  let pre = 0;
  let lock = 0;
  trace.forEach(op => {
    const ms = opMs(op);
    if (op.locked) lock += ms;
    else pre += ms;
  });
  if (lock > 0) lock += 25;
  return { pre: pre, lock: lock };
}

function capture(scriptDir) {
  const g = gas.load(bigSheet(), null, { scriptDir: scriptDir });
  g.post({ action: 'markTask', id: 'YSA-0002', task: 'pack', value: true, by: 'Warm' });
  const traces = {};
  function grab(name, fn) {
    g._ss._lockState.trace = [];
    const res = fn();
    if (!res || res.ok === false) throw new Error(name + ' failed: ' + JSON.stringify(res));
    traces[name] = g._ss._lockState.trace.slice();
    g._ss._lockState.trace = null;
  }
  grab('pack', () => g.post({ action: 'markTask', id: 'YSA-0010', task: 'pack', value: true, by: 'A', deviceId: 'P1' }));
  grab('shirt', () => g.post({ action: 'markTask', id: 'YSA-0010', task: 'shirt', value: true, by: 'A', deviceId: 'P1' }));
  grab('checkin', () => g.post({ action: 'checkin', id: 'YSA-0010', by: 'A', deviceId: 'P1' }));
  return traces;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function pct(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

function fmt(ms) {
  if (ms == null) return 'n/a';
  if (ms < 1000) return Math.round(ms) + 'ms';
  return (ms / 1000).toFixed(2) + 's';
}

function summariseTrace(trace) {
  const ph = phasesOf(trace);
  const counts = {};
  trace.forEach(op => {
    const k = (op.locked ? 'locked ' : 'free ') + op.kind;
    counts[k] = (counts[k] || 0) + 1;
  });
  const cells = trace.filter(op => op.kind === 'read').reduce((s, op) => s + (op.locked ? op.cells : 0), 0);
  return { pre: ph.pre, lock: ph.lock, lockedReadCells: cells, counts: counts };
}

function simulate(traces, seed, kinds) {
  kinds = kinds || ['pack', 'shirt', 'checkin'];
  const rng = mulberry32(seed);
  const base = {};
  Object.keys(traces).forEach(k => { base[k] = phasesOf(traces[k]); });
  function jittered(kind) {
    const f = 0.9 + rng() * 0.2;
    return { pre: base[kind].pre * f, lock: base[kind].lock * f };
  }

  let now = 0;
  let lockFreeAt = 0;
  const events = [];
  function at(t, fn) { events.push({ t: t, fn: fn }); }

  const phones = [];
  for (let i = 0; i < PHONES; i++) {
    phones.push({ i: i, queue: [], inflight: null, seq: 1 });
  }
  const people = {};
  function person(id) {
    if (!people[id]) people[id] = { pack: false, shirt: false, checkedIn: false };
    return people[id];
  }
  function applyJob(job) {
    const p = person(job.personId);
    if (job.kind === 'pack') p.pack = true;
    else if (job.kind === 'shirt') p.shirt = true;
    else if (job.kind === 'checkin') p.checkedIn = true;
    if (p.pack && p.shirt) p.checkedIn = true;
    job.serverRuns += 1;
  }

  const stats = {
    ok: 0, busy: 0, clientTimeouts: 0, duplicateRuns: 0,
    waits: [], services: [], requestMs: [], checkinMs: [],
    maxQueue: 0, groups: 0, groupsDone: 0
  };

  function queueDepth() {
    return phones.reduce((s, ph) => s + ph.queue.length + (ph.inflight ? 1 : 0), 0);
  }

  function backoff(tries) {
    return Math.min(60000, 2000 * Math.pow(2, Math.min(tries - 1, 5)));
  }

  function nextReady(phone, t) {
    let best = null;
    phone.queue.forEach(job => {
      if (job.nextTry > t) return;
      if (!best || job.seq < best.seq) best = job;
    });
    return best;
  }

  function groupComplete(group) {
    for (let i = 0; i < kinds.length; i++) if (!group.done[kinds[i]]) return false;
    return true;
  }

  function enqueueCheckin(phone, personId, t) {
    const done = {};
    kinds.forEach(kind => { done[kind] = false; });
    const group = { t0: t, done: done, reported: false };
    stats.groups += 1;
    kinds.forEach(kind => {
      phone.queue.push({
        kind: kind, personId: personId, seq: phone.seq++, nextTry: 0, tries: 0,
        serverRuns: 0, group: group, enqueuedAt: t
      });
    });
    stats.maxQueue = Math.max(stats.maxQueue, queueDepth());
    at(t, () => pump(phone));
  }

  function finishGroup(group, t) {
    if (group.reported) return;
    if (groupComplete(group)) {
      group.reported = true;
      stats.groupsDone += 1;
      stats.checkinMs.push(t - group.t0);
    }
  }

  function pump(phone) {
    if (phone.inflight) return;
    const job = nextReady(phone, now);
    if (!job) {
      const waiting = phone.queue.filter(j => j.nextTry > now).sort((a, b) => a.nextTry - b.nextTry)[0];
      if (waiting) at(waiting.nextTry, () => pump(phone));
      return;
    }
    phone.inflight = job;
    const started = now;
    const phases = jittered(job.kind);
    const ready = started + phases.pre;
    let res;
    if (lockFreeAt <= ready) {
      lockFreeAt = ready + phases.lock;
      res = { ok: true, done: lockFreeAt, wait: 0, service: phases.lock };
    } else if (lockFreeAt - ready > LOCK_WAIT_MS) {
      res = { ok: false, busy: true, done: ready + LOCK_WAIT_MS, wait: LOCK_WAIT_MS, service: 0 };
    } else {
      const acquire = lockFreeAt;
      lockFreeAt = acquire + phases.lock;
      res = { ok: true, done: lockFreeAt, wait: acquire - ready, service: phases.lock };
    }
    const clientDeadline = started + CLIENT_TIMEOUT_MS;
    if (res.ok && res.done > clientDeadline) {
      at(clientDeadline, () => {
        if (phone.inflight === job) phone.inflight = null;
        stats.clientTimeouts += 1;
        job.tries += 1;
        job.nextTry = clientDeadline + backoff(job.tries);
        pump(phone);
      });
      at(res.done, () => {
        applyJob(job);
        if (job.serverRuns > 1) stats.duplicateRuns += 1;
        stats.services.push(res.service);
        stats.waits.push(res.wait);
      });
      return;
    }
    at(res.done, () => {
      if (phone.inflight === job) phone.inflight = null;
      stats.requestMs.push(res.done - started);
      stats.waits.push(res.wait);
      if (res.service) stats.services.push(res.service);
      if (!res.ok) {
        stats.busy += 1;
        job.tries += 1;
        job.nextTry = res.done + backoff(job.tries);
      } else {
        applyJob(job);
        if (job.serverRuns > 1) stats.duplicateRuns += 1;
        stats.ok += 1;
        const i = phone.queue.indexOf(job);
        if (i !== -1) phone.queue.splice(i, 1);
        job.group.done[job.kind] = true;
        finishGroup(job.group, res.done);
      }
      pump(phone);
    });
  }

  phones.forEach(phone => {
    let t = 0;
    while (t <= ARRIVAL_MS) {
      const when = t;
      const n = Math.floor(when / INTERVAL_MS);
      let id;
      if (n % 5 === 0) id = padId(100 + ((n + phone.i) % 10));
      else id = padId(120 + ((phone.i * 180 + n) % 900));
      at(when, () => enqueueCheckin(phone, id, when));
      t += INTERVAL_MS + Math.round((rng() * 2 - 1) * JITTER_MS);
    }
  });
  CLASH_AT.forEach(t => {
    at(t, () => phones.forEach(phone => enqueueCheckin(phone, CLASH_ID, t)));
  });

  const horizon = ARRIVAL_MS + DRAIN_CAP_MS;
  let guard = 0;
  while (events.length && guard < 500000) {
    events.sort((a, b) => a.t - b.t);
    const ev = events.shift();
    if (ev.t > horizon) break;
    now = ev.t;
    ev.fn();
    guard += 1;
  }

  const leftover = phones.reduce((s, ph) => s + ph.queue.length + (ph.inflight ? 1 : 0), 0);
  let lostPeople = 0;
  Object.keys(people).forEach(id => {
    const p = people[id];
    if (!(p.pack && p.shirt && p.checkedIn)) lostPeople += 1;
  });
  // A person can be "lost" here only if a write never landed. Partial groups
  // still in the queue are counted as leftover jobs, not as sheet corruption.
  const unfinishedGroups = stats.groups - stats.groupsDone;
  stats.checkinMs.sort((a, b) => a - b);
  stats.requestMs.sort((a, b) => a - b);
  stats.waits.sort((a, b) => a - b);
  stats.services.sort((a, b) => a - b);
  return {
    ok: stats.ok,
    busy: stats.busy,
    clientTimeouts: stats.clientTimeouts,
    duplicateRuns: stats.duplicateRuns,
    maxQueue: stats.maxQueue,
    groups: stats.groups,
    groupsDone: stats.groupsDone,
    unfinishedGroups: unfinishedGroups,
    leftoverJobs: leftover,
    peopleTouched: Object.keys(people).length,
    peopleIncomplete: lostPeople,
    drainMs: Math.max(0, now - ARRIVAL_MS),
    checkin: { p50: pct(stats.checkinMs, 50), p95: pct(stats.checkinMs, 95), max: pct(stats.checkinMs, 100), n: stats.checkinMs.length },
    request: { p50: pct(stats.requestMs, 50), p95: pct(stats.requestMs, 95), max: pct(stats.requestMs, 100), n: stats.requestMs.length },
    wait: { p50: pct(stats.waits, 50), p95: pct(stats.waits, 95), max: pct(stats.waits, 100) },
    service: { p50: pct(stats.services, 50), p95: pct(stats.services, 95), max: pct(stats.services, 100) }
  };
}

function executeSample(scriptDir) {
  const g = gas.load(bigSheet(), null, { scriptDir: scriptDir });
  const ids = [];
  const posts = [];
  for (let p = 0; p < PHONES; p++) {
    for (let k = 0; k < 4; k++) {
      const id = padId(150 + p * 4 + k);
      ids.push(id);
      posts.push({ phone: p, id: id, action: 'markTask', task: 'pack' });
      posts.push({ phone: p, id: id, action: 'markTask', task: 'shirt' });
      posts.push({ phone: p, id: id, action: 'checkin' });
    }
  }
  posts.sort((a, b) => (a.phone - b.phone) || 0);
  // Round-robin across phones, the order the script lock would run overlapping bursts.
  const buckets = [];
  for (let p = 0; p < PHONES; p++) buckets.push(posts.filter(x => x.phone === p));
  const interleaved = [];
  let moved = true;
  while (moved) {
    moved = false;
    buckets.forEach(b => { if (b.length) { interleaved.push(b.shift()); moved = true; } });
  }
  let failed = 0;
  interleaved.forEach(post => {
    const body = { action: post.action, id: post.id, by: 'Phone' + post.phone, deviceId: 'P' + post.phone, value: true };
    if (post.task) body.task = post.task;
    const res = g.post(body);
    if (!res || !res.ok) failed += 1;
  });
  for (let p = 0; p < PHONES; p++) {
    ['pack', 'shirt'].forEach(task => {
      const res = g.post({ action: 'markTask', id: CLASH_ID, task: task, value: true, by: 'Phone' + p, deviceId: 'P' + p });
      if (!res || !res.ok) failed += 1;
    });
    const again = g.post({ action: 'checkin', id: CLASH_ID, by: 'Phone' + p, deviceId: 'P' + p });
    if (!again || !again.ok) failed += 1;
  }
  const list = g.get({ action: 'list' }).registrants;
  function one(id) {
    const hits = list.filter(r => r.id === id);
    return hits.length === 1 ? hits[0] : null;
  }
  let bad = 0;
  ids.concat([CLASH_ID]).forEach(id => {
    const r = one(id);
    if (!r || !r.packGiven || !r.shirtGiven || !r.checkedIn) bad += 1;
  });
  const clashRuns = g._ss.getSheetByName('Log')._data().filter(row => String(row[4] || '') === CLASH_ID).length;
  return { failed: failed, badRows: bad, duplicatePeople: bad, clashLogLines: clashRuns };
}

function verdict(sim) {
  // A desk copes when every check-in lands, lock timeouts stay rare, the
  // backlog is gone within a minute of the rush, and 95% of check-ins are on
  // the sheet within 30 seconds (the phone already shows the tick immediately).
  const reasons = [];
  if (sim.unfinishedGroups > 0 || sim.leftoverJobs > 0) reasons.push('the queue did not finish within 15 minutes');
  if (sim.peopleIncomplete > 0 && sim.unfinishedGroups === 0) reasons.push('a finished check-in is missing pack, shirt or checked-in');
  if (sim.busy > sim.ok * 0.05) reasons.push('more than 5% of writes got the 20s lock timeout');
  if (sim.checkin.p95 != null && sim.checkin.p95 > 30000) reasons.push('95th percentile check-in took over 30s');
  if (sim.drainMs > 60000) reasons.push('the backlog took over a minute to clear after arrivals stopped');
  if (!reasons.length) return { ok: true, text: 'Yes. Six phones can keep up: every check-in lands, lock timeouts stay under 5%, the backlog clears within a minute, and 95% of check-ins are on the sheet within 30 seconds.' };
  return { ok: false, text: 'No. ' + reasons.join('; ') + '.' };
}

function extractMain(dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  const repo = path.join(__dirname, '..');
  const list = execSync('git ls-tree -r --name-only main apps-script', { cwd: repo, encoding: 'utf8' }).trim().split('\n').filter(function (f) { return /\.gs$/.test(f); });
  list.forEach(file => {
    const body = execSync('git show main:' + file, { cwd: repo, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    fs.writeFileSync(path.join(dest, path.basename(file)), body);
  });
}

function report(label, traces, sim, sample) {
  const pack = summariseTrace(traces.pack);
  const shirt = summariseTrace(traces.shirt);
  const checkin = summariseTrace(traces.checkin);
  const v = verdict(sim);
  console.log('\n=== ' + label + ' ===');
  console.log('Steady-state cost of one write (model, no queue):');
  console.log('  pack calls ' + JSON.stringify(pack.counts));
  console.log('  pack    free ' + fmt(pack.pre) + ', lock ' + fmt(pack.lock) + ', cells read under lock ' + pack.lockedReadCells);
  console.log('  shirt   free ' + fmt(shirt.pre) + ', lock ' + fmt(shirt.lock) + ', cells read under lock ' + shirt.lockedReadCells);
  console.log('  checkin free ' + fmt(checkin.pre) + ', lock ' + fmt(checkin.lock) + ', cells read under lock ' + checkin.lockedReadCells);
  console.log('Six phones, 3 minutes, one check-in every ~4s (' + (label.indexOf('AFTER') === 0 ? 'pack + shirt' : 'pack + shirt + check-in') + '), plus 3 all-phone clashes on ' + CLASH_ID + ':');
  console.log('  check-ins finished ' + sim.groupsDone + ' / ' + sim.groups);
  console.log('  check-in latency  p50 ' + fmt(sim.checkin.p50) + '   p95 ' + fmt(sim.checkin.p95) + '   max ' + fmt(sim.checkin.max));
  console.log('  single write      p50 ' + fmt(sim.request.p50) + '   p95 ' + fmt(sim.request.p95) + '   max ' + fmt(sim.request.max));
  console.log('  lock wait         p50 ' + fmt(sim.wait.p50) + '   p95 ' + fmt(sim.wait.p95) + '   max ' + fmt(sim.wait.max));
  console.log('  time holding lock p50 ' + fmt(sim.service.p50) + '   p95 ' + fmt(sim.service.p95) + '   max ' + fmt(sim.service.max));
  console.log('  writes ok ' + sim.ok + ', lock timeouts (busy) ' + sim.busy + ', client 45s aborts ' + sim.clientTimeouts + ', duplicate executions ' + sim.duplicateRuns);
  console.log('  deepest queue ' + sim.maxQueue + ' writes, drain after arrivals stopped ' + fmt(sim.drainMs));
  console.log('  leftover writes ' + sim.leftoverJobs + ', people missing pack/shirt/checked-in ' + sim.peopleIncomplete);
  console.log('Real script run (24 people + one 6-phone clash, in lock order): failed calls ' + sample.failed + ', rows not fully checked in ' + sample.badRows + ', log lines for the clash person ' + sample.clashLogLines);
  console.log('Verdict: ' + v.text);
  return v;
}

function main() {
  const beforeDir = path.join(os.tmpdir(), 'ysa-load-before-' + process.pid);
  const afterDir = path.join(__dirname, '..', 'apps-script');
  console.log('Local simulation only. No requests are sent to Google.');
  console.log('Sheet model: ' + ROWS + ' registrants x ' + HEADERS.length + ' columns.');
  extractMain(beforeDir);
  const beforeTraces = capture(beforeDir);
  const afterTraces = capture(afterDir);
  const beforeSim = simulate(beforeTraces, SEED, ['pack', 'shirt', 'checkin']);
  const afterSim = simulate(afterTraces, SEED, ['pack', 'shirt']);
  const beforeSample = executeSample(beforeDir);
  const afterSample = executeSample(afterDir);
  const beforeV = report('BEFORE (main, full-sheet read inside the 20s script lock)', beforeTraces, beforeSim, beforeSample);
  const afterV = report('AFTER (this branch, one-row critical section)', afterTraces, afterSim, afterSample);
  fs.rmSync(beforeDir, { recursive: true, force: true });
  const out = {
    model: 'local Apps Script latency model, no network',
    before: { verdict: beforeV.text, sim: beforeSim, pack: summariseTrace(beforeTraces.pack) },
    after: { verdict: afterV.text, sim: afterSim, pack: summariseTrace(afterTraces.pack) }
  };
  const resultPath = path.join(os.tmpdir(), 'ysa-load-test-results.json');
  fs.writeFileSync(resultPath, JSON.stringify(out, null, 2));
  console.log('\nWrote ' + resultPath);
  if (!afterSample || afterSample.badRows || afterSample.failed) process.exitCode = 1;
}

main();
