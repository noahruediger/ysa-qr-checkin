# python3 .overnight/smoke-late.py - Other > Late check-in: order, times, who has arrived.
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); B = 'http://localhost:8785/'; errs = []
fx = json.load(open(here + '/fixture.json')); R = fx['Registrants']; ci = R[0].index('Checked In'); R[0].append('Late Check-in'); [r.append('') for r in R[1:]]
out = [r for r in R[1:] if r[ci] != 'Yes' and str(r[0]).startswith('YSA-0')][:3]; inn = [r for r in R[1:] if r[ci] == 'Yes'][0]
out[0][-1] = 'Around 9 PM'; out[1][-1] = 'Around 7 PM'; out[2][-1] = 'No'; inn[-1] = 'Around 6 PM'; json.dump(fx, open('/tmp/late-fixture.json', 'w')); q = R[0].index('QR ID')
srv = subprocess.Popen(['node', here + '/mock-server.js', '8785'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/late-fixture.json')); time.sleep(1.2)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); c = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
        c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','%sexec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin')" % B)
        g = c.new_page(); g.on('pageerror', lambda e: errs.append(str(e))); g.goto(B, wait_until='networkidle'); g.wait_for_timeout(1500); J = lambda s: (g.evaluate("s => document.querySelector(s).click()", s), g.wait_for_timeout(400))
        J('[data-action=selectTab][data-tab=other]'); g.evaluate("document.querySelectorAll('.lostbar-x').forEach(x=>x.click())")
        if '2 still to come' not in g.inner_text('[data-page=late]'): errs.append('menu count ' + g.inner_text('[data-page=late]'))
        J('[data-page=late]'); g.screenshot(path='/tmp/late.png'); ids = g.evaluate("[...document.querySelectorAll('#screen .lookup-item')].map(x=>x.dataset.id)")
        if ids != [out[1][q], out[0][q], inn[q]]: errs.append('order ' + str(ids))
        J('#screen .lookup-item'); 
        if 'Late: Around 7 PM' not in g.inner_text('#screen'): errs.append('tag on their page')
        b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-late: all good'); sys.exit(1 if errs else 0)
