# python3 .overnight/smoke-access.py - access requests reach a Super Admin's phone even if its sign-in message failed or it opened from the saved copy.
import json,os,subprocess,sys,tempfile,time,urllib.request
from playwright.sync_api import sync_playwright
here=os.path.dirname(os.path.abspath(__file__));B='http://localhost:8795/';errs=[]
def ok(c,m): print('ok -' if c else 'FAIL -',m); errs.append(m) if not c else None
fx=json.load(open(here+'/fixture.json'))
fx['Staff']=[['Name','Role','Device','First Connected','Last Seen','Device ID','Last Active','Status','Approved By','Approved At'],['Boss','Super Admin','iPhone','1 Jan','1 Jan','D-BOSS','','Approved','',''],['Helper','Admin','iPhone','1 Jan','1 Jan','D-ADMIN','','Approved','','']]
f=tempfile.mktemp('.json');json.dump(fx,open(f,'w'))
srv=subprocess.Popen(['node',here+'/mock-server.js','8795'],stdout=subprocess.DEVNULL,env=dict(os.environ,FIXTURE=f,APPROVALS='1'));time.sleep(1.3)
post=lambda d: json.load(urllib.request.urlopen(urllib.request.Request(B+'exec',data=json.dumps(d).encode())))
try:
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    def phone(dev,name,role,mode):
      c=b.new_context(service_workers='block',viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
      c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','%sexec');localStorage.setItem('qrCheckinStaffName','%s');localStorage.setItem('qrCheckinStaffRole','%s');localStorage.setItem('qrCheckinDeviceId','%s')"%(B,name,role,dev))
      def route(r):
        q=r.request
        if mode=='busy' and q.method=='POST' and 'registerStaff' in (q.post_data or ''): return r.fulfill(json={'ok':False,'error':'busy'})
        if mode=='down' and state['down']: return r.abort()
        r.continue_()
      state={'down':False};c.route('**/exec*',route)
      g=c.new_page();g.on('pageerror',lambda e:errs.append('page error '+str(e)));g.goto(B,wait_until='networkidle');g.wait_for_timeout(1800)
      return g,state
    has=lambda g:g.evaluate("!!document.querySelector('[data-action=selectTab][data-tab=settings].has-badge')")
    poke=lambda g:(g.evaluate("(()=>{const r=Date.now;const t=r()+130000;Date.now=()=>t+(r()-t+130000);document.dispatchEvent(new Event('visibilitychange'))})()"),g.wait_for_timeout(1800))
    n=[0]
    for mode,label in (('fine','normal start'),('busy','Sheet busy at start'),('down','opened with no signal')):
      g,st=phone('D-BOSS','Boss','Admin',mode)
      if mode=='down': st['down']=True;g.reload();g.wait_for_timeout(2500);st['down']=False
      n[0]+=1;r=post({'action':'registerStaff','deviceId':'D-NEW%d'%n[0],'name':'New%d'%n[0],'role':'Security','device':'x'});ok(r.get('ok') and r['me']['status']=='Pending',label+': someone asks')
      poke(g);ok(has(g),label+': alert shows without changing page')
      g.evaluate("document.querySelector('[data-action=selectTab][data-tab=dashboard]').click()");g.wait_for_timeout(1500);ok('waiting for approval' in g.inner_text('#screen'),label+': dashboard note')
      g.evaluate("document.querySelector('[data-action=selectTab][data-tab=settings]').click()");g.wait_for_timeout(800);ok(g.locator('[data-action=approveStaff]').count()==n[0],label+': Approve button')
      g.context.close()
    g,_=phone('D-ADMIN','Helper','Admin','fine');poke(g);ok(not has(g),'ordinary Admins get no alert');g.evaluate("document.querySelector('[data-action=selectTab][data-tab=settings]').click()");g.wait_for_timeout(800);ok(g.locator('[data-action=approveStaff]').count()==0,'and no Approve button')
    b.close()
finally: srv.terminate()
print('\n'.join(errs) if errs else 'smoke-access: all good');sys.exit(1 if errs else 0)
