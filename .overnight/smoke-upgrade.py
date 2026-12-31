# python3 .overnight/smoke-upgrade.py — Other > Upgrade to on-site shows a QR that reads back as the right link.
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); B = 'http://localhost:8784/'; errs = []
fx = json.load(open(here + '/fixture.json')); R = fx['Registrants']; R[0].append('Upgraded'); [r.append('Yes' if i in (3, 5) else '') for i, r in enumerate(R[1:])]; json.dump(fx, open('/tmp/up-fixture.json', 'w'))
srv = subprocess.Popen(['node', here + '/mock-server.js', '8784'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/up-fixture.json')); time.sleep(1.2)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        for name, w, h in (('phone', 390, 844), ('laptop', 1280, 800)):
            c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block'); c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','%sexec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin')" % B)
            g = c.new_page(); g.on('pageerror', lambda e: errs.append(str(e))); g.goto(B, wait_until='networkidle'); g.wait_for_timeout(1500); g.evaluate("document.querySelector('[data-action=selectTab][data-tab=other]').click()"); g.wait_for_timeout(300)
            g.evaluate("document.querySelectorAll('.lostbar-x').forEach(x=>x.click())"); g.screenshot(path='/tmp/upgrade-menu-%s.png' % name); g.evaluate("document.querySelector('[data-page=upgrade]').click()"); g.wait_for_timeout(400); f = '/tmp/upgrade-%s.png' % name; g.screenshot(path=f)
            import cv2; got = cv2.QRCodeDetector().detectAndDecode(cv2.imread(f))[0]; print(name, got)
            if got != 'https://www.eventbrite.com.au/e/1991014604278/?discount=ONSITE75': errs.append(name + ' read ' + repr(got))
            if g.locator('#screen .lookup-item').count() != 2: errs.append(name + ' upgraded list')
            if g.evaluate('document.documentElement.scrollWidth') > w: errs.append(name + ' too wide')
            g.evaluate("document.querySelector('#screen .lookup-item').click()"); g.wait_for_timeout(400)
            if 'Upgraded to on-site' not in g.inner_text('#screen'): errs.append(name + ' tag on their page')
        b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-upgrade: all good'); sys.exit(1 if errs else 0)
