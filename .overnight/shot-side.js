// Print-preview shots for the single-person side-by-side layout. Demo data only.
//   NODE_PATH=/tmp/shot-tools/node_modules node .overnight/shot-side.js
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = process.env.SHOT_DIR || '/opt/cursor/artifacts';
const CHROME = process.env.CHROME || '/usr/local/bin/google-chrome';
const MIME = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', json: 'application/json', webmanifest: 'application/manifest+json' };

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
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
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: 'http://127.0.0.1:' + server.address().port }));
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
    await page.setViewport({ width: 1400, height: 1000, deviceScaleFactor: 2 });
    await page.evaluateOnNewDocument(() => {
      localStorage.removeItem('qrCheckinBackendUrl');
      localStorage.removeItem('qrCheckinAccessKey');
      localStorage.removeItem('qrCheckinPeopleCache');
      localStorage.setItem('qrCheckinPrintActive', 'side1');
    });
    await page.goto(origin + '/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.innerText.indexOf('Print') !== -1);
    await page.evaluate(() => {
      document.querySelectorAll('[data-action="selectTab"]').forEach((b) => {
        if (b.getAttribute('data-tab') === 'print') b.click();
      });
    });
    await page.waitForSelector('#presetSelect-lanyard');
    await page.select('#presetSelect-lanyard', 'side1');
    await page.waitForFunction(() => {
      const preview = document.querySelector('#printPreview .side-page');
      const summary = document.querySelector('.preset-summary');
      return preview && summary && /side by side/i.test(summary.textContent) && preview.querySelector('canvas');
    }, { timeout: 8000 });
    await new Promise((r) => setTimeout(r, 1200));
    const col = await page.$('.print-preview-col');
    await col.screenshot({ path: path.join(OUT, 'side-by-side-preview.png') });
    const sheet = await page.$('#printPreview .side-page');
    await sheet.screenshot({ path: path.join(OUT, 'side-by-side-page.png') });
    const check = await page.evaluate(() => {
      const pageEl = document.querySelector('#printPreview .side-page');
      const cards = pageEl.querySelectorAll('.print-card');
      const pair = pageEl.querySelector('.side-pair');
      return {
        cards: cards.length,
        hasQr: !!pageEl.querySelector('canvas'),
        hasPhoto: !!pageEl.querySelector('.duplex-photo, .duplex-placeholder'),
        hasCut: !!pageEl.querySelector('.side-cut'),
        hasFold: !!pageEl.querySelector('.side-fold'),
        ticks: pageEl.querySelectorAll('.side-tick').length,
        left: pair && pair.style.left,
        top: pair && pair.style.top
      };
    });
    console.log(JSON.stringify(check));
    if (check.cards !== 2 || !check.hasQr || !check.hasPhoto || !check.hasCut || !check.hasFold || check.ticks < 8) {
      throw new Error('side-by-side page is missing a piece: ' + JSON.stringify(check));
    }
    console.log('shots written to ' + OUT);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
