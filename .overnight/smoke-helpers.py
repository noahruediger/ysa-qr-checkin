# python3 .overnight/smoke-helpers.py [out] — Other > Helpers in a real browser, against the mock backend.
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/helpers'; os.makedirs(out, exist_ok=True); B = 'http://localhost:8781/'
fx = json.load(open(here + '/fixture.json')); H = ['First Name', 'Last Name', 'Tag', 'College', 'Block', 'Level', 'Room Number', 'Key', 'Fob Given', 'Check']
fx['Helpers'] = [H, ['Sam', 'Reed', 'AV', 'Cromwell', 'Lockley', 'Lower', '176', 'Room fob', False, ''], ['Pat & Lee', 'Doe', 'Medical', 'Cromwell', 'Lockley', 'Mid', '179', 'Master key', False, ''], ['Kim & Jo', 'Vale', 'Couple', 'Cromwell', 'Steele Craik', 'House', '216', 'Room fob', False, ''], ['Pat & Lee', 'Doe', 'Couple', 'Cromwell', 'Steele Craik', 'House', '220', 'Room fob', False, '']]
json.dump(fx, open('/tmp/hp-fixture.json', 'w')); errs = []
def ok(c, m): print('ok -' if c else 'FAIL -', m); errs.append(m) if not c else None
srv = subprocess.Popen(['node', here + '/mock-server.js', '8781'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/hp-fixture.json')); time.sleep(1.2)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        def phone(name, w=390, h=844):
            c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block'); c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','%sexec');localStorage.setItem('qrCheckinStaffName','%s');localStorage.setItem('qrCheckinStaffRole','Admin')" % (B, name))
            g = c.new_page(); g.on('pageerror', lambda e: errs.append('page error ' + str(e))); g.goto(B, wait_until='networkidle'); g.wait_for_timeout(1500)
            g.evaluate("document.querySelector('[data-action=selectTab][data-tab=other]').click()"); g.wait_for_timeout(200); g.evaluate("document.querySelector('[data-page=helpers]').click()"); g.wait_for_selector('.helper-row'); return c, g
        def given(): return [h['given'] for h in json.load(__import__('urllib.request').request.urlopen(B + 'exec?action=helpers'))['helpers']]
        c1, g = phone('One'); c2, k = phone('Two', 1280, 860); rows = g.locator('.helper-row')
        ok(rows.count() == 4 and rows.filter(has_text='Pat & Lee Doe').count() == 2, 'a couple in two rooms shows twice')
        rows.nth(3).evaluate('e => e.click()'); g.wait_for_timeout(1200); ok(given() == [False, False, False, True], 'only that room is ticked'); ok(rows.nth(1).get_attribute('aria-checked') == 'false' and rows.nth(3).get_attribute('aria-checked') == 'true', 'and shows it')
        k.wait_for_function("document.querySelectorAll('.helper-row')[3].getAttribute('aria-checked') === 'true'", timeout=15000); ok(True, 'the other phone sees it')
        c1.set_offline(True); rows.nth(0).evaluate('e => e.click()'); g.wait_for_timeout(900); ok(rows.nth(0).get_attribute('aria-checked') == 'true', 'offline tick stays on screen'); c1.set_offline(False); g.wait_for_timeout(9000); ok(given()[0] is True, 'and saves when back online')
        rows.nth(3).evaluate('e => e.click()'); g.wait_for_timeout(1200); ok(given() == [True, False, False, False], 'untick'); g.evaluate("document.querySelectorAll('.lostbar-x').forEach(x=>x.click())"); g.wait_for_timeout(300)
        g.screenshot(path=out + '/phone.png'); k.screenshot(path=out + '/laptop.png'); ok(g.evaluate('document.documentElement.scrollWidth') <= 390, 'fits a phone'); b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-helpers: all good'); sys.exit(1 if errs else 0)
