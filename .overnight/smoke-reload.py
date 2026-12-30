# python3 .overnight/smoke-reload.py - opening the app again on a phone with saved ticks and walk-ins, then with the Sheet down. Every number must be over 0.
import subprocess,time,os
from playwright.sync_api import sync_playwright
srv=subprocess.Popen(['node','.overnight/mock-server.js','8783'],stdout=subprocess.PIPE,env=dict(os.environ,FIXTURE='.overnight/fixture.json'));time.sleep(1.2)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox']);c=b.new_context(service_workers='block');c.add_init_script("localStorage.setItem('qrCheckinBackendUrl','http://localhost:8783/exec');localStorage.setItem('qrCheckinStaffName','T');localStorage.setItem('qrCheckinStaffRole','Admin')")
    g=c.new_page();g.on('pageerror',lambda e:print('ERR',str(e)[:200]))
    for i in range(3):
      g.goto('http://localhost:8783/',wait_until='networkidle');g.wait_for_timeout(2500);print(i,len(g.inner_text('#screen')))
      if i==0: print('now with an unsent tick'); g.evaluate("localStorage.setItem('qrCheckinTasks', JSON.stringify({'YSA-0003':{pack:'9 AM'},'YSA-H001':{fobgiven:'9 AM'}}));localStorage.setItem('qrCheckinWalkins', JSON.stringify({'YSA-A0007':{id:'YSA-A0007',name:'Wally',synced:true}}))")
    c.set_offline(False);c.route('**/exec*',lambda r:r.abort());g.reload();g.wait_for_timeout(4000);print('sheet down',len(g.inner_text('#screen')));g.evaluate("document.querySelector('[data-action=selectTab][data-tab=other]').click()");g.wait_for_timeout(300);g.evaluate("document.querySelector('[data-page=helpers]').click()");print('helpers offline',g.locator('.pickup-row').count());b.close()
finally: srv.terminate()
