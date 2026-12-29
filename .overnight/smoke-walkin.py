"""python3 .overnight/smoke-walkin.py [out_dir] — a walk-in scans the wall QR and their own blank card (fake camera),
types their details, then staff open the card, see them filled in, and activate it."""
import subprocess, sys, time, os, json, base64
from playwright.sync_api import sync_playwright
import qrcode, numpy as np, cv2
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/walkin'; os.makedirs(out, exist_ok=True)
q = np.array(qrcode.make('YSA-A0005', box_size=10).convert('L')); f = np.full((720, 1280), 150, np.uint8); y, x = (720 - q.shape[0]) // 2, (1280 - q.shape[1]) // 2; f[y:y + q.shape[0], x:x + q.shape[1]] = q
cv2.imwrite('/tmp/cam.png', f); subprocess.run('ffmpeg -loglevel error -y -loop 1 -i /tmp/cam.png -t 1 -r 5 -pix_fmt yuv420p /tmp/cam.y4m', shell=True, check=True); cv2.imwrite('/tmp/face.jpg', f)
d = json.load(open(here + '/fixture.json')); d['App Settings'] = [['Setting', 'Value'], ['Walk-in cards printed up to', '20']]; json.dump(d, open('/tmp/wk-fixture.json', 'w'))
srv = subprocess.Popen(['node', here + '/mock-server.js', '8771'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/wk-fixture.json')); time.sleep(1.2); errs = []; B = 'http://localhost:8771/'
def ok(c, m):
    print(('ok - ' if c else 'FAIL - ') + m)
    if not c: errs.append(m)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=/tmp/cam.y4m'])
        def page(vp, js=''):
            c = b.new_context(viewport=vp, service_workers='block'); c.add_init_script(js or '1'); g = c.new_page(); g.set_default_timeout(8000); g.on('pageerror', lambda e: errs.append('pageerror %s' % e)); return g
        staff = page({'width': 1440, 'height': 900}, "localStorage.setItem('qrCheckinBackendUrl','%sexec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin');window.__prints=0;window.print=function(){window.__prints++;};" % B)
        act = lambda a, e='': staff.locator('[data-action="%s"]%s' % (a, e)).first; T = lambda: staff.inner_text('#screen')
        staff.goto(B, wait_until='networkidle'); staff.wait_for_timeout(1500); act('selectTab', '[data-tab="other"]').click(); staff.get_by_text('Walk-ins').first.click(); act('walkinsTab', '[data-tab="qr"]').click(); staff.wait_for_selector('#walkinQrBox canvas'); staff.screenshot(path=out + '/qr-tab.png')
        link = staff.input_value('#walkinLinkField'); ok('/walkin.html?key=' in link, 'sign-up link made')
        staff.wait_for_selector('#walkinSignPreview svg'); act('printWalkinSign').click(); staff.wait_for_function('window.__prints===1'); staff.emulate_media(media='print'); staff.pdf(path=out + '/sign.pdf', prefer_css_page_size=True); staff.emulate_media(media='screen'); staff.evaluate("window.dispatchEvent(new Event('afterprint'))")
        ok('Pages:           1\n' in subprocess.run(['pdfinfo', out + '/sign.pdf'], capture_output=True, text=True).stdout, 'sign is one page'); subprocess.run(['pdftoppm', '-r', '100', '-png', '-singlefile', out + '/sign.pdf', out + '/sign'])
        got = cv2.QRCodeDetector().detectAndDecode(cv2.imread(out + '/sign.png'))[0]; ok(got == link, 'QR on the printed sign opens the link')
        full = subprocess.run(['pdftotext', out + '/sign.pdf', '-'], capture_output=True, text=True).stdout; ok('Go back to the desk to get your lanyard' in ' '.join(full.split()), 'all five steps on the sign')
        # straight from the Live tab, before the link has loaded
        staff.reload(wait_until='networkidle'); staff.wait_for_timeout(1500); act('selectTab', '[data-tab="other"]').click(); act('otherPage', '[data-page="walkins"]').click(); act('printWalkinSign').click(); staff.wait_for_function('window.__prints===1'); ok(staff.locator('#printSheet svg').count() == 1, 'prints from the Live tab too'); staff.evaluate("window.dispatchEvent(new Event('afterprint'))"); staff.wait_for_timeout(300); staff.screenshot(path=out + '/live-btn.png')
        link = link.split('&api=')[0] + '&api=' + B.replace(':', '%3A').replace('/', '%2F') + 'exec'
        ph = page({'width': 390, 'height': 844}); ph.goto(link.replace('key=', 'key=x')); ph.wait_for_selector('#bad:not([hidden])'); ok(True, 'wrong link refused')
        ph.goto(link); ph.wait_for_selector('#scan:not([hidden])'); ph.screenshot(path=out + '/p1.png'); ph.fill('#code', 'YSA-0001'); ph.click('#useCode'); ok('isn’t a walk-in card' in ph.inner_text('#scanErr'), 'normal lanyard refused')
        ph.click('#startCam'); ph.wait_for_timeout(250); ph.screenshot(path=out + '/p2.png'); ph.wait_for_selector('#form:not([hidden])'); ok(ph.inner_text('#cardId') == 'YSA-A0005', 'card scanned with the camera'); ok(ph.evaluate("document.getElementById('video').srcObject.getTracks().every(t=>t.readyState==='ended')"), 'camera off again')
        ph.fill('#name', 'Sam Lee'); ph.fill('#mobile', '12'); ph.click('#submit'); ok('mobile' in ph.inner_text('#formErr'), 'bad number caught'); ph.fill('#mobile', '0412 345 678'); ph.fill('#email', 'sam@example.com'); ph.click('#submit'); ok('selfie' in ph.inner_text('#formErr'), 'selfie needed'); ph.set_input_files('#photo', '/tmp/face.jpg'); ph.wait_for_selector('#preview img'); ph.screenshot(path=out + '/p3.png'); ph.click('#submit'); ph.wait_for_selector('#done:not([hidden])'); ph.screenshot(path=out + '/p4.png')
        # nothing on the staff side until the card is scanned there
        staff.reload(wait_until='networkidle'); staff.wait_for_timeout(1500); act('selectTab', '[data-tab="people"]').click(); ok('Sam Lee' not in T(), 'not on the people list yet')
        act('selectTab', '[data-tab="other"]').click(); act('otherPage', '[data-page="walkins"]').click(); staff.wait_for_selector('.walkin-wait-card img'); ok('Sam Lee' in T(), 'on the live list with their photo'); staff.screenshot(path=out + '/live.png')
        # a second person shows up by themselves
        ph2 = page({'width': 390, 'height': 844}); ph2.goto(link); ph2.wait_for_selector('#scan:not([hidden])'); ph2.fill('#code', '7'); ph2.click('#useCode'); ph2.wait_for_selector('#form:not([hidden])')
        for k, v in (('name', 'Joke Name'), ('mobile', '0400000000'), ('email', 'a@b.co')): ph2.fill('#' + k, v)
        ph2.set_input_files('#photo', '/tmp/face.jpg'); ph2.wait_for_selector('#preview img'); ph2.click('#submit'); ph2.wait_for_selector('#done:not([hidden])')
        staff.wait_for_selector('.walkin-wait-card[data-id="YSA-A0007"]', timeout=9000); ok(True, 'new one appears without refreshing')
        act('openWaiting', '[data-id="YSA-A0007"]').click(); staff.wait_for_function("document.getElementById('walkinName').value==='Joke Name'"); act('clearWaiting').click(); ok('Tap again' in T(), 'delete asks twice'); act('clearWaiting').click(); staff.wait_for_timeout(1000); ok('Joke Name' not in T() and staff.locator('.walkin-wait-card').count() == 1, 'deleted, back on the list')
        # scanning the card opens the same screen
        act('openCamera').click(); staff.wait_for_function("(document.getElementById('walkinName')||{}).value==='Sam Lee'"); staff.wait_for_selector('.walkin-photo-preview img'); act('cancelWalkin').click(); act('openWaiting', '[data-id="YSA-A0005"]').click(); staff.wait_for_selector('.walkin-photo-preview img')
        ok(staff.input_value('#walkinPhone') == '0412 345 678' and staff.input_value('#walkinEmail') == 'sam@example.com' and 'Activate card' in T() and 'They took this photo' in T(), 'details and selfie filled in'); staff.screenshot(path=out + '/staff.png')
        act('saveWalkin').click(); staff.wait_for_timeout(1200); ok('Sam Lee' in T() and 'Walk-in' in T(), 'activated without a new photo'); ok('CHECK-IN LIST' not in T().upper() and staff.locator('[data-action="askTask"]').count() == 0 and 'Checked in' in T() and staff.locator('#screen [data-action="checkin"]').count() == 0, 'no check-in list, already checked in'); staff.screenshot(path=out + '/walkin-person.png'); act('backFromScanned').click(); staff.wait_for_timeout(500); ok(staff.locator('.walkin-wait-card').count() == 0 and 'ACTIVATED' in T().upper() and 'Sam Lee' in T(), 'moved to Activated'); staff.screenshot(path=out + '/live2.png')
        ph.click('#another'); ph.fill('#code', '5'); ph.click('#useCode'); ph.wait_for_timeout(500); ok('already been used' in ph.inner_text('#scanErr'), 'used card refused')
        # staff typing it all in, no self sign-up
        staff.evaluate("0"); b2 = staff.request.get(B + 'exec?action=walkinPending&id=YSA-A0006').json(); ok(b2 == {'ok': True, 'pending': None}, 'no pending for another card'); b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-walkin: all good'); sys.exit(1 if errs else 0)
