import {sessionLabel} from './task-labels.mjs';
import {expiryAfterYear} from './pack-sales.mjs';
import {page,esc,uuid,readForm} from './client-editor.mjs';
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Brisbane',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const money=n=>'$'+(n/100).toFixed(2),hours=n=>(n/60).toFixed(2),validDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export function reportSummary(pack,rows,start,end){
 const through=rows.filter(t=>t.status==='done'&&(t.performed_on||t.completed_at?.slice(0,10)||t.created_at.slice(0,10))<=end);
 const period=through.filter(t=>(t.performed_on||t.completed_at?.slice(0,10)||t.created_at.slice(0,10))>=start);
 const lifetimeNormal=through.reduce((a,t)=>a+Math.round(t.covered_minutes*(t.hourly_rate_cents||0)/60),0);
 const used=through.reduce((a,t)=>a+t.covered_minutes,0),remaining=Math.max(0,pack.purchased_minutes-used);
 const normal=period.reduce((a,t)=>a+Math.round(t.covered_minutes*(t.hourly_rate_cents||0)/60),0);
 const consumed=period.reduce((a,t)=>a+t.covered_minutes,0),cost=pack.purchase_cents==null?null:Math.round(pack.purchase_cents*consumed/pack.purchased_minutes);
 const reserved=rows.filter(t=>t.status==='open').reduce((a,t)=>a+t.covered_minutes,0);
 return {reserved,lifetimeNormal,used,remaining,consumed,normal,cost,saving:cost==null?null:normal-cost,period,expired:!!pack.expires_on&&pack.expires_on<end,unknownRates:period.some(t=>t.hourly_rate_cents==null)};
}
export async function packReports(request,env,actor,respond){
 const url=new URL(request.url),path=url.pathname,match=path.match(/^\/sandbox\/packs\/([0-9a-f-]+)\/view$/),id=match?.[1],isReport=path==='/sandbox/packs/report';
 if(!['GET','POST'].includes(request.method))return respond('Method not allowed',405);
 if(request.method==='POST'&&(request.headers.get('origin')!==url.origin||['cross-site','same-site'].includes(request.headers.get('sec-fetch-site'))))return respond('Submit from the CRM.',403);
 const db=env.EDITING_DB,now=today();
 try{
 const packs=(await db.prepare('SELECT p.*,c.display_name,c.email FROM service_packs p JOIN clients c ON c.id=p.client_id ORDER BY c.display_name,p.name').all()).results;
 const rows=(await db.prepare('SELECT t.*,u.pack_id usage_pack_id,u.covered_minutes pack_covered_minutes FROM pack_usage u JOIN task_billing t ON t.id=u.task_id ORDER BY coalesce(t.performed_on,substr(t.created_at,1,10)),t.created_at,t.id').all()).results.map(t=>({...t,service_pack_id:t.usage_pack_id,covered_minutes:t.pack_covered_minutes}));
 if(id){
 if(!uuid.test(id))return respond('Not found',404);const pack=packs.find(p=>p.id===id);if(!pack)return respond('Not found',404);
 if(request.method==='POST'){
 if(url.searchParams.get('action')==='correct_dates'){
 const v=await readForm(request,['purchased_on','expires_on','reason']);
 if(pack.purchased_on&&pack.expires_on)return respond('Dates are already set. Use the expiry extension form for an agreed extension.',409);
 if(v.id!==id||!/^[1-9]\d{0,8}$/.test(v.version)||!validDate(v.purchased_on)||v.purchased_on>now||!v.reason||v.reason.length>1000)return respond('Enter a valid purchase date no later than today and a correction reason.',400);
 const expiry=v.expires_on||expiryAfterYear(v.purchased_on);
 if(!validDate(expiry)||expiry<v.purchased_on)return respond('Expiry must be a valid date on or after purchase.',400);
 const result=await db.prepare('UPDATE service_packs SET purchased_on=?,expires_on=?,extension_reason=?,version=version+1,changed_by=?,updated_at=? WHERE id=? AND version=? AND (purchased_on IS NULL OR expires_on IS NULL) RETURNING id').bind(v.purchased_on,expiry,v.reason,actor,new Date().toISOString(),id,Number(v.version)).all();
 if(!result.results.length)return respond('Pack changed. Reload before correcting the dates.',409);
 return respond('',303,'text/plain',{Location:path});
 }
 const v=await readForm(request,['expires_on','reason']);
 if(v.id!==id||!validDate(v.expires_on)||!pack.expires_on||v.expires_on<=pack.expires_on||!v.reason||v.reason.length>1000)return respond('Enter a later expiry date and the agreed reason (up to 1000 characters).',400);
 const r=await db.prepare('UPDATE service_packs SET expires_on=?,extension_reason=?,version=version+1,changed_by=?,updated_at=? WHERE id=? AND version=? AND expires_on=? RETURNING id').bind(v.expires_on,v.reason,actor,new Date().toISOString(),id,Number(v.version),pack.expires_on).all();
 if(!r.results.length)return respond('Pack changed. Reload before extending.',409);
 return respond('',303,'text/plain',{Location:path});
 }
 const history=(await db.prepare('SELECT * FROM pack_date_history WHERE pack_id=? ORDER BY id DESC').bind(id).all()).results;
 const summary=reportSummary(pack,rows.filter(t=>t.service_pack_id===id),'0001-01-01',now);
 return respond(page('Purchased service pack',`<p>${esc(pack.display_name)} · ${esc(pack.name)}</p><p>${hours(pack.purchased_minutes)} purchased hours · ${hours(summary.used)} used · ${hours(summary.remaining)} unused · ${hours(summary.reserved)} reserved for open tasks${summary.expired?' (expired)':''}</p><p>Purchased: ${esc(pack.purchased_on||'Legacy purchase date unavailable')} · Expires: ${esc(pack.expires_on||'Needs purchase-date review')}</p><p>Available for Remote and Onsite support.</p>${pack.invoice_source?`<a href="/sandbox/invoices/${pack.invoice_source.split('|')[0]}/xero">Purchase invoice</a>`:''}<p><a href="/sandbox/packs/report?client_id=${pack.client_id}">Client usage report</a></p>${!pack.purchased_on||!pack.expires_on?`<h2>Correct missing purchase / expiry dates</h2><p>Enter the original purchase date. Leave expiry blank to calculate 12 months from purchase, or enter an agreed expiry. This corrects CRM dates only; it does not change Xero or purchased hours. Coverage and expiry reports will use the corrected dates.</p><form method="post" action="${path}?action=correct_dates"><input type="hidden" name="id" value="${id}"><input type="hidden" name="version" value="${pack.version}"><label>Purchase date<input name="purchased_on" type="date" max="${now}" value="${esc(pack.purchased_on||'')}" required></label><label>Expiry date (optional)<input name="expires_on" type="date" value="${esc(pack.expires_on||'')}"></label><label>Correction reason<textarea name="reason" maxlength="1000" required></textarea></label><button>Save date correction</button></form>`:''}${pack.expires_on?`<h2>Extend expiry by agreement</h2><form method="post"><input type="hidden" name="id" value="${id}"><input type="hidden" name="version" value="${pack.version}"><label>New expiry<input name="expires_on" type="date" min="${pack.expires_on}" required></label><label>Reason<textarea name="reason" maxlength="1000" required></textarea></label><button>Extend expiry</button></form>`:''}<h2>Date change history</h2>${history.length?`<ul>${history.map(h=>`<li>${esc(h.changed_at)}<span>Purchase: ${esc(h.old_purchase||'Not set')} → ${esc(h.new_purchase||'Not set')}</span><span>Expiry: ${esc(h.old_expiry||'Not set')} → ${esc(h.new_expiry||'Not set')}</span><span>${esc(h.reason)} · Recorded by ${esc(h.actor)}</span></li>`).join('')}</ul>`:'<p>No date changes recorded.</p>'}<ul>${summary.period.map(t=>`<li>${esc(t.performed_on||t.completed_at?.slice(0,10)||'')} · ${esc(t.title)} · ${sessionLabel(t)}<span>${t.billable_minutes} recorded minutes · ${t.charge_minutes} charged · ${t.covered_minutes} pack minutes</span></li>`).join('')}</ul>`),200,'text/html');
 }
 if(request.method!=='GET')return respond('Method not allowed',405);
 if(!isReport){const soon=new Date(now+'T00:00:00Z');soon.setUTCDate(soon.getUTCDate()+30);return respond(page('Service packs',`<p>Packs are purchased from Xero products. Hours are automatic and usable for Remote or Onsite support.</p><a href="/sandbox/invoices/new">Sell a service pack</a> · <a href="/sandbox/packs/report">Usage reports</a><ul>${packs.map(p=>{const s=reportSummary(p,rows.filter(t=>t.service_pack_id===p.id),'0001-01-01',now);return `<li><a href="/sandbox/packs/${p.id}/view">${esc(p.display_name)} — ${esc(p.name)}</a><span>${hours(p.purchased_minutes)} purchased · ${hours(s.used)} used · ${hours(s.remaining)} unused · ${hours(s.reserved)} reserved hours</span><span>${p.expires_on?(s.expired?'Expired '+p.expires_on:'Expires '+p.expires_on+(p.expires_on<=soon.toISOString().slice(0,10)&&s.remaining>0?' — within 30 days':'')):'Legacy pack: purchase date needs review'}</span></li>`}).join('')}</ul>`),200,'text/html')}
 const clients=(await db.prepare('SELECT id,display_name,email FROM clients ORDER BY display_name').all()).results,client=clients.find(c=>c.id===url.searchParams.get('client_id'))||clients[0];
 if(url.searchParams.has('client_id')&&!clients.some(c=>c.id===url.searchParams.get('client_id')))return respond('Client not found',404);
 const end=url.searchParams.get('end')||now,period=url.searchParams.get('period')==='week'?'week':'month',d=new Date(end+'T00:00:00Z');if(period==='week')d.setUTCDate(d.getUTCDate()-6);else d.setUTCDate(1);
 const start=url.searchParams.get('start')||(isNaN(d)?now:d.toISOString().slice(0,10));if(!validDate(start)||!validDate(end)||start>end)return respond('Choose a valid reporting date range.',400);
 const selection=packs.filter(p=>p.client_id===client?.id),lines=[`Service-pack usage report for ${client?.display_name||''}`,`${start} to ${end}`];
 for(const p of selection){const s=reportSummary(p,rows.filter(t=>t.service_pack_id===p.id),start,end);lines.push('',p.name,`Purchased ${hours(p.purchased_minutes)} hours; used to date ${hours(s.used)}; unused ${hours(s.remaining)}${s.expired?' (expired)':''}.`,`Period usage: ${hours(s.consumed)} hours.`,`Expiry: ${p.expires_on||'Purchase date needs review'}.`);const days=p.expires_on?Math.round((Date.parse(p.expires_on)-Date.parse(now))/86400000):null;if(days!=null&&days>=0&&days<=30&&s.remaining>0)lines.push(`Expiry alert: ${hours(s.remaining)} unused hours expire within ${days} days.`);
 if(s.cost!=null&&!s.unknownRates&&p.price_basis==='Inclusive')lines.push(`Full pack purchase cost: ${money(p.purchase_cents)}. Normal-rate value of support used to date: ${money(s.lifetimeNormal)}. Value used less full purchase cost: ${money(s.lifetimeNormal-p.purchase_cents)}.`,`Normal hourly-rate value: ${money(s.normal)}. Proportional pack cost for this period: ${money(s.cost)}. ${s.saving>=0?'Saving':'Additional cost'}: ${money(Math.abs(s.saving))}.`,`All comparisons include GST. Unused hours are not counted as savings.`);else lines.push('Cost comparison unavailable until a GST-inclusive purchase cost and service rates are verified.');
 for(const t of s.period)lines.push(`${t.performed_on||t.completed_at?.slice(0,10)||''}: ${t.title} — ${sessionLabel(t)} — ${t.covered_minutes} pack minutes (${t.billable_minutes} recorded; ${t.charge_minutes} charged).`);
 }
 const report=lines.join('\n'),subject='Bloomwood service-pack usage '+start+' to '+end;
 if(url.searchParams.get('download')==='1')return respond(report,200,'text/plain',{'Content-Disposition':'attachment; filename="service-pack-report.txt"'});
 const email=client?.email&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.email)?'mailto:'+encodeURIComponent(client.email)+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(report):null;
 return respond(page('Service-pack usage report',`<p><a href="/sandbox/packs/report?client_id=${client?.id||''}&period=week">Last 7 days</a> · <a href="/sandbox/packs/report?client_id=${client?.id||''}&period=month">This month</a></p><form method="get"><label>Client<select name="client_id">${clients.map(c=>`<option value="${c.id}" ${c.id===client?.id?'selected':''}>${esc(c.display_name)}</option>`).join('')}</select></label><input type="hidden" name="period" value="${period}"><label>Start<input type="date" name="start" value="${start}"></label><label>End<input type="date" name="end" value="${end}"></label><button>Show report</button></form><p>Review before sending. No client portal login is required. Usage totals include completed tasks; open tasks reserve hours separately.</p>${email&&email.length<7500?`<a href="${esc(email)}">Open email draft</a>`:'<p>Download or copy the report into your email application.</p>'}<p><a href="/sandbox/packs/report?client_id=${client?.id||''}&start=${start}&end=${end}&download=1">Download report</a></p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(report)}</pre>`),200,'text/html');
 }catch{return respond('Could not load or save service-pack information.',503)}
}
