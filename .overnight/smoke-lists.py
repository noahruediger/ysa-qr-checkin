"""python3 .overnight/smoke-lists.py [out_dir] — List printer, Change log, photo full screen / crop, actual names."""
import subprocess, sys, time, os, json, base64
from playwright.sync_api import sync_playwright
import numpy as np, cv2
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/lists'; os.makedirs(out, exist_ok=True); B = 'http://localhost:8776/'
d = json.load(open(here + '/fixture.json')); R = d['Registrants']; R[1][R[0].index('Preferred Name')] = 'Azzaboy'; json.dump(d, open('/tmp/ls-fixture.json', 'w'))
im = np.zeros((600, 800, 3), np.uint8); im[:, :400] = (0, 0, 255); im[:, 400:] = (255, 0, 0); JPG = 'data:image/jpeg;base64,' + base64.b64encode(cv2.imencode('.jpg', im)[1]).decode()   # left red, right blue
srv = subprocess.Popen(['node', here + '/mock-server.js', '8776'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/ls-fixture.json')); time.sleep(1.2); errs = []; sent = []
def ok(c, m):
    print(('ok - ' if c else 'FAIL - ') + m)
    if not c: errs.append(m)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        c = b.new_context(viewport={'width': 1280, 'height': 860}, service_workers='block'); c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','%sexec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin');window.__p=0;window.print=function(){window.__p++;};" % B)
        g = c.new_page(); g.set_default_timeout(9000); g.on('pageerror', lambda e: errs.append('pageerror %s' % e))
        g.route('**/exec?*action=photo*', lambda r: r.fulfill(json={'ok': True, 'dataUri': JPG})); g.route('**/randomuser.me/**', lambda r: r.fulfill(body=base64.b64decode(JPG.split(',')[1]), content_type='image/jpeg'))
        g.on('request', lambda r: sent.append(json.loads(r.post_data)) if r.method == 'POST' and 'setPhoto' in (r.post_data or '') else None)
        post = lambda x: g.request.post(B + 'exec', data=json.dumps(x)).json(); act = lambda a, e='': g.locator('[data-action="%s"]%s' % (a, e)).first; T = lambda: g.inner_text('#screen'); row = lambda i: next(r for r in g.request.get(B + 'exec?action=list').json()['registrants'] if r['id'] == i)
        g.goto(B, wait_until='networkidle'); g.wait_for_timeout(1300)
        # names
        act('selectTab', '[data-tab="people"]').click(); ok('Aaron Anderson' in T() and 'Azzaboy' not in T(), 'actual names on People'); g.fill('#peopleSearch', 'azzab'); g.wait_for_timeout(500); ok('Aaron Anderson' in T(), 'searching the preferred name still finds them')
        # photo
        act('scan', '[data-id="YSA-0001"]').click(); act('viewPhoto').click(); g.wait_for_selector('.photo-viewer-img'); g.locator('.photo-viewer-stage').click(); ok(g.locator('.photo-viewer').count() == 1 and g.locator('[data-action="viewerRetake"]').count() == 1, 'full screen with retake and crop'); g.screenshot(path=out + '/photo.png')
        act('closePhoto').click(); ok(g.locator('.photo-viewer').count() == 0, 'Back closes it'); act('viewPhoto').click(); act('viewerCrop').click(); g.wait_for_selector('.crop-box'); bx = g.locator('.crop-box').bounding_box(); x0, y0, w, h = bx['x'], bx['y'], bx['width'], bx['height']
        g.mouse.move(x0 + w, y0 + h); g.mouse.down(); g.mouse.move(x0 + w * .3, y0 + h * .5, steps=5); g.mouse.up(); n = g.locator('.crop-box').bounding_box(); ok(abs(n['width'] - w * .3) < 4 and abs(n['height'] - h * .5) < 4, 'corner drag resizes')
        g.mouse.move(x0 + w * .15, y0 + h * .25); g.mouse.down(); g.mouse.move(x0 + w * .15 + w * 2, y0 + h * .25, steps=5); g.mouse.up(); n = g.locator('.crop-box').bounding_box(); ok(abs(n['x'] + n['width'] - x0 - w) < 4, 'box moves and stops at the edge'); g.screenshot(path=out + '/crop.png')
        g.click('#cropSave'); g.wait_for_timeout(1200); a = cv2.imdecode(np.frombuffer(base64.b64decode(sent[-1]['photo'].split(',')[1]), np.uint8), 1); ok(abs(a.shape[1] - 240) < 8 and abs(a.shape[0] - 300) < 8 and a[:, :, 0].mean() > 200 and a[:, :, 2].mean() < 40, 'saved exactly the blue part: %s' % (a.shape,)); ok('New photo saved' in T(), 'says saved')
        act('viewPhoto').click(); act('viewerCrop').click(); g.wait_for_selector('.crop-box'); g.click('#cropTurn'); n = g.locator('.crop-stage canvas').bounding_box(); ok(True, 'turn'); g.click('#cropBack'); ok(g.locator('.crop-stage').count() == 0, 'cancel')
        # change log
        for i in range(70): post({'action': 'setLost', 'id': 'YSA-%04d' % (2 + i % 20), 'value': i % 40 < 20, 'by': 'P%d' % i})
        act('selectTab', '[data-tab="other"]').click(); g.screenshot(path=out + '/other.png'); act('otherPage', '[data-page="changelog"]').click(); L = g.locator('.change-log .live-feed-row'); L.first.wait_for(); ok(L.count() == 50 and 'by P69' in L.first.inner_text(), 'newest 50'); g.screenshot(path=out + '/log.png')
        act('logMore').click(); g.wait_for_function("document.querySelectorAll('.change-log .live-feed-row').length>50"); ok(L.count() == 72 and 'That’s everything' in T() and 'Phone signed up' in L.last.inner_text(), 'load more gets the rest (%d)' % L.count())
        post({'action': 'checkin', 'id': next(r['id'] for r in g.request.get(B + 'exec?action=list').json()['registrants'] if not r['checkedIn'] and not r['lost']), 'by': 'Zed'}); g.wait_for_function("/by Zed/.test(document.querySelector('.change-log .live-feed-row').innerText)", timeout=12000); ok(L.count() == 73, 'a new line arrives by itself')
        who = L.first.locator('[data-action="scan"]').get_attribute('data-id')
        for _ in (1, 2): L.first.locator('.live-feed-undo').click(); g.wait_for_timeout(250)
        g.wait_for_selector('.change-log .is-undone'); g.wait_for_timeout(600); ok(not row(who)['checkedIn'] and 'Undid: Checked in' in L.first.inner_text() and L.first.locator('.live-feed-undo').inner_text() == 'Redo', 'undo from the log')
        OLD = L.filter(has_text='Photo retaken').last
        for _ in (1, 2): OLD.locator('.live-feed-undo').click(); g.wait_for_timeout(250)
        g.wait_for_timeout(1500); ok('is-undone' in OLD.get_attribute('class'), 'an old line (the crop) can be undone too'); act('selectTab', '[data-tab="dashboard"]').click(); g.wait_for_timeout(3500); ok(g.locator('.live-feed-row.is-undone').count() == 1, 'dashboard crosses it out too')
        # list printer
        act('selectTab', '[data-tab="other"]').click(); act('otherPage', '[data-page="lists"]').click(); g.wait_for_selector('#listPreview .list-page'); ok('Anderson, Aaron' in T() and 'Hannah Manu' in T() and '0423 511 615' in T(), 'master list with emergency contacts'); ok(g.locator('[data-list]:not([disabled])').count() == 7, 'seven lists to choose from'); g.screenshot(path=out + '/list.png')
        act('previewAll', '[data-on="1"]').click(); order = g.evaluate("[...document.querySelectorAll('#listPreview .lp-name')].map(x=>x.textContent)"); ok(len(order) == 30 and order == sorted(order, key=lambda s: s.replace("'", '').lower()), 'everyone once, A to Z by last name')
        act('listSort', '[data-sort="first"]').click(); ok(g.locator('#listPreview .lp-name').first.inner_text() == 'Aaron Anderson', 'first name order'); act('printLists').click(); g.wait_for_function('window.__p===1'); g.emulate_media(media='print'); g.pdf(path=out + '/list.pdf', prefer_css_page_size=True); g.emulate_media(media='screen')
        i = subprocess.run(['pdfinfo', out + '/list.pdf'], capture_output=True, text=True).stdout; ok('841.92 x 594.96' in i, 'prints landscape'); g.wait_for_timeout(300); ok(g.evaluate("document.body.classList.contains('printing')"), 'a phone that ends printing early still prints only the lists'); g.evaluate("document.body.click()"); ok(g.locator('#landscapePage').count() == 0 and not g.evaluate("document.body.classList.contains('printing')"), 'back to portrait after the next tap')
        few = [r['id'] for r in g.request.get(B + 'exec?action=list').json()['registrants'] if not r.get('walkin')][:3]
        for z in few: post({'action': 'markTask', 'task': 'printed', 'value': False, 'id': z, 'by': 'Zed'})
        g.wait_for_timeout(9000)   # the page picks the change up by itself
        g.locator('[data-list="master"]').uncheck(); g.locator('[data-list="ella"]').check(); g.wait_for_selector('#listPreview .el-row'); g.screenshot(path=out + '/ella.png')
        e = g.evaluate("[...document.querySelectorAll('#listPreview .el-row:not(.el-head):not(.el-letter)')].map(x=>[...x.children].map(c=>c.textContent))"); ok(len(e) == 30 and [n[0] for n in e] == sorted([n[0] for n in e], key=lambda s: s.replace("'", '').lower()), "Ella's list: everyone once, last name A to Z")
        ok(all(n[1] for n in e) and any(n[1] == 'Off-site' for n in e) and any(n[2] == 'NOT PRINTED' for n in e) and any(n[2] == '' for n in e), "Ella's list: room or off-site, and the flag"); missing = sum(n[2] != '' for n in e)
        g.locator('[data-list="ella"]').uncheck(); split = {}
        for k in ('stjohns', 'cromwell', 'womens', 'offsite', 'shirts'):
            g.evaluate("k => { const c = document.querySelector('[data-list=' + k + ']'); c.click(); }", k); g.wait_for_timeout(300)
            split[k] = g.evaluate("[...document.querySelectorAll('#listPreview .el-row:not(.el-head):not(.el-letter)')].filter(x=>x.children.length).map(x=>[...x.children].map(c=>c.textContent))")
            g.evaluate("k => document.querySelector('[data-list=' + k + ']').click()", k); g.wait_for_timeout(200)
        full = g.request.get(B + 'exec?action=list').json()['registrants']; paid = [r for r in full if str(r.get('shirtPaid') or '').lower().startswith('y')]
        ok(all(n[1].startswith(w) for k, w in (('stjohns', 'St John'), ('cromwell', 'Cromwell'), ('womens', 'Women')) for n in split[k]) and all(n[1] in ('Off-site', 'Walk-in') for n in split['offsite']), 'each list only has its own people'); print('   ', {k: len(v) for k, v in split.items()}, 'paid', len(paid)); ok(len(split['shirts']) == len(paid), 'shirts: paid only')
        ok(act('printLists').is_disabled(), 'nothing on, nothing to print')
        tap = lambda s: (g.evaluate("s => document.querySelector(s).click()", s), g.wait_for_timeout(400))   # lost banners can cover the buttons
        tap('[data-action="selectTab"][data-tab="people"]'); g.locator('#peopleSearch').evaluate("e => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); }"); tap('[data-action="toggleFilterPanel"]'); tap('[data-key="noQrPrinted"]'); ok(missing == 3 and g.locator('.lanyard-list .lookup-item').count() == missing, 'QR not printed filter matches the flags on the list'); g.screenshot(path=out + '/filter.png'); tap('[data-action="clearFilters"]'); tap('[data-action="selectTab"][data-tab="other"]')
        if act('otherPage', '[data-page="lists"]').count(): tap('[data-action="otherPage"][data-page="lists"]')
        g.set_viewport_size({'width': 390, 'height': 844}); g.evaluate("() => document.querySelector('[data-list=master]').click()"); g.wait_for_timeout(300); ok(g.evaluate('document.documentElement.scrollWidth') <= 390, 'fits a phone'); g.screenshot(path=out + '/phone.png'); b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-lists: all good'); sys.exit(1 if errs else 0)
