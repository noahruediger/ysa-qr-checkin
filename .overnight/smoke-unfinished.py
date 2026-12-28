"""python3 .overnight/smoke-unfinished.py [out_dir] — a ticket holder who never registered gets the normal person page
(trash card, lanyard ticks, quick print), with check-in locked, and turns green when staff fill in the form."""
import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/unfinished'; os.makedirs(out, exist_ok=True)
d = json.load(open(here + '/fixture.json')); h = d['Registrants'][0]; w = len(h)
if 'Form Done' not in h: h.append('Form Done')
for i, r in enumerate(d['Registrants'][1:]):
    r += [''] * (len(h) - len(r)); r[h.index('Form Done')] = 'No' if i == 0 else 'Yes'
    if i == 0: r[h.index('QR ID')] = 'YSA-0001'; r[h.index('QR Printed')] = 'Yes'
json.dump(d, open('/tmp/un-fixture.json', 'w'))
srv = subprocess.Popen(['node', here + '/mock-server.js', '8770'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/un-fixture.json')); time.sleep(1.2); errs = []
def ok(c, m):
    print(('ok - ' if c else 'FAIL - ') + m)
    if not c: errs.append(m)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        for label, vp in (('phone', {'width': 390, 'height': 844}), ('laptop', {'width': 1440, 'height': 900})):
            c = b.new_context(viewport=vp, service_workers='block'); c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','http://localhost:8770/exec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin');")
            g = c.new_page(); g.set_default_timeout(8000); g.on('pageerror', lambda e: errs.append('pageerror %s' % e))
            def go(): g.goto('http://localhost:8770/', wait_until='networkidle'); g.wait_for_timeout(1500); act('selectTab', '[data-tab="people"]').click(); act('scan', '[data-id="YSA-0001"]').click(); g.wait_for_timeout(500)
            act = lambda a, e='': g.locator('[data-action="%s"]%s' % (a, e)).first
            T = lambda: g.inner_text('#screen')
            go(); g.screenshot(path=f'{out}/{label}.png', full_page=True)
            if label == 'phone': continue  # just the screenshot
            ok(all(x in T() for x in ['Never registered', 'Form not done', 'Trash card', 'Mark as lost', 'QR code printed', 'CHECK-IN LIST', 'Details']), 'full page plus the never registered banner')
            ok(all(x.is_disabled() for x in g.locator('[data-action="askTask"]').all()) and 'Locked until' in T(), 'check-in ticks locked')
            act('regQr').click(); g.wait_for_timeout(800); ok(g.locator('#regQrBox canvas').count() == 1, 'QR for their phone'); act('regQr').click(); ok(g.locator('#regQrBox').count() == 0, 'QR hides again')
            act('toggleLanyard', '[data-task="qr"]').click(); g.wait_for_timeout(800); ok(act('toggleLanyard', '[data-task="qr"]').get_attribute('aria-checked') == 'true', 'lanyard tick works')
            act('askTrashCard').click(); act('confirmYes').click(); g.wait_for_timeout(900); go()
            ok(all(act('toggleLanyard', '[data-task="%s"]' % k).get_attribute('aria-checked') == 'false' for k in ('printed', 'qr')) and 'not yet printed' in T(), 'trash card saved to the Sheet')
            act('personTab', '[data-tab="details"]').click(); g.wait_for_timeout(800); ok('Never registered' in T() and g.locator('.detail-row').count() > 0, 'details tab works'); act('personTab', '[data-tab="checkin"]').click()
            act('regHere').click()
            for k, v in (('mobile', '0400111222'), ('emergencyName', 'Mum'), ('emergencyPhone', '0400333444')): g.fill('[data-draft=%s]' % k, v)
            g.wait_for_timeout(4500); ok(g.input_value('[data-draft=mobile]') == '0400111222', 'form keeps what was typed'); g.screenshot(path=out + '/form.png')
            act('regHereSave').click(); g.wait_for_timeout(1200); ok('Never registered' not in T() and 'Registered' in T() and not act('askTask').is_disabled(), 'green and check-in unlocked once registered')
        b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-unfinished: all good'); sys.exit(1 if errs else 0)
