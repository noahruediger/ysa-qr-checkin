"""python3 .overnight/smoke-preview.py [out_dir] — One page / Whole document preview on the three Print tabs, and the sticker margin test."""
import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/preview'; os.makedirs(out, exist_ok=True)
H = ['QR ID', 'First Name', 'Last Name', 'Ticket', 'College', 'Block', 'Room Number', 'Form Done', 'QR Printed', 'Quick Print', 'Team', 'Ward', 'Stake']
rows = [['YSA-%04d' % (i + 1), 'First' + str(i), 'Lastname', 'On-site', "St John's", 'Edale', str(100 + i), 'Yes', 'No', 'Yes' if i < 5 else '', 'Blue', 'W', 'S'] for i in range(700)]
json.dump({'Registrants': [H] + rows}, open('/tmp/pv-fixture.json', 'w'))
srv = subprocess.Popen(['node', here + '/mock-server.js', '8769'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/pv-fixture.json')); time.sleep(1.2); errs = []
def ok(c, m):
    print(('ok - ' if c else 'FAIL - ') + m)
    if not c: errs.append(m)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); c = b.new_context(viewport={'width': 1440, 'height': 900}, service_workers='block')
        c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','http://localhost:8769/exec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin');window.__prints=0;window.print=function(){window.__prints++;};")
        g = c.new_page(); g.set_default_timeout(15000); g.on('pageerror', lambda e: errs.append('pageerror %s' % e)); g.goto('http://localhost:8769/', wait_until='networkidle'); g.wait_for_timeout(1500)
        act = lambda a, e='': g.locator('[data-action="%s"]%s' % (a, e)).first
        n = lambda q='#printPreview .print-page': g.locator(q).count()
        is_all = lambda: act('previewAll', '[data-on="1"]').get_attribute('aria-pressed') == 'true'
        top = lambda i: g.evaluate("document.getElementById('%s').scrollTop" % i)
        def full(on): t = time.time(); act('previewAll', '[data-on="%d"]' % on).click(); g.wait_for_timeout(300); g.evaluate('1'); return time.time() - t - .3
        def tab(x): act('printTab', '[data-tab="%s"]' % x).click(); g.wait_for_timeout(600)
        act('selectTab', '[data-tab="print"]').click(); g.wait_for_timeout(500); base = n(); full(1); ok(n() == base, 'nobody ticked: example only (%d)' % base); full(0)
        act('selectAllUnprinted').click(); g.wait_for_timeout(500); one = n(); d = full(1); ok(n() > one, 'lanyards: %d page(s) -> %d in %.1fs, "%s"' % (one, n(), d, g.inner_text('#printPreviewInfo')))
        g.evaluate("document.getElementById('printPreview').scrollTop=2500"); g.wait_for_timeout(200); g.screenshot(path=out + '/lanyards.png'); t = time.time(); g.locator('[data-action="toggleSelect"]').last.click(); g.evaluate('1'); print('tick took %.1fs' % (time.time() - t)); g.wait_for_timeout(200); ok(abs(top('printPreview') - 2500) < 5, 'scroll kept after a tick')
        tab('quick'); ok(not is_all(), 'quick print has its own toggle'); one = n(); full(1); ok(n() > one, 'quick: %d -> %d' % (one, n())); g.screenshot(path=out + '/quick.png')
        S = '#stickerPreview svg'; tab('stickers'); ok(not is_all() and n(S) == 1, 'stickers has its own toggle'); d = full(1); ok(n(S) == 11, 'all 11 sticker sheets in %.1fs' % d)
        g.evaluate("document.getElementById('stickerPreview').scrollTop=900"); g.wait_for_timeout(200); g.screenshot(path=out + '/stickers.png'); t = time.time(); g.locator('[data-sticker-id]').first.click(); g.evaluate('1'); print('sticker tick took %.1fs' % (time.time() - t)); g.wait_for_timeout(200); ok(abs(top('stickerPreview') - 900) < 5, 'sticker scroll kept')
        # margin test: works with nobody ticked, one page, outlines only, nudges included
        act('stickersOff').click(); g.wait_for_timeout(300)
        for k, v in (('dx', '1.5'), ('dy', '-1')): g.fill('[data-sticker-num=%s]' % k, v); g.press('[data-sticker-num=%s]' % k, 'Tab'); g.wait_for_timeout(300)
        act('stickerMarginTest').click(); g.wait_for_function('window.__prints===1')
        ok(n('#printSheet .print-page') == 1 and n('#printSheet rect') == 65 and n('#printSheet text') == 0 and n('#printSheet path') == 0, 'margin test: one page, 65 outlines, nothing else')
        g.emulate_media(media='print'); g.pdf(path=out + '/margin.pdf', prefer_css_page_size=True); g.emulate_media(media='screen'); g.evaluate("window.dispatchEvent(new Event('afterprint'))"); g.wait_for_timeout(300)
        info = subprocess.run(['pdfinfo', out + '/margin.pdf'], capture_output=True, text=True).stdout; ok('Pages:           1\n' in info and 'A4' in info, 'margin test PDF is one A4 page')
        subprocess.run(['pdftoppm', '-r', '300', '-png', '-singlefile', out + '/margin.pdf', out + '/margin']); import cv2, numpy as np
        ys, xs = np.where(cv2.imread(out + '/margin.png', 0) < 160); mm = 25.4 / 300; got = [xs.min() * mm, ys.min() * mm, xs.max() * mm, ys.max() * mm]; want = [4.67 + 1.5, 10.9 - 1, 4.67 + 1.5 + 4 * 40.64 + 38.1, 10.9 - 1 + 13 * 21.17]
        ok(all(abs(x - y) < .25 for x, y in zip(got, want)), 'outlines in the right place, mm: %s' % [round(x, 2) for x in got])
        ok('Did the stickers print' not in g.inner_text('#screen'), 'margin test never asks to mark anyone printed'); g.screenshot(path=out + '/margin-screen.png')
        tab('lanyards'); ok(is_all(), 'lanyards still on whole document'); full(0); ok(not is_all(), 'back to one page')
        g.reload(wait_until='networkidle'); g.wait_for_timeout(1200); act('selectTab', '[data-tab="print"]').click(); g.wait_for_timeout(400); ok(not is_all(), 'lanyards remembered'); tab('stickers'); ok(is_all(), 'stickers remembered after reload'); b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-preview: all good'); sys.exit(1 if errs else 0)
