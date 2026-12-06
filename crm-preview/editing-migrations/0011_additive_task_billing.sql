ALTER TABLE invoice_lines ADD COLUMN time_amount_cents INTEGER NOT NULL DEFAULT 0;
UPDATE invoice_lines SET time_amount_cents=amount_cents WHERE NOT EXISTS(SELECT 1 FROM invoice_item_lines p WHERE p.invoice_id=invoice_lines.invoice_id AND p.task_id=invoice_lines.task_id);
DROP TRIGGER invoice_created;
CREATE TRIGGER invoice_created AFTER INSERT ON invoices BEGIN
 INSERT INTO invoice_lines(invoice_id,task_id,title,service_pack_id,billable_minutes,covered_minutes,hourly_rate_cents,amount_cents,time_amount_cents)
 SELECT NEW.id,t.id,t.title,t.service_pack_id,t.eligible_minutes,t.covered_minutes,coalesce(t.hourly_rate_cents,0),coalesce((SELECT sum(amount_cents) FROM task_items WHERE task_id=t.id),0)+coalesce(CAST(round((eligible_minutes-covered_minutes)*hourly_rate_cents/60.0) AS INTEGER),0),coalesce(CAST(round((eligible_minutes-covered_minutes)*hourly_rate_cents/60.0) AS INTEGER),0) FROM task_billing t WHERE id IN (SELECT value FROM json_each(NEW.selection));
 INSERT INTO invoice_item_lines SELECT NEW.id,id,task_id,tenant_id,item_id,code,name,quantity_4,price_4,discount_bps,amount_cents,is_pack FROM task_items WHERE task_id IN (SELECT value FROM json_each(NEW.selection));
 INSERT INTO work_audit(entity,record_id,action,version,actor,changed_at) VALUES('invoice',NEW.id,'create',NEW.version,NEW.changed_by,NEW.updated_at);
END;
