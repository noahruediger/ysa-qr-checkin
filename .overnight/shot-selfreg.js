// Renders the on-the-day registration screens against the local Apps Script mock.
// Does not call Google. Needs puppeteer-core and Chrome:
//   npm install --prefix /tmp/shot-tools puppeteer-core
//   NODE_PATH=/tmp/shot-tools/node_modules node .overnight/shot-selfreg.js
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');
const gas = require('./gas-mock');

const ROOT = path.join(__dirname, '..');
const OUT = process.env.SHOT_DIR || '/opt/cursor/artifacts';
const CHROME = process.env.CHROME || '/usr/local/bin/google-chrome';

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function makePng(w, h, paint) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const px = paint(x, y);
      const i = y * (w * 4 + 1) + 1 + x * 4;
      raw[i] = px[0]; raw[i + 1] = px[1]; raw[i + 2] = px[2]; raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}
// A simple face so the green state has a recognisable photo, not a broken image.
const PORTRAIT = makePng(160, 160, (x, y) => {
  const cx = 80, cy = 78, dx = x - cx, dy = y - cy;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d < 58) {
    const eye = (ex) => Math.sqrt((x - ex) * (x - ex) + (y - 68) * (y - 68)) < 6;
    if (eye(62) || eye(98)) return [50, 40, 35];
    if (y > 96 && y < 104 && Math.abs(dx) < 16) return [170, 90, 80];
    return [232, 196, 168];
  }
  return [43, 110, 122];
});

const HEAD = [
  'QR ID', 'First Name', 'Last Name', 'Phone', 'Emergency Contact Name', 'Emergency Contact Mobile',
  'Allergies', 'Allergy Detail', 'Dietary Restrictions', 'Dietary Detail', 'Medical / Disability Notes',
  'Form Done', 'Photo URL', 'Walk-in', 'Checked In', 'Lost', 'QR Printed', 'Ward', 'Stake', 'Team'
];
function blank() { return HEAD.map(() => ''); }
function put(r, h, v) { r[HEAD.indexOf(h)] = v; return r; }
function person() {
  const r = blank();
  put(r, 'QR ID', 'YSA-1042');
  put(r, 'First Name', 'Mia');
  put(r, 'Last Name', 'Hale');
  put(r, 'Form Done', 'No');
  put(r, 'Checked In', 'No');
  put(r, 'Lost', 'No');
  put(r, 'QR Printed', 'Yes');
  put(r, 'Ward', 'Kenmore Ward');
  put(r, 'Stake', 'Brisbane Stake');
  put(r, 'Team', 'Team Gold');
  return r;
}

const MIME = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', json: 'application/json', webmanifest: 'application/manifest+json' };

function startServer() {
  let g = null;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/portrait.png') {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      res.end(PORTRAIT);
      return;
    }
    if (url.pathname === '/exec') {
      const send = (obj) => {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(obj));
      };
      if (req.method === 'POST') {
        let raw = '';
        req.on('data', c => { raw += c; });
        req.on('end', () => {
          try { send(g.post(JSON.parse(raw || '{}'))); }
          catch (err) { send({ ok: false, error: String(err) }); }
        });
        return;
      }
      send(g.get(Object.fromEntries(url.searchParams)));
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    const ext = path.extname(file).slice(1);
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const origin = 'http://127.0.0.1:' + server.address().port;
      g = gas.load({ Registrants: [HEAD, person()] }, null, {
        webAppUrl: origin + '/exec',
        photoUrl: origin + '/portrait.png'
      });
      resolve({ server, origin });
    });
  });
}

async function main() {
  const puppeteer = require('puppeteer-core');
  fs.mkdirSync(OUT, { recursive: true });
  const { server, origin } = await startServer();
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars']
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.evaluateOnNewDocument((api) => {
      localStorage.setItem('qrCheckinBackendUrl', api);
      localStorage.setItem('qrCheckinDeviceId', 'D-SHOT');
      localStorage.setItem('qrCheckinStaffName', 'Noah');
      localStorage.setItem('qrCheckinStaffRole', 'Admin');
      localStorage.removeItem('qrCheckinPeopleCache');
      localStorage.removeItem('qrCheckinAccessKey');
    }, origin + '/exec');
    page.on('console', msg => console.log('PAGE', msg.type(), msg.text()));
    page.on('pageerror', err => console.log('PAGEERROR', err.message));
    await page.goto(origin + '/index.html', { waitUntil: 'networkidle0' });
    const bootInfo = await page.evaluate(() => ({
      url: localStorage.getItem('qrCheckinBackendUrl'),
      bootHidden: document.getElementById('bootScreen') && document.getElementById('bootScreen').hidden,
      text: document.body.innerText.slice(0, 500)
    }));
    console.log('BOOT', JSON.stringify(bootInfo));
    await page.waitForFunction(() => {
      const boot = document.getElementById('bootScreen');
      return boot && boot.hidden && document.body.innerText.indexOf('Mia Hale') !== -1;
    }, { timeout: 15000 });
    await page.evaluate(() => {
      document.querySelectorAll('[data-action="scan"]').forEach((b) => {
        if (b.textContent.indexOf('Mia Hale') !== -1) b.click();
      });
    });
    try {
      await page.waitForFunction(() => document.body.innerText.indexOf('Never registered: missing info') !== -1, { timeout: 8000 });
    } catch (err) {
      const snap = await page.evaluate(() => document.body.innerText.slice(0, 1200));
      console.log('AFTER CLICK\n' + snap);
      throw err;
    }
    await page.waitForSelector('#regQrBox canvas', { timeout: 8000 });
    await page.evaluate(() => { document.querySelector('.phone-content').scrollTop = 0; });
    await new Promise(r => setTimeout(r, 250));
    await page.screenshot({ path: path.join(OUT, 'staff-never-registered.png') });
    await page.evaluate(() => {
      const sc = document.querySelector('.phone-content');
      const qr = document.getElementById('regQrBox');
      const top = qr.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 24;
      sc.scrollTop = Math.max(0, top);
    });
    await new Promise(r => setTimeout(r, 200));
    await page.screenshot({ path: path.join(OUT, 'staff-registration-qr.png') });

    const link = await page.$eval('#regLinkField', el => el.value);
    console.log('LINK', link);
    await page.evaluate(async () => {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.unregister()));
    });
    const reg = await browser.newPage();
    await reg.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await reg.goto(link, { waitUntil: 'networkidle0' });
    try {
      await reg.waitForFunction(() => {
        const form = document.getElementById('form');
        return form && !form.hidden && document.body.innerText.indexOf('Hi Mia') !== -1;
      }, { timeout: 8000 });
    } catch (err) {
      console.log('REG PAGE', await reg.evaluate(() => document.body.innerText.slice(0, 800)));
      throw err;
    }
    await reg.screenshot({ path: path.join(OUT, 'register-empty.png'), fullPage: true });

    const selfie = path.join(OUT, 'selfie-source.png');
    fs.writeFileSync(selfie, PORTRAIT);
    await reg.type('#mobile', '0412 345 678');
    await reg.type('#emergencyName', 'Helena Hale');
    await reg.type('#emergencyPhone', '0499 111 222');
    await reg.type('#allergies', 'Peanuts');
    await reg.type('#medical', 'Carries an inhaler');
    const photoInput = await reg.$('#photo');
    await photoInput.uploadFile(selfie);
    await reg.waitForFunction(() => !!document.querySelector('#preview img'), { timeout: 8000 });
    await new Promise(r => setTimeout(r, 200));
    await reg.screenshot({ path: path.join(OUT, 'register-filled.png'), fullPage: true });
    await reg.click('#submit');
    await reg.waitForFunction(() => document.body.innerText.indexOf('You’re registered') !== -1, { timeout: 8000 });

    await page.waitForFunction(() => !!document.querySelector('.reg-banner.is-done'), { timeout: 12000 });
    await page.waitForFunction(() => {
      const img = document.querySelector('.reg-banner.is-done img');
      return img && img.complete && img.naturalWidth > 0;
    }, { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => { document.querySelector('.phone-content').scrollTop = 0; });
    await new Promise(r => setTimeout(r, 300));
    await page.screenshot({ path: path.join(OUT, 'staff-registered-green.png') });
    console.log('shots written to ' + OUT);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
