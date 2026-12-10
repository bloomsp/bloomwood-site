import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import {productScenario} from '../tests/helpers/product-fixture.mjs';
test('desktop/mobile products, SPack classification, discounts and removal',async()=>{
 const browser=await chromium.launch();try{for(const width of [1440,390]){
 const {f,path,j}=await productScenario(),page=await browser.newPage({viewport:{width,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const server=createServer(async(req,res)=>{try{
 const parts=[];for await(const part of req)parts.push(part);const headers=new Headers(req.headers);headers.set('Cf-Access-Jwt-Assertion',f.token);if(headers.get('origin')===origin)headers.set('origin',f.url);
 const r=await f.handle(new Request(f.url+req.url,{method:req.method,headers,body:parts.length?Buffer.concat(parts):undefined}),f.env);res.writeHead(r.status,Object.fromEntries(r.headers));res.end(await r.text());
 }catch{res.writeHead(500);res.end('Fixture error')}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 try{
 await page.goto(origin+path);await page.getByRole('heading',{name:'Task products and discounts'}).waitFor();
 assert.match(await page.getByLabel('Product',{exact:true}).innerText(),/Service pack/);
 await page.getByLabel('Quantity',{exact:true}).fill('2');await page.getByLabel('Discount (%)',{exact:true}).fill('10');await page.getByRole('button',{name:'Add product',exact:true}).click();
 await page.getByRole('button',{name:'Remove SPack-5',exact:true}).waitFor();assert.match(await page.locator('main').innerText(),/900\.00/);
 if(process.env.CRM_QA_SCREENSHOT)await page.screenshot({path:process.env.CRM_QA_SCREENSHOT+'-products-'+width+'.png',fullPage:true});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.goto(origin+'/sandbox/jobs/'+j.id+'/edit');assert.match(await page.locator('main').innerText(),/Priced subtotal: \$900\.00 AUD/);
 await page.goto(origin+path);await page.getByRole('button',{name:'Remove SPack-5',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[name=version]')?.value==='3');assert.equal(await page.getByRole('button',{name:'Remove SPack-5'}).count(),0);assert.deepEqual(errors,[]);
 await page.goto(origin+'/sandbox/invoices/new?client_id='+j.client_id);
 await page.getByLabel('Product 1',{exact:true}).selectOption('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
 await page.getByLabel('Quantity 1',{exact:true}).fill('2');await page.getByLabel('Discount 1',{exact:true}).fill('10');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.getByRole('button',{name:'Continue to Xero details'}).click();
 await page.getByRole('heading',{name:'Create Xero draft',exact:true}).waitFor();
 assert.match(await page.locator('main').innerText(),/Saved line amounts: \$900\.00 AUD/);
 await page.goto(origin+'/sandbox/packs');await page.getByRole('heading',{name:'Service packs',exact:true}).waitFor();
 assert.equal(await page.getByRole('link',{name:'Create service pack',exact:true}).count(),0);
 await page.getByRole('link',{name:/Fictional one hour/}).click();
 await page.getByLabel('Purchase date',{exact:true}).fill('2026-01-15');
 await page.getByLabel('Correction reason',{exact:true}).fill('Verified original purchase receipt');
 await page.getByRole('button',{name:'Save date correction',exact:true}).click();
 await page.getByRole('heading',{name:'Extend expiry by agreement',exact:true}).waitFor();
 assert.match(await page.locator('main').innerText(),/2027-01-15/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.getByRole('link',{name:'Service packs',exact:true}).click();

 await page.getByRole('link',{name:'Usage reports',exact:true}).click();await page.getByRole('heading',{name:'Service-pack usage report',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal(await page.getByRole('link',{name:'Download report',exact:true}).count(),1);


 }finally{await page.close();await new Promise(r=>server.close(r));f.db.close()}
 }}finally{await browser.close()}
});
test('automatic pack selector persists and shows a split on mobile',async()=>{
 const {f,task,j}=await productScenario(),db=f.db,browser=await chromium.launch();
 const service=crypto.randomUUID();db.prepare('INSERT INTO service_types(id,name,hourly_rate_cents,changed_by,updated_at) VALUES(?,?,?,?,?)').run(service,'Split rate',12000,'test','2026-01-01');
 for(const expiry of ['2027-01-01','2027-02-01'])db.prepare('INSERT INTO service_packs(id,client_id,service_type_id,name,purchased_minutes,changed_by,updated_at,universal,purchased_on,expires_on) VALUES(?,?,?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),j.client_id,service,'Split '+expiry,15,'test','2026-01-01',1,'2026-01-01',expiry);
 await f.request('/sandbox/tasks/'+task.id+'/support',new URLSearchParams({id:task.id,version:'1',support_mode:'remote',performed_on:'2026-12-06',session_ref:''}).toString());
 const server=createServer(async(req,res)=>{const parts=[];for await(const part of req)parts.push(part);const headers=new Headers(req.headers);headers.set('Cf-Access-Jwt-Assertion',f.token);if(headers.get('origin')===origin)headers.set('origin',f.url);const r=await f.handle(new Request(f.url+req.url,{method:req.method,headers,body:parts.length?Buffer.concat(parts):undefined}),f.env);res.writeHead(r.status,Object.fromEntries(r.headers));res.end(await r.text())});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 try{
 const page=await browser.newPage({viewport:{width:390,height:1000}}),path='/sandbox/allocations/'+task.id;
 await page.goto(origin+path);await page.getByLabel('Service type',{exact:true}).selectOption(service);await page.getByLabel('Service pack',{exact:true}).selectOption('auto');await page.getByRole('button',{name:'Save allocation',exact:true}).click();
 await page.goto(origin+path);assert.equal(await page.getByLabel('Service pack',{exact:true}).inputValue(),'auto');
 const text=await page.locator('main').innerText();assert.match(text,/30 covered minutes · 30 uncovered minutes/);assert.match(text,/Split 2027-01-01 · 15 minutes/);assert.match(text,/Split 2027-02-01 · 15 minutes/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }finally{await browser.close();await new Promise(r=>server.close(r));db.close()}
});
test('client overview connects jobs, invoice totals and pack task usage on desktop and mobile',async()=>{
 const {f,task,j}=await productScenario(),db=f.db,browser=await chromium.launch();
 const service=crypto.randomUUID(),pack=crypto.randomUUID(),invoice=crypto.randomUUID();
 db.prepare('INSERT INTO service_types(id,name,hourly_rate_cents,changed_by,updated_at) VALUES(?,?,?,?,?)').run(service,'Overview rate',12000,'test','2026-01-01');
 db.prepare('INSERT INTO service_packs(id,client_id,service_type_id,name,purchased_minutes,changed_by,updated_at) VALUES(?,?,?,?,?,?,?)').run(pack,j.client_id,service,'Overview pack',30,'test','2026-01-01');
 db.prepare('UPDATE tasks SET service_type_id=?,service_pack_id=? WHERE id=?').run(service,pack,task.id);
 db.prepare('INSERT INTO invoices(id,client_id,client_name,selection,created_at,updated_at,changed_by) VALUES(?,?,?,?,?,?,?)').run(invoice,j.client_id,'Fern',JSON.stringify([task.id]),'2026-12-06','2026-12-06','test');
 const server=createServer(async(req,res)=>{const r=await f.request(req.url);res.writeHead(r.status,Object.fromEntries(r.headers));res.end(await r.text())});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 try{for(const width of [1440,390]){
 const page=await browser.newPage({viewport:{width,height:1000}});
 await page.goto(origin+'/sandbox/clients');await page.locator(`a[href="/sandbox/clients/${j.client_id}/view"]`).click();
 await page.getByRole('link',{name:'New job',exact:true}).click();
 assert.equal(await page.getByLabel('Client',{exact:true}).inputValue(),j.client_id);
 await page.goto(origin+'/sandbox/clients/'+j.client_id+'/view');
 assert.match(await page.locator('main').innerText(),/Draft invoice value: \$60.00 · draft hourly time: 0.50 h/);
 assert.match(await page.locator('main').innerText(),/Billed hourly time: 0.00 h · invoice value: \$0.00/);
 await page.getByText('Tasks, time and invoices (1)',{exact:true}).click();assert.match(await page.locator('main').innerText(),/Session type not set/);assert.match(await page.locator('main').innerText(),/pack-covered 0.50 h · uncovered 0.50 h/);
 await page.getByRole('navigation',{name:'Client sections'}).getByRole('link',{name:'Service packs',exact:true}).click();
 assert.match(await page.locator('main').innerText(),/Purchased 0.50 h · used 0.50 h · reserved by open tasks 0.00 h/);
 assert.equal(await page.locator(`a[href="/sandbox/jobs/${j.id}/edit"]`).count(),1);assert.equal(await page.locator(`a[href="/sandbox/tasks/${task.id}/edit"]`).count(),1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.close();
 }
 db.prepare("UPDATE invoices SET status='issued',version=version+1 WHERE id=?").run(invoice);
 const html=await (await f.request('/sandbox/clients/'+j.client_id+'/view')).text();assert.match(html,/Billed hourly time: 0.50 h · invoice value: \$60.00/);assert.match(html,/Draft invoice value: \$0.00/);
 assert.equal((await f.request('/sandbox/clients/'+crypto.randomUUID()+'/view')).status,404);
 }finally{await browser.close();await new Promise(r=>server.close(r));db.close()}
});
