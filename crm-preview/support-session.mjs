import {sessionLabel} from './task-labels.mjs';
import {page,esc,uuid,readForm} from './client-editor.mjs';
import {today} from './pack-reports.mjs';
export async function supportSession(request,env,actor,respond){
 const url=new URL(request.url),id=url.pathname.split('/')[3],db=env.EDITING_DB;
 if(!uuid.test(id||''))return respond('Not found',404);
 if(!['GET','POST'].includes(request.method))return respond('Method not allowed',405);
 if(request.method==='POST'&&(request.headers.get('origin')!==url.origin||['cross-site','same-site'].includes(request.headers.get('sec-fetch-site'))))return respond('Submit from the CRM.',403);
 try{
 const t=await db.prepare('SELECT * FROM tasks WHERE id=?').bind(id).first();if(!t)return respond('Not found',404);
 if(request.method==='POST'){
 const v=await readForm(request,['support_mode','performed_on','session_ref']);
 if(v.id!==id||!['remote','onsite'].includes(v.support_mode)||!/^\d{4}-\d{2}-\d{2}$/.test(v.performed_on)||!Number.isFinite(Date.parse(v.performed_on))||new Date(v.performed_on).toISOString().slice(0,10)!==v.performed_on||v.session_ref.length>100)return respond('Enter a valid support type, date and session reference.',400);
 if(t.service_pack_id){const p=await db.prepare('SELECT * FROM service_packs WHERE id=?').bind(t.service_pack_id).first();if(p?.expires_on&&(v.performed_on<p.purchased_on||v.performed_on>p.expires_on))return respond('Support date is outside this pack’s validity. Agree an extension first or remove the pack.',400);}
 const r=await db.prepare('UPDATE tasks SET support_mode=?,performed_on=?,session_ref=?,rate_snapshot_cents=coalesce(rate_snapshot_cents,(SELECT hourly_rate_cents FROM service_types WHERE id=tasks.service_type_id)),version=version+1,changed_by=?,updated_at=? WHERE id=? AND version=? RETURNING id').bind(v.support_mode,v.performed_on,v.session_ref||null,actor,new Date().toISOString(),id,Number(v.version)).all();
 if(!r.results.length)return respond('Task changed. Reload before saving.',409);
 return respond('',303,'text/plain',{Location:url.pathname});
 }
 return respond(page('Support session',`<p>${esc(t.title)} · ${sessionLabel(t)}</p><p>Pack time rounds up to 15 minutes for Remote support or 30 minutes for Onsite support. Each task can use a different support type within the same job.</p><form method="post"><input type="hidden" name="id" value="${id}"><input type="hidden" name="version" value="${t.version}"><label>Support type<select name="support_mode"><option value="remote" ${t.support_mode==='remote'?'selected':''}>Remote</option><option value="onsite" ${t.support_mode==='onsite'?'selected':''}>Onsite</option></select></label><label>Support date<input name="performed_on" type="date" value="${esc(t.performed_on||today())}" required></label><input type="hidden" name="session_ref" value=""><button>Save support session</button></form><p><a href="/sandbox/allocations/${id}">Service and pack allocation</a> · <a href="/sandbox/tasks/${id}/edit">Back to task</a></p>`),200,'text/html');
 }catch{return respond('This task or pack is reserved by an invoice, the job is closed, or the session could not be saved.',409)}
}
