// Minimal in-memory stand-in for the Apps Script services the backend uses, so the .gs files
// can be exercised in node. Usage: const gas = require('./gas-mock'); const g = gas.load(); g.doGet(...)
// Not a full emulation: just enough for Code/Walkin/Problems/Staff/Live/Import/Register.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeSheet(name, rows, lockState) {
  let data = (rows || []).map(r => r.slice());
  const formats = {};
  const locks = lockState || { held: false };
  function width() { return data.reduce((m, r) => Math.max(m, r.length), 0); }
  function ensure(r, c) {
    while (data.length < r) data.push([]);
    for (let i = 0; i < data.length; i++) while (data[i].length < c) data[i].push('');
  }
  function note(kind, cells) {
    const n = cells || 0;
    if (kind === 'read') {
      sheet._cellsRead = (sheet._cellsRead || 0) + n;
      if (locks.held) sheet._lockedCells = (sheet._lockedCells || 0) + n;
    }
    if (locks.trace) locks.trace.push({ kind: kind, cells: n, locked: !!locks.held, sheet: name });
  }
  function noteRead(cells) { note('read', cells); }
  const sheet = {
    _data: () => data,
    getName: () => name,
    getLastRow: () => { let n = data.length; while (n > 0 && data[n - 1].every(v => v === '' || v == null)) n--; return n; },
    getLastColumn: () => { let w = 0; data.forEach(r => { for (let i = r.length; i > 0; i--) if (r[i - 1] !== '' && r[i - 1] != null) { w = Math.max(w, i); break; } }); return w; },
    getRange: (row, col, nr, nc) => {
      nr = nr || 1; nc = nc || 1;
      const rng = {
        getValues: () => { noteRead(nr * nc); ensure(row + nr - 1, col + nc - 1); return data.slice(row - 1, row - 1 + nr).map(r => r.slice(col - 1, col - 1 + nc)); },
        getDisplayValues: () => rng.getValues().map(r => r.map(v => v instanceof Date ? v.toISOString() : String(v))),
        getValue: () => rng.getValues()[0][0],
        setValues: (vals) => {
          if (vals.length !== nr || vals[0].length !== nc) throw new Error('setValues size mismatch ' + vals.length + 'x' + vals[0].length + ' vs ' + nr + 'x' + nc);
          ensure(row + nr - 1, col + nc - 1);
          vals.forEach((r, i) => r.forEach((v, j) => { data[row - 1 + i][col - 1 + j] = v; }));
          sheet._writes = (sheet._writes || 0) + 1;
          note('write', nr * nc);
          return rng;
        },
        setValue: (v) => { ensure(row, col); data[row - 1][col - 1] = v; sheet._writes = (sheet._writes || 0) + 1; note('write', 1); return rng; },
        setNumberFormat: (f) => { formats[row + ':' + col] = f; note('format', nr * nc); return rng; },
        setFontWeight: () => rng,
        setFormula: (f) => { ensure(row, col); data[row - 1][col - 1] = f; return rng; },
        setFormulas: (fs2) => rng.setValues(fs2),
        clear: () => rng,
        getSheet: () => sheet
      };
      return rng;
    },
    appendRow: (r) => { const n = sheet.getLastRow(); ensure(n + 1, r.length); data[n] = r.map(c => typeof c === 'string' && c[0] === "'" ? c.slice(1) : c); while (data[n].length < width()) data[n].push(''); sheet._writes = (sheet._writes || 0) + 1; note('append', r.length); },
    deleteRow: (row) => {
      if (row < 1 || row > data.length) throw new Error('deleteRow out of range ' + row);
      sheet._deletedRows = sheet._deletedRows || [];
      sheet._deletedRows.push(row);
      data.splice(row - 1, 1);
      sheet._writes = (sheet._writes || 0) + 1;
      note('delete', 1);
    },
    setFrozenRows: () => {}, setColumnWidth: () => {}, clear: () => { data = []; },
    getMaxRows: () => Math.max(1000, data.length), getMaxColumns: () => Math.max(sheet._cols || 0, width()),
    hideColumns: () => {},
    insertColumnsAfter: (at, n) => { sheet._cols = sheet.getMaxColumns() + n; }, insertRowsAfter: () => {}
  };
  return sheet;
}

function makeSpreadsheet(tabs, lockState) {
  const locks = lockState || { held: false };
  const sheets = {};
  Object.keys(tabs || {}).forEach(k => { sheets[k] = makeSheet(k, tabs[k], locks); });
  return {
    _sheets: sheets,
    _lockState: locks,
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { sheets[n] = makeSheet(n, [], locks); return sheets[n]; },
    getSheets: () => Object.values(sheets),
    getSpreadsheetTimeZone: () => 'Australia/Brisbane'
  };
}

function pad(n) { return (n < 10 ? '0' : '') + n; }
function formatDate(d, tz, fmt) {
  // Brisbane is UTC+10 with no DST; 'UTC' used for raw serial conversion.
  const off = tz === 'UTC' ? 0 : 10;
  const x = new Date(d.getTime() + off * 3600000);
  const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  let h = x.getUTCHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return fmt
    .replace('yyyy', x.getUTCFullYear())
    .replace('d MMM', x.getUTCDate() + ' ' + M[x.getUTCMonth()])
    .replace('h:mm a', h + ':' + pad(x.getUTCMinutes()) + ' ' + ap)
    .replace('HH:mm', pad(x.getUTCHours()) + ':' + pad(x.getUTCMinutes()));
}

function load(tabs, extraSpreadsheets, opts) {
  opts = opts || {};
  const crypto = require('crypto');
  const lockState = { held: false, trace: opts.trace || null };
  const ss = makeSpreadsheet(tabs, lockState);
  const others = extraSpreadsheets || {};
  const props = {};
  const cache = {};
  const photos = [];
  const driveFiles = {};
  const missingFiles = {};
  const fileUrl = opts.photoUrl || 'https://drive.google.com/file/d/FAKEFAKEFAKEFAKEFAKEFAKE/view';
  function driveIdOf(url) {
    const m = String(url).match(/\/d\/([a-zA-Z0-9_-]{10,})/) || String(url).match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    return m ? m[1] : 'FAKEFAKEFAKEFAKEFAKEFAKE';
  }
  function makeDriveFile(id) {
    if (driveFiles[id]) return driveFiles[id];
    const file = {
      id: id,
      trashed: false,
      getUrl: function () { return 'https://drive.google.com/file/d/' + id + '/view'; },
      setTrashed: function (v) { file.trashed = !!v; return file; },
      getMimeType: function () { return 'image/jpeg'; },
      getSize: function () { return 1200; },
      getBlob: function () { return { getBytes: function () { return [1, 2, 3]; }, getContentType: function () { return 'image/jpeg'; } }; },
      getThumbnail: function () { return file.getBlob(); }
    };
    driveFiles[id] = file;
    return file;
  }
  const webAppUrl = opts.webAppUrl || 'https://script.google.com/macros/s/TEST/exec';
  const ctx = {
    console,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: (id) => { if (!others[id]) throw new Error('No spreadsheet ' + id); return others[id]; }
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => { if (lockState.trace) lockState.trace.push({ kind: 'prop', cells: 1, locked: !!lockState.held, sheet: '' }); return (k in props ? props[k] : null); },
      setProperty: (k, v) => { if (lockState.trace) lockState.trace.push({ kind: 'prop', cells: 1, locked: !!lockState.held, sheet: '' }); props[k] = String(v); },
      setProperties: o => { for (const k in o) { if (String(o[k]).length > 9000) throw new Error('Argument too large'); props[k] = String(o[k]); } },
      deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props)
    }) },
    CacheService: { getScriptCache: () => ({
      get: k => { if (lockState.trace) lockState.trace.push({ kind: 'cache', cells: 1, locked: !!lockState.held, sheet: '' }); return (k in cache ? cache[k] : null); },
      put: (k, v) => { if (lockState.trace) lockState.trace.push({ kind: 'cache', cells: 1, locked: !!lockState.held, sheet: '' }); cache[k] = v; },
      remove: k => { delete cache[k]; }
    }) },
    LockService: { getScriptLock: () => ({
      tryLock: () => { lockState.held = true; return true; },
      waitLock: () => { lockState.held = true; },
      releaseLock: () => { lockState.held = false; }
    }) },
    Session: { getScriptTimeZone: () => 'Australia/Brisbane' },
    Utilities: {
      formatDate,
      base64Decode: s => Array.from(Buffer.from(s, 'base64')),
      base64Encode: b => Buffer.from(b).toString('base64'),
      computeDigest: (alg, value) => Array.from(crypto.createHash('sha256').update(String(value), 'utf8').digest()),
      computeHmacSha256Signature: (value, key) => Array.from(crypto.createHmac('sha256', String(key)).update(String(value), 'utf8').digest()),
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      getUuid: () => crypto.randomUUID(),
      newBlob: () => ({})
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ _text: t, setMimeType() { return this; } }) },
    DriveApp: {
      getFoldersByName: () => ({ hasNext: () => false }),
      createFolder: () => ({ createFile: () => { photos.push(1); return makeDriveFile(driveIdOf(fileUrl)); } }),
      getFileById: (id) => {
        if (missingFiles[id] || !driveFiles[id]) throw new Error('File not found: ' + id);
        return driveFiles[id];
      },
      getRootFolder: () => ({ getName: () => 'root' })
    },
    ScriptApp: {
      getService: () => ({ getUrl: () => webAppUrl }),
      getProjectTriggers: () => [],
      newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => ({}) }) }) }),
      deleteTrigger: () => {}
    }
  };
  vm.createContext(ctx);
  const dir = opts.scriptDir || path.join(__dirname, '..', 'apps-script');
  fs.readdirSync(dir).filter(f => f.endsWith('.gs')).sort().forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
  });
  ctx._ss = ss; ctx._props = props; ctx._cache = cache; ctx._photos = photos;
  ctx._driveFiles = driveFiles; ctx._missingFiles = missingFiles;
  ctx.get = (params) => JSON.parse(ctx.doGet({ parameter: params || {} })._text);
  ctx.post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } })._text);
  return ctx;
}

module.exports = { load, makeSpreadsheet, makeSheet };
