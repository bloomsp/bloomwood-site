import {page,esc,uuid,readForm} from './client-editor.mjs';
export function packMinutes(code,quantity=10000){
 const m=String(code).match(/^SPack[- ]?(\d+(?:\.\d+)?)(?:$|[- _])/i);
 if(!m)return null;
 const minutes=Number(m[1])*60*quantity/10000;
 return Number.isSafeInteger(minutes)&&minutes>0&&minutes<=1000000?minutes:null;
}
export async function packProduct(request,env,actor,respond){
 return respond('',303,'text/plain',{Location:'/sandbox/items'});
}
export async function packSetupProblems(db,id){
 const rows=(await db.prepare('SELECT * FROM all_invoice_products WHERE invoice_id=? AND is_pack=1').bind(id).all()).results;
 return rows.filter(p=>!packMinutes(p.code,p.quantity_4)).map(p=>p.code);
}
export async function packSnapshots(db,id){
 const rows=(await db.prepare('SELECT * FROM all_invoice_products WHERE invoice_id=? AND is_pack=1').bind(id).all()).results;
 return rows.map(p=>({source_key:id+'|'+(p.task_id||'direct')+'|'+p.item_line_id,name:(p.code+' — '+p.name).slice(0,200),minutes:packMinutes(p.code,p.quantity_4),purchase_cents:p.amount_cents,description:p.code+' — '+p.name,quantity:p.quantity_4/10000,unit:p.price_4/10000,discount:p.discount_bps/100}));
}
export function expiryAfterYear(date){
 const d=new Date(date+'T00:00:00Z');const y=d.getUTCFullYear()+1,m=d.getUTCMonth(),day=d.getUTCDate();
 return new Date(Date.UTC(y,m,Math.min(day,new Date(Date.UTC(y,m+1,0)).getUTCDate()))).toISOString().slice(0,10);
}
function sameLines(expected,actual){
 if(!Array.isArray(actual)||expected.length!==actual.length)return false;
 const normalize=l=>JSON.stringify([l.Description,Number(l.Quantity),Number(l.UnitAmount),Number(l.DiscountRate||0),l.ItemCode||'']);
 return expected.map(normalize).sort().join('\n')===actual.map(normalize).sort().join('\n');
}
export async function packActivation(db,id,remote,original,actor){
 const grants=(await db.prepare('SELECT * FROM invoice_pack_grants WHERE invoice_id=?').bind(id).all()).results;
 const hasPacks=await db.prepare('SELECT 1 FROM all_invoice_products WHERE invoice_id=? AND is_pack=1 LIMIT 1').bind(id).first();
 const activated=await db.prepare('SELECT 1 FROM service_packs WHERE invoice_source IN (SELECT source_key FROM invoice_pack_grants WHERE invoice_id=?) LIMIT 1').bind(id).first();
 if(!hasPacks)return {review:null,statements:[]};
 if(!grants.length)return {review:'This older invoice has no saved pack allowance. Review and create its allowance manually.',statements:[]};
 if(remote.Status!=='PAID')return {review:activated?'Payment status changed after activation. Review the allowance manually; it has not been removed.':null,statements:[]};
 if(remote.AmountDue!==0||!sameLines(original.LineItems,remote.LineItems))return {review:'Pack activation needs review: payment balance or invoice products differ from the saved sale.',statements:[]};
 const saved=await db.prepare('SELECT pack_snapshot_json FROM xero_exports WHERE invoice_id=?').bind(id).first();
 const snapshots=JSON.parse(saved.pack_snapshot_json);
 const grossCost=g=>{if(original.LineAmountTypes==='Inclusive'||original.LineAmountTypes==='NoTax')return g.purchase_cents;const s=snapshots.find(s=>s.source_key===g.source_key);const line=s&&remote.LineItems.find(l=>l.Description===s.description&&Number(l.Quantity)===s.quantity&&Number(l.UnitAmount)===s.unit&&Number(l.DiscountRate||0)===s.discount);return line&&Number.isFinite(line.TaxAmount)?Math.max(0,g.purchase_cents+Math.round(line.TaxAmount*100)):null;};
 const now=new Date().toISOString(),purchased=original.Date;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(purchased||''))return {review:'Purchase date needs review before activating the pack.',statements:[]};
 return {review:null,statements:grants.map(g=>db.prepare('INSERT INTO service_packs(id,client_id,service_type_id,name,purchased_minutes,changed_by,updated_at,invoice_source,universal,purchased_on,expires_on,purchase_cents,price_basis) SELECT ?,client_id,?,?,?,?,?,?,1,?,?,?,? FROM invoices WHERE id=? ON CONFLICT(invoice_source) WHERE invoice_source IS NOT NULL DO NOTHING').bind(crypto.randomUUID(),g.service_type_id,g.name,g.minutes,actor,now,g.source_key,purchased,expiryAfterYear(purchased),grossCost(g),'Inclusive',id))};
}
