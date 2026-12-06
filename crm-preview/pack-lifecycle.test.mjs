import test from 'node:test';
import assert from 'node:assert/strict';
import {editingFixture} from '../tests/helpers/editing-fixture.mjs';
import {packMinutes,expiryAfterYear} from './pack-sales.mjs';
import {reportSummary} from './pack-reports.mjs';
test('pack hours derive from Xero code and expiry handles leap years',()=>{
 assert.equal(packMinutes('SPack5'),300);assert.equal(packMinutes('SPack10',20000),1200);assert.equal(packMinutes('SPack-5'),300);assert.equal(packMinutes('SPack'),null);assert.equal(packMinutes('Other5'),null);assert.equal(expiryAfterYear('2024-02-29'),'2025-02-28');
});
test('shared pack supports Remote/Onsite rounded tasks, expiry, extensions and value reports',async()=>{
 const f=await editingFixture(),db=f.db,send=(p,v)=>f.request(p,new URLSearchParams(v).toString());try{
 db.prepare("UPDATE clients SET email='client@example.test'").run();
 const client='11111111-1111-4111-8111-111111111111',pack=crypto.randomUUID(),job=crypto.randomUUID();
 const services=[crypto.randomUUID(),crypto.randomUUID()];
 for(let i=0;i<2;i++)db.prepare('INSERT INTO service_types(id,name,hourly_rate_cents,changed_by,updated_at) VALUES(?,?,?,?,?)').run(services[i],i?'Onsite':'Remote',i?18000:12000,'test','2026-01-01');
 db.prepare('INSERT INTO service_packs(id,client_id,service_type_id,name,purchased_minutes,changed_by,updated_at,universal,purchased_on,expires_on,purchase_cents,price_basis) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(pack,client,services[0],'SPack5',300,'test','2026-01-01',1,'2026-01-01','2027-01-01',50000,'Exclusive');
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
 assert.equal((await send('/sandbox/tasks/'+ids[0]+'/support',{id:ids[0],version:'4',support_mode:'remote',performed_on:'2027-01-02',session_ref:''})).status,400);
 const extension={id:pack,version:'1',expires_on:'2027-02-01',reason:'Agreed extension'};
 assert.equal((await f.request('/sandbox/packs/'+pack+'/view',new URLSearchParams(extension).toString(),{Origin:'https://other.test'})).status,403);
 assert.equal((await send('/sandbox/packs/'+pack+'/view',extension)).status,303);
 assert.equal((await send('/sandbox/packs/'+pack+'/view',extension)).status,400);
 assert.equal(db.prepare('SELECT count(*) n FROM pack_extensions WHERE pack_id=?').get(pack).n,1);
 assert.equal((await send('/sandbox/tasks/'+ids[0]+'/support',{id:ids[0],version:'4',support_mode:'remote',performed_on:'2027-01-02',session_ref:''})).status,303);
 const expired=reportSummary({...p,expires_on:'2026-12-01'},rows,'2026-12-01','2026-12-06');assert.equal(expired.expired,true);
 }finally{db.close()}
});
