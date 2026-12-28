"""python3 .overnight/smoke-week.py [out_dir] — convention-week features end to end against the mock
server: filters + count + load more, check-in lists, retake photo (fake webcam), quick print, desk
sign-up both ways (staff form, and the QR link on a second 'phone'), no-lanyard list, access levels."""
import subprocess, sys, time, os, json, copy
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/week'; os.makedirs(out, exist_ok=True)
d = json.load(open(here + '/fixture.json')); h = d['Registrants'][0]; h += ['Form Done']; base = [r + ['Yes'] for r in d['Registrants'][1:]]
rows = []
for i in range(450):
    r = copy.copy(base[i % len(base)]); r += [''] * (len(h) - len(r)); r[h.index('QR ID')] = 'YSA-%04d' % (i + 1); r[h.index('Last Name')] += str(i + 1); r[h.index('Photo URL')] = ''
    if i % 3: r[h.index('T-Shirt Colour')] = r[h.index('T-Shirt Size')] = ''
    rows.append(r)
d['Registrants'] = [h] + rows
sh = ['Name', 'Role', 'Device', 'First Connected', 'Last Seen', 'Device ID', 'Last Active', 'Status', 'Approved By', 'Approved At']
d['Staff'] = [sh, ['Noah', 'Super Admin', 'PC', '', '', 'DSUPER', '', 'Approved', '', ''], ['Ella', 'Admin', 'Mac', '', '', 'DADMIN', '', 'Approved', '', ''], ['Newbie', 'Coordinator', 'Phone', '', '', 'DNEW', '', 'Pending', '', '']]
json.dump(d, open('/tmp/week-fixture.json', 'w'))
srv = subprocess.Popen(['node', here + '/mock-server.js', '8767'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/week-fixture.json', APPROVALS='1')); time.sleep(1.2)
errs = []; J = "localStorage.setItem('qrCheckinBackendUrl','http://localhost:8767/exec');localStorage.setItem('qrCheckinStaffName','%s');localStorage.setItem('qrCheckinStaffRole','Admin');localStorage.setItem('qrCheckinDeviceId','%s');"
def ok(c, m): print(('ok - ' if c else 'FAIL - ') + m); errs.append(m) if not c else None
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
        def page(name, dev, vp={'width': 1440, 'height': 900}, **k):
            c = b.new_context(viewport=vp, service_workers='block', permissions=['camera'], **k); c.add_init_script(J % (name, dev) + "window.__prints=0;window.print=function(){window.__prints++;};")
            g = c.new_page(); g.on('pageerror', lambda e: errs.append('pageerror %s' % e)); g.goto('http://localhost:8767/', wait_until='networkidle'); g.wait_for_timeout(1200); return g
        g = page('Noah', 'DSUPER')
        act = lambda a, extra='': g.locator('[data-action="%s"]%s' % (a, extra)).first
        tab = lambda t: (act('selectTab', '[data-tab="%s"]' % t).click(), g.wait_for_timeout(300))
        tab('people'); ok(g.inner_text('#peopleTotal') == '450 people', 'total ' + g.inner_text('#peopleTotal'))
        n = lambda: g.locator('.people-main [data-action="scan"]').count()
        ok(n() == 200, 'first 200'); act('loadMorePeople').click(); act('loadMorePeople').click(); ok(n() == 450 and act('loadMorePeople').count() == 0, 'load more to the end')
        act('toggleFilterPanel').click(); act('setFilter', '[data-key="gender"][data-value="female"]').click(); act('setFilter', '[data-key="stay"][data-value="off"]').click()
        want = sum(1 for r in rows if r[h.index('Gender')] == 'Female' and not r[h.index('On-site / Off-site')].startswith('On'))
        ok(g.inner_text('#peopleTotal') == '%d of 450 people' % want, 'filtered count ' + g.inner_text('#peopleTotal')); g.screenshot(path=out + '/filters.png')
        act('clearFilters').click(); act('toggleFilterPanel').click()
        # person: YSA-0001 on-site with a shirt
        act('scan', '[data-id="YSA-0001"]').click(); g.wait_for_timeout(300); g.screenshot(path=out + '/person.png', full_page=True)
        t = g.inner_text('#screen')
        for s in ['QR code printed', 'QR code attached', 'Fob labelled', '(Including water bottle)', 'Fob received', 'Shirt received', 'Retake photo' if False else 'Take photo']: ok(s in t, 'shows ' + s)
        for k in ['pack', 'fobgiven', 'shirt']:
            ok('Not checked in' in g.inner_text('#screen'), 'not in before ' + k); act('askTask', '[data-task="%s"]' % k).click(); act('confirmYes').click(); g.wait_for_timeout(500)
        ok('Not checked in' not in g.inner_text('#screen'), 'checked in after all three')
        act('retakePhoto').click(); g.wait_for_selector('#camShoot:not([disabled])'); g.wait_for_timeout(400); g.screenshot(path=out + '/webcam.png'); g.click('#camShoot'); g.wait_for_timeout(1200)
        ok('New photo saved' in g.inner_text('#screen'), 'photo saved'); act('quickPrint').click(); g.wait_for_timeout(500); ok('On quick print list' in g.inner_text('#screen'), 'on quick list'); g.screenshot(path=out + '/person2.png')
        # sign up, staff form
        tab('other'); g.screenshot(path=out + '/other.png'); act('openSignup').click(); g.fill('[data-draft=firstName]', 'Desk'); g.fill('[data-draft=lastName]', 'Person')
        act('signupPick', '[data-value="Female"]').click(); act('signupPick', '[data-value="On-site"]').click(); ok(g.input_value('[data-draft=firstName]') == 'Desk', 'draft kept'); g.screenshot(path=out + '/signup.png')
        act('signupGo', '[data-mode="here"]').click(); g.wait_for_selector('[data-draft=mobile]'); g.fill('[data-draft=mobile]', '0400111222'); g.fill('[data-draft=emergencyName]', 'Mum'); g.fill('[data-draft=emergencyPhone]', '0400333444'); g.screenshot(path=out + '/reghere.png')
        act('regHereSave').click(); g.wait_for_timeout(900); ok('YSA-0451' in g.inner_text('#screen') and 'Registered' in g.inner_text('#screen'), 'staff sign-up done')
        # duplicate, then QR on their own phone
        tab('other'); act('openSignup').click(); g.fill('[data-draft=firstName]', 'desk'); g.fill('[data-draft=lastName]', 'person'); act('signupPick', '[data-value="Male"]').click(); act('signupPick', '[data-value="Off-site"]').click()
        act('signupGo', '[data-mode="phone"]').click(); g.wait_for_timeout(600); ok('already on the Sheet' in g.inner_text('#screen'), 'duplicate caught'); g.screenshot(path=out + '/dupe.png')
        g.fill('[data-draft=firstName]', 'Qrcode'); act('signupGo', '[data-mode="phone"]').click(); g.wait_for_selector('#regLinkField'); g.wait_for_timeout(300); g.screenshot(path=out + '/regqr.png')
        link = g.input_value('#regLinkField').replace('https%3A%2F%2Fscript.google.com%2Fmacros%2Fs%2FTEST%2Fexec', 'http%3A%2F%2Flocalhost%3A8767%2Fexec')
        ph = b.new_context(viewport={'width': 390, 'height': 844}).new_page(); ph.goto(link); ph.wait_for_selector('#form:not([hidden])'); ok('Hi Qrcode' in ph.inner_text('#hello'), 'their page opens')
        ph.fill('#mobile', '0400555666'); ph.fill('#emergencyName', 'Dad'); ph.fill('#emergencyPhone', '0400777888'); ph.set_input_files('#photo', os.path.join(here, '..', 'icons', 'icon-512.png')); ph.wait_for_timeout(500); ph.click('#submit'); ph.wait_for_selector('#done:not([hidden])')
        g.wait_for_timeout(5500); ok('Registered' in g.inner_text('#screen') and 'YSA-0452' in g.inner_text('#screen'), 'desk screen turns green by itself')
        # quick print
        tab('print'); g.screenshot(path=out + '/print.png'); act('printTab', '[data-tab="quick"]').click(); g.wait_for_timeout(900); ok(g.locator('.quick-row').count() == 3, 'three waiting'); ok(g.locator('#presetSelect-quick').input_value() == 'holder1', 'one-sided default'); g.screenshot(path=out + '/quick.png')
        act('generatePrint').click(); g.wait_for_function('window.__prints>0 || document.querySelector("[data-action=confirmYes]")', timeout=60000)
        if act('confirmYes').count(): act('confirmYes').click(); g.wait_for_function('window.__prints>0')
        g.emulate_media(media='print'); g.pdf(path=out + '/quick.pdf', prefer_css_page_size=True); g.emulate_media(media='screen')
        g.wait_for_timeout(500); ok('Print again' in g.inner_text('#screen') and 'Nobody waiting' in g.inner_text('#screen'), 'moved to printed'); act('printTab', '[data-tab="lanyards"]').click(); ok('Print lanyards' in g.inner_text('#screen'), 'back to the main list'); ok(g.locator('#presetSelect-lanyard').input_value() == 'holder', 'main layout untouched')
        tab('other'); act('otherPage', '[data-page="notready"]').click(); g.wait_for_timeout(200); ok('without a lanyard' in g.inner_text('#screen'), 'no lanyard list'); g.screenshot(path=out + '/notready.png')
        tab('settings'); g.wait_for_timeout(500); ok(act('approveStaff').count() == 1, 'super admin can approve'); g.screenshot(path=out + '/settings.png'); act('approveStaff').click(); g.wait_for_timeout(500)
        a = page('Ella', 'DADMIN'); a.locator('[data-action="selectTab"][data-tab="settings"]').first.click(); a.wait_for_timeout(600); ok(a.locator('[data-action="denyStaff"]').count() == 0 and a.locator('[data-action="askResetCheckins"][disabled]').count() == 0, 'admin: no approve buttons, resets still on')
        m = page('Ella', 'DADMIN', {'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        m.locator('[data-action="selectTab"][data-tab="people"]').first.click(); m.locator('[data-action="scan"]').first.click(); m.wait_for_timeout(400); m.screenshot(path=out + '/phone-person.png')
        with m.expect_file_chooser() as fc: m.locator('[data-action="retakePhoto"]').click()
        fc.value.set_files(os.path.join(here, '..', 'icons', 'icon-512.png')); m.wait_for_timeout(1200); ok('New photo saved' in m.inner_text('#screen'), 'phone camera photo saved')
        c = b.new_context(viewport={'width': 390, 'height': 844}); c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','http://localhost:8767/exec')"); w = c.new_page(); w.goto('http://localhost:8767/'); w.wait_for_selector('#staffRoleSelect'); w.wait_for_timeout(300)
        ok(w.locator('#staffRoleSelect option').all_inner_texts()[1:] == ['Admin', 'Logistics', 'Security', 'Coordinator', 'Other'], 'role options'); b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-week: all good'); sys.exit(1 if errs else 0)
