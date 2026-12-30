"""python3 .overnight/smoke-scanner.py [out_dir] — Other > Quick scanner: lanyards and envelopes / key cards."""
import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright
import qrcode, numpy as np, cv2
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/scanner'; os.makedirs(out, exist_ok=True)
q = np.array(qrcode.make('YSA-0001', box_size=10).convert('L')); f = np.full((720, 1280), 150, np.uint8); y, x = (720 - q.shape[0]) // 2, (1280 - q.shape[1]) // 2; f[y:y + q.shape[0], x:x + q.shape[1]] = q
cv2.imwrite('/tmp/cam2.png', f); subprocess.run('ffmpeg -loglevel error -y -loop 1 -i /tmp/cam2.png -t 1 -r 5 -pix_fmt yuv420p /tmp/cam2.y4m', shell=True, check=True)
H = ['QR ID', 'First Name', 'Last Name', 'On-site / Off-site', 'College', 'Block', 'Room Number', 'Form Done', 'QR Printed', 'Team', 'Walk-in']
P = lambda n, site='On-site', room='301', wk='': ['YSA-%04d' % n if not wk else 'YSA-A0001', 'First%d' % n, 'Last', site, 'Cromwell' if room else '', 'Begbie' if room else '', room, 'Yes', 'Yes', 'Blue', wk]
json.dump({'Registrants': [H, P(1), P(2, room='302'), P(3, 'Off-site', ''), P(4, room=''), P(5, 'Off-site', '', 'Yes')]}, open('/tmp/qs-fixture.json', 'w'))
srv = subprocess.Popen(['node', here + '/mock-server.js', '8773'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/qs-fixture.json')); time.sleep(1.2); errs = []
def ok(c, m):
    print(('ok - ' if c else 'FAIL - ') + m)
    if not c: errs.append(m)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=/tmp/cam2.y4m'])
        c = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, service_workers='block'); c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','http://localhost:8773/exec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin');")
        g = c.new_page(); g.set_default_timeout(8000); g.on('pageerror', lambda e: errs.append('pageerror %s' % e)); act = lambda a, e='': g.locator('[data-action="%s"]%s' % (a, e)).first; T = lambda: g.inner_text('#screen')
        row = lambda i: next(r for r in g.request.get('http://localhost:8773/exec?action=list').json()['registrants'] if r['id'] == i)
        def openp(): g.goto('http://localhost:8773/', wait_until='networkidle'); g.wait_for_timeout(1200); act('selectTab', '[data-tab="other"]').click(); g.wait_for_timeout(300)
        def typ(i): g.fill('#manualId', i); act('manualGo').click(); g.wait_for_timeout(400)
        openp(); ok('Quick scanner' in T() and 'Lanyard QR codes' not in T(), 'renamed on the Other tab'); g.screenshot(path=out + '/1.png')
        act('otherPage', '[data-page="lanyardqr"]').click(); ok(g.locator('.scan-job').count() == 2 and '0 of 4 done' in T() and '0 of 2 done' in T(), 'two choices with counts (4 lanyards, 2 envelopes)'); g.screenshot(path=out + '/2.png')
        act('scanJob', '[data-job="fob"]').click(); act('lanyardScan').click(); g.wait_for_selector('.lanyard-confirm'); ok('First1 Last' in T() and 'Cromwell · Begbie · Room 301' in T(), 'camera scan shows name, college, wing and room'); g.screenshot(path=out + '/3.png')
        # the camera would keep seeing person 1, so stop it before going on
        g.evaluate("() => { navigator.mediaDevices.getUserMedia = function () { return Promise.reject(new Error('off')); }; }")
        act('lanyardYes').click(); g.wait_for_selector('#manualId'); ok('First1 Last is labelled' in T() and '1 of 2 done' in T(), 'marked, straight back to scanning'); g.screenshot(path=out + '/4.png'); g.wait_for_timeout(700)
        r = row('YSA-0001'); ok(r['fobLabelled'] and r['fobPrinted'] and not r['qrInserted'] and not r['checkedIn'], 'Sheet: fob labelled (and printed), nothing else')
        typ('YSA-0001'); ok('Already labelled' in T(), 'second scan says already done'); act('lanyardUndo').click(); g.wait_for_timeout(700); ok(not row('YSA-0001')['fobLabelled'], 'undo'); act('lanyardScan').click()
        typ('YSA-0003'); ok('Off-site: no envelope needed' in T() and g.locator('[data-action="lanyardYes"]').count() == 0, 'off-site: nothing to mark'); act('lanyardScan').click()
        typ('YSA-0004'); ok('No room yet' in T(), 'no room is shown'); act('lanyardScan').click(); act('cancelCamera').click(); ok('Start scanning' in T(), 'Done goes back')
        act('otherBack').click(); ok(g.locator('.scan-job').count() == 2, 'Back goes to the two choices'); act('scanJob', '[data-job="qr"]').click(); act('lanyardScan').click(); typ('YSA-0002'); ok('in the holder' in T() and 'Room' not in T(), 'lanyard mode'); act('lanyardYes').click(); g.wait_for_timeout(700)
        r = row('YSA-0002'); ok(r['qrInserted'] and not r['fobLabelled'], 'Sheet: QR attached only'); typ('YSA-0003'); ok(g.locator('[data-action="lanyardYes"]').count() == 1, 'off-site people still have a lanyard'); act('lanyardScan').click(); act('cancelCamera').click(); act('otherBack').click(); act('otherBack').click(); ok('Dietary requirements' in T(), 'Back again to Other'); b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-scanner: all good'); sys.exit(1 if errs else 0)
