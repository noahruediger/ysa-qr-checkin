# python3 .overnight/smoke-helpers.py [out] — helpers in a real browser: page, search, quick print, lanyard, counts.
import json, os, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/helpers'; os.makedirs(out, exist_ok=True); B = 'http://localhost:8781/'
fx = json.load(open(here + '/fixture.json')); first = fx['Registrants'][1][fx['Registrants'][0].index('QR ID')]
H = ['QR ID', 'First Name', 'Last Name', 'Tag', 'College', 'Block', 'Level', 'Room Number', 'Key', 'Fob Received', 'Check']
fx['Helpers'] = [H, ['YSA-H001', 'Samwise', 'Reed', 'AV', 'Cromwell', 'Lockley', 'Lower', '176', 'Room fob', 'No', ''], ['YSA-H002', 'Patience', 'Zedd', 'Medical', 'Cromwell', 'Lockley', 'Mid', '179', 'Master key', 'No', ''], ['YSA-H003', 'Kimball', 'Zedd', 'Couple', 'Cromwell', 'Steele Craik', 'House', '216', 'Room fob', 'No', ''], [first, 'X', 'Y', 'Security', 'Cromwell', 'Lockley', 'Top', '180', 'Master key', '', '']]
json.dump(fx, open('/tmp/hp-fixture.json', 'w')); errs = []
def ok(c, m): print('ok -' if c else 'FAIL -', m); errs.append(m) if not c else None
srv = subprocess.Popen(['node', here + '/mock-server.js', '8781'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/hp-fixture.json')); time.sleep(1.2)
def api(): return json.load(urllib.request.urlopen(B + 'exec?action=list'))
def hp(i): return next(r for r in api()['helpers'] if r['id'] == i)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        c = b.new_context(viewport={'width': 1280, 'height': 900}, service_workers='block'); c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','%sexec');localStorage.setItem('qrCheckinStaffName','One');localStorage.setItem('qrCheckinStaffRole','Admin');window.__p=0;window.print=()=>{window.__p++}" % B)
        g = c.new_page(); g.on('pageerror', lambda e: errs.append('page error ' + str(e))); g.goto(B, wait_until='networkidle'); g.wait_for_timeout(1500); total = len(api()['registrants'])
        J = lambda s: (g.evaluate("s => document.querySelector(s).click()", s), g.wait_for_timeout(500))
        def search(t): J('[data-action=selectTab][data-tab=people]'); g.locator('#peopleSearch').evaluate("(e, t) => { e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); }", t); g.wait_for_timeout(700)
        J('[data-action=selectTab][data-tab=people]'); ok(g.inner_text('#peopleTotal').startswith(str(total) + ' '), 'the people count leaves helpers out')
        J('[data-action=selectTab][data-tab=other]'); J('[data-page=helpers]'); ok(g.locator('.pickup-row').count() == 4, 'helpers page lists everyone with a role, attendee included'); g.screenshot(path=out + '/page.png')
        J('[data-action=helperFob][data-id=YSA-H002]'); g.wait_for_timeout(900); ok(hp('YSA-H002')['fobGiven'] and '1 of 4' in g.inner_text('#screen'), 'fob tick saves'); J('[data-action=helperFob][data-id=YSA-H002]'); g.wait_for_timeout(1200); ok(not hp('YSA-H002')['fobGiven'] and not hp('YSA-H002')['checkedIn'], 'and unticks')
        search('zedd'); ok(g.locator('.lanyard-list .lookup-item').count() == 2, 'each half of a couple can be searched'); search('medical'); ok(g.locator('.lanyard-list .lookup-item', has_text='Patience Zedd').count() == 1, 'and by role'); g.screenshot(path=out + '/search.png')
        J('[data-action=scan][data-id=YSA-H002]'); t = g.inner_text('#screen'); ok('Fob received' in t and 'Check-in pack' not in t and 'Shirt' not in t and 'Fob label' not in t and 'Master key' in t, 'their page only asks for the fob'); g.screenshot(path=out + '/person.png')
        J('[data-action=personTab][data-tab=details]'); g.wait_for_timeout(700); ok('Steele' not in g.inner_text('#screen') and 'Lockley' in g.inner_text('#screen'), 'details tab')
        for i in ('YSA-H001', 'YSA-H002', 'YSA-H003', first): search(i); J('[data-action=scan][data-id="%s"]' % i); J('[data-action=quickPrint]')
        g.wait_for_timeout(1200); ok(hp('YSA-H002')['quickPrint'] == 'waiting', 'sent to quick print')
        J('[data-action=selectTab][data-tab=print]'); J('[data-action=printTab][data-tab=quick]'); g.wait_for_timeout(900); ok(g.locator('.quick-row').count() >= 4, 'all on the quick print list'); g.screenshot(path=out + '/quick.png')
        J('[data-action=generatePrint]'); g.wait_for_function('window.__p>0 || document.querySelector("[data-action=confirmYes]")', timeout=60000)
        if g.locator('[data-action=confirmYes]').count(): J('[data-action=confirmYes]')
        g.wait_for_function('window.__p > 0', timeout=15000); cards = g.evaluate("[...document.querySelectorAll('#printSheet .hold-front')].map(c => [c.querySelector('.hold-name').textContent, [...c.querySelectorAll('.hold-pill')].map(x => x.textContent).join('|')])"); d = dict(cards); print('   ', d)
        ok(d.get('Samwise Reed') == 'AV|ON-SITE' and d.get('Patience Zedd') == 'MEDICAL|ON-SITE MASTER KEY' and d.get('Kimball Zedd') == 'COUPLE|ON-SITE' and any(v.startswith('SECURITY|') for v in d.values()), 'role instead of team, and the master key label')
        ok(g.evaluate("[...document.querySelectorAll('#printSheet .hold-back .hold-diet')].filter(x => /Not asked/.test(x.textContent)).length") == 3, 'never claims a helper has no allergies')
        g.emulate_media(media='print'); g.pdf(path=out + '/cards.pdf', prefer_css_page_size=True); wide = g.evaluate("[...document.querySelectorAll('#printSheet .hold-front')].filter(c => { const a = c.getBoundingClientRect(), p = c.querySelector('.hold-pills'); return [...p.children].some(x => { const r = x.getBoundingClientRect(); return r.left < a.left + 2 || r.right > a.right - 2; }); }).length"); ok(wide == 0, 'labels fit the card'); g.emulate_media(media='screen')
        g.wait_for_timeout(2500); ok(hp('YSA-H001')['qrPrinted'] and hp('YSA-H001')['quickPrint'] == 'printed', 'marked printed'); ok(len(api()['registrants']) == total, 'nothing added to the attendees')
        g.set_viewport_size({'width': 390, 'height': 844}); J('[data-action=selectTab][data-tab=other]'); 
        if g.locator('[data-page=helpers]').count(): J('[data-page=helpers]')
        g.evaluate("document.querySelectorAll('.lostbar-x').forEach(x=>x.click())"); g.wait_for_timeout(300); g.screenshot(path=out + '/phone.png'); ok(g.evaluate('document.documentElement.scrollWidth') <= 390, 'fits a phone'); b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-helpers: all good'); sys.exit(1 if errs else 0)
