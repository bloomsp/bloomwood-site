import test from 'node:test';
import assert from 'node:assert/strict';
import {editingFixture} from '../tests/helpers/editing-fixture.mjs';
import {packMinutes,expiryAfterYear} from './pack-sales.mjs';
import {reportSummary} from './pack-reports.mjs';
test('pack hours derive from Xero code and expiry handles leap years',()=>{
 assert.equal(packMinutes('SPack5'),300);assert.equal(packMinutes('SPack10',20000),1200);assert.equal(packMinutes('SPack-5'),300);assert.equal(packMinutes('SPack'),null);assert.equal(packMinutes('Other5'),null);assert.equal(expiryAfterYear('2024-02-29'),'2025-02-28');
});
test('shared pack supports Remote/Onsite rounded tasks, expiry, extensions and value reports',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-06T00:00:00Z')});
 const f=await editingFixture(),db=f.db,send=(p,v)=>f.request(p,new URLSearchParams(v).toString());try{
 db.prepare("UPDATE clients SET email='client@example.test'").run();
 const client='11111111-1111-4111-8111-111111111111',pack=crypto.randomUUID(),job=crypto.randomUUID();
 const services=[crypto.randomUUID(),crypto.randomUUID()];
 for(let i=0;i<2;i++)db.prepare('INSERT INTO service_types(id,name,hourly_rate_cents,changed_by,updated_at) VALUES(?,?,?,?,?)').run(services[i],i?'Onsite':'Remote',i?18000:12000,'test','2026-01-01');
 db.prepare('INSERT INTO service_packs(id,client_id,service_type_id,name,purchased_minutes,changed_by,updated_at,universal,purchased_on,expires_on,purchase_cents,price_basis) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(pack,client,services[0],'SPack5',300,'test','2026-01-01',1,'2026-01-01','2027-01-01',50000,'Inclusive');
 await send('/sandbox/jobs/new',{id:job,version:'',client_id:client,title:'Mixed support',details:'',status:'open'});
 const ids=[];
 for(let i=0;i<2;i++){
 const id=crypto.randomUUID();ids.push(id);const fields={id,version:'',title:i?'Onsite visit':'Remote help',details:'',status:'open',billable_minutes:'16',non_billable_minutes:'0'};
 assert.equal((await send('/sandbox/jobs/'+job+'/tasks/new',fields)).status,303);
 assert.equal((await send('/sandbox/tasks/'+id+'/support',{id,version:'1',support_mode:i?'onsite':'remote',performed_on:'2026-12-05',session_ref:''})).status,303);
 assert.equal((await send('/sandbox/allocations/'+id,{id,version:'2',service_type_id:services[i],service_pack_id:'auto'})).status,303);
 assert.equal((await send('/sandbox/tasks/'+id+'/edit',{...fields,version:'3',status:'done'})).status,303);
 }
 const rows=db.prepare('SELECT * FROM task_billing WHERE job_id=?').all(job);assert.deepEqual(rows.map(t=>t.charge_minutes),[30,30]);assert.equal(rows.reduce((s,t)=>s+t.covered_minutes,0),60);
 const p=db.prepare('SELECT * FROM service_packs WHERE id=?').get(pack),summary=reportSummary(p,rows,'2026-12-01','2026-12-06');assert.equal(summary.remaining,240);assert.equal(summary.normal,15000);assert.equal(summary.cost,10000);assert.equal(summary.saving,5000);
 const report=await f.request('/sandbox/packs/report?client_id='+client+'&start=2026-12-01&end=2026-12-06');assert.equal(report.status,200);const html=await report.text();assert.match(html,/Saving: \$50.00/);assert.match(html,/within 26 days/);assert.match(html,/Open email draft/);
 assert.equal((await send('/sandbox/tasks/'+ids[0]+'/support',{id:ids[0],version:'4',support_mode:'remote',performed_on:'2027-01-02',session_ref:''})).status,303);
 assert.equal(db.prepare('SELECT covered_minutes FROM task_billing WHERE id=?').get(ids[0]).covered_minutes,0);
 const extension={id:pack,version:'1',expires_on:'2027-02-01',reason:'Agreed extension'};
 assert.equal((await f.request('/sandbox/packs/'+pack+'/view',new URLSearchParams(extension).toString(),{Origin:'https://other.test'})).status,403);
 assert.equal((await send('/sandbox/packs/'+pack+'/view',extension)).status,303);
 assert.equal((await send('/sandbox/packs/'+pack+'/view',extension)).status,400);
 assert.equal(db.prepare('SELECT count(*) n FROM pack_extensions WHERE pack_id=?').get(pack).n,1);
 assert.equal((await send('/sandbox/tasks/'+ids[0]+'/support',{id:ids[0],version:'5',support_mode:'remote',performed_on:'2027-01-02',session_ref:''})).status,303);
 assert.equal(db.prepare('SELECT covered_minutes FROM task_billing WHERE id=?').get(ids[0]).covered_minutes,30);
 const expired=reportSummary({...p,expires_on:'2026-12-01'},rows,'2026-12-01','2026-12-06');assert.equal(expired.expired,true);
 }finally{db.close()}
});
test('missing pack dates can be corrected with an atomic audit and then extended',async()=>{
 const f=await editingFixture();try{
 const id=crypto.randomUUID(),path='/sandbox/packs/'+id+'/view';
 f.db.prepare('INSERT INTO service_packs(id,client_id,service_type_id,name,purchased_minutes,changed_by,updated_at) VALUES(?,?,?,?,?,?,?)').run(id,'11111111-1111-4111-8111-111111111111','00000000-0000-4000-8000-000000000001','Legacy SPack5',300,'test','2026-01-01');
 assert.match(await (await f.request(path)).text(),/Correct missing purchase \/ expiry dates/);
 const values={id,version:'1',purchased_on:'2024-02-29',expires_on:'',reason:'Original receipt verified'},send=v=>f.request(path+'?action=correct_dates',new URLSearchParams(v).toString());
 assert.equal((await send({...values,reason:''})).status,400);
 assert.equal((await send({...values,purchased_on:'2024-02-30'})).status,400);
 assert.equal((await send({...values,expires_on:'2024-01-01'})).status,400);
 assert.equal((await send({...values,version:'2'})).status,409);
 f.db.exec("CREATE TRIGGER fail_date_audit BEFORE INSERT ON pack_date_history BEGIN SELECT RAISE(ABORT,'audit failed'); END;");
 assert.equal((await send(values)).status,503);assert.equal(f.db.prepare('SELECT purchased_on FROM service_packs WHERE id=?').get(id).purchased_on,null);
 f.db.exec('DROP TRIGGER fail_date_audit');
 assert.equal((await send(values)).status,303);
 const row=f.db.prepare('SELECT * FROM service_packs WHERE id=?').get(id);assert.equal(row.expires_on,'2025-02-28');assert.equal(row.purchased_minutes,300);
 const audit=f.db.prepare('SELECT * FROM pack_date_history WHERE pack_id=?').get(id);assert.equal(audit.old_expiry,null);assert.equal(audit.new_purchase,'2024-02-29');assert.equal(audit.reason,values.reason);assert.ok(audit.actor.includes('staff-1'));
 assert.equal((await send(values)).status,409);
 const html=await (await f.request(path)).text();assert.match(html,/Extend expiry by agreement/);assert.match(html,/Original receipt verified/);
 }finally{f.db.close()}
});
test('legacy packs become shared without changing balances or dates',async()=>{
 const f=await editingFixture();try{
 const {readFileSync}=await import('node:fs');
 const id=crypto.randomUUID();
 f.db.prepare('INSERT INTO service_packs(id,client_id,service_type_id,name,purchased_minutes,changed_by,updated_at,purchased_on,expires_on) VALUES(?,?,?,?,?,?,?,?,?)').run(id,'11111111-1111-4111-8111-111111111111','00000000-0000-4000-8000-000000000001','Legacy 30',30,'test','2026-01-01','2026-01-01','2027-01-01');
 f.db.exec(readFileSync(new URL('./editing-migrations/0014_shared_legacy_packs.sql',import.meta.url),'utf8'));
 const p=f.db.prepare('SELECT * FROM service_packs WHERE id=?').get(id);assert.equal(p.universal,1);assert.equal(p.purchased_minutes,30);assert.equal(p.expires_on,'2027-01-01');assert.equal(p.version,2);
 assert.equal(f.db.prepare("SELECT count(*) n FROM work_audit WHERE record_id=? AND actor='migration:shared-service-packs'").get(id).n,1);
 }finally{f.db.close()}
});
test('automatic allocation spans packs, rounds once, and freezes invoice portions',async()=>{
 const f=await editingFixture(),db=f.db;try{
 const client='11111111-1111-4111-8111-111111111111',service=crypto.randomUUID(),job=crypto.randomUUID();
 const send=(p,v)=>f.request(p,new URLSearchParams(v).toString());
 db.prepare('INSERT INTO service_types(id,name,hourly_rate_cents,changed_by,updated_at) VALUES(?,?,?,?,?)').run(service,'Remote',12000,'test','2026-01-01');
 await send('/sandbox/jobs/new',{id:job,version:'',client_id:client,title:'Multiple packs',details:'',status:'open'});
 const pack=(minutes,expiry,purchase='2026-01-01')=>{const id=crypto.randomUUID();db.prepare('INSERT INTO service_packs(id,client_id,service_type_id,name,purchased_minutes,changed_by,updated_at,universal,purchased_on,expires_on) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,client,service,'Pack '+expiry,minutes,'test','2026-01-01',1,purchase,expiry);return id};
 const later=pack(15,'2027-02-01'),first=pack(15,'2027-01-01');pack(300,'2026-11-01');pack(300,'2028-01-01','2027-01-01');
 const task=async(minutes,date)=>{const id=crypto.randomUUID();await send('/sandbox/jobs/'+job+'/tasks/new',{id,version:'',title:'Split support',details:'',status:'open',billable_minutes:String(minutes),non_billable_minutes:'0'});await send('/sandbox/tasks/'+id+'/support',{id,version:'1',support_mode:'remote',performed_on:date,session_ref:''});assert.equal((await send('/sandbox/allocations/'+id,{id,version:'2',service_type_id:service,service_pack_id:'auto'})).status,303);return id};
 const id=await task(16,'2026-12-01');
 const bill=()=>db.prepare('SELECT * FROM task_billing WHERE id=?').get(id);
 assert.equal(bill().eligible_minutes,30);assert.equal(bill().covered_minutes,30);assert.equal(bill().pack_auto,1);
 assert.deepEqual(db.prepare('SELECT covered_minutes FROM pack_usage WHERE task_id=? ORDER BY pack_id').all(id).map(x=>x.covered_minutes),[15,15]);
 assert.match(await (await f.request('/sandbox/allocations/'+id)).text(),/value="auto" selected/);
 // An explicit pack and None retain their distinct meanings.
 assert.equal((await send('/sandbox/allocations/'+id,{id,version:'3',service_type_id:service,service_pack_id:first})).status,303);assert.equal(bill().covered_minutes,15);
 assert.equal((await send('/sandbox/allocations/'+id,{id,version:'4',service_type_id:service,service_pack_id:''})).status,303);assert.equal(bill().covered_minutes,0);assert.equal(bill().eligible_minutes,16);
 assert.equal((await send('/sandbox/allocations/'+id,{id,version:'5',service_type_id:service,service_pack_id:'auto'})).status,303);
 assert.equal((await send('/sandbox/tasks/'+id+'/edit',{id,version:'6',title:'Split support',details:'',status:'done',billable_minutes:'46',non_billable_minutes:'0'})).status,303);
 assert.equal(bill().eligible_minutes,60);assert.equal(bill().covered_minutes,30);
 const second=await task(30,'2026-12-02');assert.equal(db.prepare('SELECT covered_minutes FROM task_billing WHERE id=?').get(second).covered_minutes,0);
 const invoice=crypto.randomUUID();
 db.prepare('INSERT INTO invoices(id,client_id,client_name,selection,created_at,updated_at,changed_by) VALUES(?,?,?,?,?,?,?)').run(invoice,client,'Fern',JSON.stringify([id]),'2026-12-06','2026-12-06','test');
 assert.equal(db.prepare('SELECT time_amount_cents FROM invoice_lines WHERE invoice_id=?').get(invoice).time_amount_cents,6000);
 const frozen=db.prepare('SELECT * FROM invoice_pack_lines WHERE invoice_id=? ORDER BY pack_id').all(invoice);assert.equal(frozen.length,2);assert.equal(frozen.reduce((s,r)=>s+r.covered_minutes,0),30);
 pack(60,'2026-12-31');
 assert.equal(bill().covered_minutes,30);assert.deepEqual(db.prepare('SELECT * FROM invoice_pack_lines WHERE invoice_id=? ORDER BY pack_id').all(invoice),frozen);
 assert.equal(db.prepare('SELECT covered_minutes FROM task_billing WHERE id=?').get(second).covered_minutes,30);
 assert.equal(db.prepare('SELECT sum(covered_minutes) n FROM pack_usage WHERE pack_id IN (?,?)').get(first,later).n,30);
 assert.equal((await f.request('/sandbox/packs/report?client_id='+client+'&start=2026-12-01&end=2026-12-06')).status,200);
 assert.throws(()=>db.prepare('UPDATE tasks SET billable_minutes=1 WHERE id=?').run(id),/invoice/i);
 db.prepare("UPDATE invoices SET status='cancelled',version=version+1 WHERE id=?").run(invoice);
 assert.equal(bill().covered_minutes,60);assert.equal(db.prepare('SELECT sum(covered_minutes) n FROM pack_usage').get().n,90);
 }finally{db.close()}
});
