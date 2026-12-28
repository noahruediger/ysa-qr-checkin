"""python3 .overnight/smoke-stickers.py [out_dir] — envelope stickers: who gets one, order, page count,
start position, exact size on the A4 PDF, and that every QR on page 1 reads back as the right person."""
import subprocess, sys, time, os, json, copy
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/stickers'; os.makedirs(out, exist_ok=True)
H = ['QR ID', 'First Name', 'Last Name', 'Preferred Name', 'Ticket', 'College', 'Block', 'Room Number', 'Form Done']
rows = json.load(open(os.environ['PEOPLE'])) if os.environ.get('PEOPLE') else [['YSA-%04d' % (i + 1), 'First' + str(i), 'Van Lastname', 'Nick', 'On-site', ["St John's", "Women's", 'Cromwell'][i % 3], ['Edale', 'Sallyanne Atkinson', 'Begbie'][i % 3], str(300 - i) + ('A' if i % 5 == 0 else ''), 'Yes'] for i in range(150)]
extra = [['YSA-9001', 'Off', 'Siter', '', 'Off-site', '', '', '', 'Yes'], ['YSA-9002', 'No', 'Room', '', 'On-site', '', '', '', 'Yes']]
json.dump({'Registrants': [H] + rows + extra}, open('/tmp/st-fixture.json', 'w'))
srv = subprocess.Popen(['node', here + '/mock-server.js', '8768'], stdout=subprocess.PIPE, env=dict(os.environ, FIXTURE='/tmp/st-fixture.json')); time.sleep(1.2)
errs = []
def ok(c, m): print(('ok - ' if c else 'FAIL - ') + m); errs.append(m) if not c else None
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        for label, vp in (('phone', {'width': 390, 'height': 844}), ('laptop', {'width': 1440, 'height': 900})):
            c = b.new_context(viewport=vp, service_workers='block'); c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','http://localhost:8768/exec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin');window.__prints=0;window.print=function(){window.__prints++;};")
            g = c.new_page(); g.on('pageerror', lambda e: errs.append('pageerror %s' % e)); g.goto('http://localhost:8768/', wait_until='networkidle'); g.wait_for_timeout(1500)
            act = lambda a, e='': g.locator('[data-action="%s"]%s' % (a, e)).first
            act('selectTab', '[data-tab="print"]').click(); act('printTab', '[data-tab="stickers"]').click(); g.wait_for_timeout(700); g.screenshot(path=f'{out}/{label}.png')
        n = len(rows); btn = act('printStickers').inner_text(); ok(str(n) in btn and '%d sheets' % -(-n // 65) in btn, btn)
        ok(g.evaluate('document.fonts.check(\'700 20px "Sticker Sans"\')'), 'sticker font loaded')
        ok('No Room' in g.inner_text('#screen') and 'Off Siter' not in g.inner_text('#screen'), 'no-room note, off-site left out')
        act('printStickers').click(); g.wait_for_function('window.__prints===1'); g.emulate_media(media='print'); g.pdf(path=out + '/all.pdf', prefer_css_page_size=True)
        page1 = g.evaluate("Array.from(document.querySelectorAll('#printSheet .print-page')[0].querySelectorAll('[data-sticker]')).map(x=>x.getAttribute('data-sticker'))")
        over = g.evaluate("""Array.from(document.querySelectorAll('#printSheet [data-sticker]')).filter(x=>Array.from(x.querySelectorAll('text')).some(t=>{const q=t.getBBox();return q.x<5||q.x+q.width>60.2})).map(x=>x.getAttribute('data-sticker')+' '+Array.from(x.querySelectorAll('text')).map(t=>{const q=t.getBBox();return t.textContent+':'+q.x.toFixed(2)+'-'+(q.x+q.width).toFixed(2)}).join('|'))""")
        ok(not over, 'no text runs into the QR %s' % over[:5]); g.emulate_media(media='screen'); g.evaluate("window.dispatchEvent(new Event('afterprint'))")
        info = subprocess.run(['pdfinfo', out + '/all.pdf'], capture_output=True, text=True).stdout; ok('Pages:           %d' % -(-n // 65) in info and 'A4' in info, 'PDF pages and A4')
        subprocess.run(['pdftoppm', '-r', '300', '-f', '1', '-l', '1', '-png', '-singlefile', out + '/all.pdf', out + '/p1']); import cv2
        im = cv2.imread(out + '/p1.png', 0); s = 300 / 25.4; crops = []
        import base64, numpy as np
        for i, pid in enumerate(page1):
            x = (4.67 + (i % 5) * 40.64 + 22.3 - 1.5) * s; y = (10.9 + (i // 5) * 21.17 + 3.685 - 1.5) * s; q = im[int(y):int(y + 16.8 * s), int(x):int(x + 16.8 * s)]
            q = cv2.copyMakeBorder(q, 60, 60, 60, 60, cv2.BORDER_CONSTANT, value=255); crops.append(dict(id=pid, w=q.shape[1], h=q.shape[0], b=base64.b64encode(q.tobytes()).decode()))
        json.dump(crops, open('/tmp/st-crops.json', 'w'))
        r = subprocess.run(['node', '-e', "const j=require('%s/../vendor/jsQR.js');let g=0,bad=[];const d=JSON.parse(require('fs').readFileSync('/tmp/st-crops.json'));for(const c of d){const p=Buffer.from(c.b,'base64'),a=new Uint8ClampedArray(p.length*4);p.forEach((v,i)=>{a[4*i]=a[4*i+1]=a[4*i+2]=v;a[4*i+3]=255});const r=j(a,c.w,c.h);r&&r.data===c.id?g++:bad.push([c.id,r&&r.data])}console.log(g+'/'+d.length,JSON.stringify(bad))" % here], capture_output=True, text=True).stdout.strip(); print('QR at the exact printed spot:', r); open(out + '/qr.txt', 'w').write(r)
        ok(int(r.split('/')[0]) == len(page1), 'every QR on page 1 reads')
        ok('Did the stickers print' in g.inner_text('#screen'), 'asks if they printed'); act('stickersPrinted').click(); g.wait_for_timeout(1500)
        ok('Not printed yet (0)' in g.inner_text('#screen'), 'whole batch marked'); g.reload(wait_until='networkidle'); g.wait_for_timeout(1500); act('selectTab', '[data-tab="people"]').click(); act('scan', '[data-id="%s"]' % page1[0]).click(); g.wait_for_timeout(400)
        t = g.inner_text('.lanyard-prep'); ok(t.index('QR code attached') < t.index('Fob label printed') < t.index('Fob labelled') and t.count('Done') == 1, 'saved, and in the right place on the person page'); g.screenshot(path=out + '/person.png')
        act('selectTab', '[data-tab="print"]').click(); act('printTab', '[data-tab="stickers"]').click(); g.wait_for_timeout(400)
        act('stickersOff').click(); act('stickerCollege', '[data-value="Cromwell"]').click(); act('stickersOn').click(); g.fill('[data-sticker-num=start]', '60'); g.press('[data-sticker-num=start]', 'Tab'); g.wait_for_timeout(300)
        cr = sum(r[5] == 'Cromwell' for r in rows); ok('%d stickers' % cr in act('printStickers').inner_text() and '%d sheet' % -(-(cr + 59) // 65) in act('printStickers').inner_text(), 'Cromwell only from sticker 60: ' + act('printStickers').inner_text()); g.screenshot(path=out + '/laptop2.png'); b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-stickers: all good'); sys.exit(1 if errs else 0)
