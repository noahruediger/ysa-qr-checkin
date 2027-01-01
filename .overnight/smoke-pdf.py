# python3 .overnight/smoke-pdf.py [out] - quick print > Make PDF on a phone: real A4 PDF, no print dialog, marked printed even when the Sheet is slow.
import json,os,subprocess,sys,time,urllib.request
from playwright.sync_api import sync_playwright
here=os.path.dirname(os.path.abspath(__file__));out=sys.argv[1] if len(sys.argv)>1 else '/tmp/pdf';os.makedirs(out,exist_ok=True);B='http://localhost:8792/';errs=[]
def ok(c,m): print('ok -' if c else 'FAIL -',m); errs.append(m) if not c else None
fx=json.load(open(here+'/fixture.json'));H=fx['Registrants'][0];ix=lambda n:H.index(n)
ids=[r[0] for r in fx['Registrants'][1:] if str(r[0]).startswith('YSA-0')][:3]
import base64,io
from PIL import Image,ImageDraw
im=Image.new('RGB',(600,800),(200,120,60));ImageDraw.Draw(im).ellipse((150,200,450,600),fill=(60,90,200));bio=io.BytesIO();im.save(bio,'JPEG');photo=bio.getvalue()
srv=subprocess.Popen(['node',here+'/mock-server.js','8792'],stdout=subprocess.DEVNULL,env=dict(os.environ,FIXTURE=here+'/fixture.json'));time.sleep(1.3)
post=lambda d: urllib.request.urlopen(urllib.request.Request(B+'exec',data=json.dumps(d).encode())).read()
people=lambda: {r['id']:r for r in json.load(urllib.request.urlopen(B+'exec?action=list'))['registrants']}
try:
  for i in ids: post({'action':'setQuickPrint','id':i,'value':True})
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    c=b.new_context(service_workers='block',viewport={'width':390,'height':844},is_mobile=True,has_touch=True,device_scale_factor=3)
    c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','%sexec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin');window.__p=0;window.print=()=>{window.__p++};window.__s=[];navigator.canShare=()=>true;navigator.share=d=>{window.__s.push(d.files[0].name+'|'+d.files[0].type+'|'+d.files[0].size);return Promise.resolve()}"%B)
    c.route('**/randomuser.me/**',lambda r:r.fulfill(body=photo,content_type='image/jpeg',headers={'Access-Control-Allow-Origin':'*'}))
    def slow(r):
      if r.request.method=='POST' and 'markPrinted' in (r.request.post_data or ''): time.sleep(5)
      r.continue_()
    g=c.new_page();g.on('pageerror',lambda e:errs.append('page error '+str(e)));g.goto(B,wait_until='networkidle');g.wait_for_timeout(1200);c.route('**/exec*',slow)
    J=lambda s:g.evaluate("s=>document.querySelector(s).click()",s)
    J('[data-action=selectTab][data-tab=print]');g.wait_for_timeout(400);J('[data-action=printTab][data-tab=quick]');g.wait_for_timeout(1500);g.screenshot(path=out+'/list.png')
    ok(g.locator('[data-action=makePdf]').inner_text()=='Make PDF (3 lanyards)','PDF button on a phone');g.evaluate("(()=>{const t=performance.now();const iv=setInterval(()=>{if(document.querySelector('.pdf-ready')){window.__took=(performance.now()-t)/1000;clearInterval(iv)}},20);document.querySelector('[data-action=makePdf]').click()})()")
    g.wait_for_selector('.pdf-ready, [data-action=confirmYes]',timeout=30000);took=g.evaluate('new Promise(r=>setTimeout(()=>r(window.__took),60))')
    ok(g.locator('.pdf-ready').count()==1,'PDF ready in %.1fs'%took);ok(took<4.5,"doesn't wait for the Sheet to save");g.screenshot(path=out+'/ready.png')
    d=g.evaluate("async()=>{const r=await fetch(document.querySelector('.pdf-ready a').href);const a=new Uint8Array(await r.arrayBuffer());let s='';for(let i=0;i<a.length;i+=9999)s+=String.fromCharCode.apply(null,a.subarray(i,i+9999));return btoa(s)}")
    open(out+'/q.pdf','wb').write(base64.b64decode(d));J('[data-action=sharePdf]');g.wait_for_timeout(300);s=g.evaluate('__s');ok(len(s)==1 and s[0].startswith('3 lanyards.pdf|application/pdf|'),'shares a PDF file '+str(s));ok(g.evaluate('__p')==0,'no print dialog')
    g.wait_for_timeout(7000);q=people();ok(all(q[i]['qrPrinted'] and q[i]['quickPrint']=='printed' for i in ids),'marked printed');ok(g.locator('.pdf-ready').count()==1,'PDF still there after saving');ok(g.locator('.pdf-host').count()==0,'cleaned up');ok(g.evaluate('document.documentElement.scrollWidth')<=390,'fits a phone')
    b.close()
  i=subprocess.run(['pdfinfo',out+'/q.pdf'],capture_output=True,text=True);ok('Pages:           2' in i.stdout and 'A4' in i.stdout and not i.stderr,'two A4 pages '+i.stderr)
  subprocess.run(['pdftoppm','-r','200','-png',out+'/q.pdf',out+'/q'])
  try:
    import cv2
    found=set()
    for n in (1,2):
      im=cv2.imread('%s/q-%d.png'%(out,n));h=im.shape[0]//2
      for part in (im[:h+60],im[h-60:]):
        v=cv2.QRCodeDetector().detectAndDecode(part)[0]
        if v: found.add(v)
    ok(found==set(ids),'every QR code scans '+str(sorted(found)))
  except ImportError: print('   (no cv2: QR codes not scanned)')
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-pdf: all good');sys.exit(1 if errs else 0)
