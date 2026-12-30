"""python3 .overnight/smoke-undo.py [out_dir] — Undo buttons on the Dashboard's Live activity list."""
import subprocess, sys, time, os
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/undo'; os.makedirs(out, exist_ok=True); B = 'http://localhost:8774/'
srv = subprocess.Popen(['node', here + '/mock-server.js', '8774'], stdout=subprocess.PIPE); time.sleep(1.2); errs = []
def ok(c, m):
    print(('ok - ' if c else 'FAIL - ') + m)
    if not c: errs.append(m)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        def page(w, h):
            c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block'); c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','%sexec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin');" % B)
            g = c.new_page(); g.set_default_timeout(9000); g.on('pageerror', lambda e: errs.append('pageerror %s' % e)); g.goto(B, wait_until='networkidle'); g.wait_for_timeout(1500); return g
        g = page(1440, 900); post = lambda d: g.request.post(B + 'exec', data=__import__('json').dumps(d)).json(); row = lambda i: next(r for r in g.request.get(B + 'exec?action=list').json()['registrants'] if r['id'] == i)
        ids = ['YSA-%04d' % i for i in range(1, 21)]
        for i in ids: post({'action': 'setQuickPrint', 'id': i, 'value': True, 'by': 'Noah'})
        post({'action': 'markPrinted', 'ids': ids, 'by': 'Noah'}); WHO = next(r['id'] for r in g.request.get(B + 'exec?action=list').json()['registrants'] if not r['checkedIn'] and r['id'] > 'YSA-0020'); post({'action': 'checkin', 'id': WHO, 'by': 'Ella'})
        g.locator('[data-action="selectTab"][data-tab="dashboard"]').first.click(); R = lambda t: g.locator('.live-feed-row', has_text=t).first
        R('20 lanyards printed').wait_for(); btn = R('20 lanyards printed').locator('.live-feed-undo'); ok(btn.inner_text() == 'Undo', 'undo button on the print'); btn.click(); g.wait_for_timeout(200)
        ok(R('20 lanyards printed').locator('.live-feed-undo').inner_text() == 'Sure?' and row('YSA-0002')['quickPrint'] == 'printed', 'first tap only asks'); g.screenshot(path=out + '/1.png')
        R('20 lanyards printed').locator('.live-feed-undo').click(); g.wait_for_selector('.live-feed-row.is-undone'); ok(row('YSA-0002')['quickPrint'] == 'waiting', 'all back on the quick print list'); ok('Undone for 20 people' in g.inner_text('#screen'), 'says how many')
        g.wait_for_timeout(500); u = R('Undid: 20 lanyards printed'); ok(u.locator('.live-feed-undo').inner_text() == 'Redo', 'undo shows in the list with Redo'); ok(g.locator('.live-feed-row.is-undone .live-feed-undo').count() == 0, 'no second undo'); g.screenshot(path=out + '/2.png')
        g.evaluate("() => { document.querySelector('.live-feed-list').scrollTop = 400; }"); g.locator('.live-feed-row').nth(12).locator('.live-feed-undo').click(); g.wait_for_timeout(300); ok(g.evaluate("document.querySelector('.live-feed-list').scrollTop") > 300, 'list stays where it was scrolled'); g.wait_for_timeout(5200)
        n = R('Checked in'); n.locator('.live-feed-undo').click(); g.wait_for_timeout(5600); ok(R('Checked in').locator('.live-feed-undo').inner_text() == 'Undo', 'Sure? goes away by itself')
        g2 = page(390, 844); g2.locator('[data-action="selectTab"][data-tab="dashboard"]').first.click(); g2.wait_for_selector('.live-feed-row.is-undone'); g2.locator('.live-feed').scroll_into_view_if_needed(); g2.screenshot(path=out + '/3.png'); ok(g2.evaluate('document.documentElement.scrollWidth') <= 390, 'fits a phone, other phones see it crossed out')
        for _ in (1, 2): R('Checked in').locator('.live-feed-undo').click(); g.wait_for_timeout(200)
        g.wait_for_timeout(900); ok(not row(WHO)['checkedIn'], 'check-in undone'); ok('Undone for' in g.inner_text('#screen'), 'names the person'); R('Undid: Checked in').locator('.live-feed-item').click(); g.wait_for_timeout(300); ok(WHO in g.inner_text('#screen'), 'tapping the line still opens them'); b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-undo: all good'); sys.exit(1 if errs else 0)
