ALTER TABLE service_packs ADD COLUMN universal INTEGER NOT NULL DEFAULT 0;
ALTER TABLE service_packs ADD COLUMN purchased_on TEXT;
ALTER TABLE service_packs ADD COLUMN expires_on TEXT;
ALTER TABLE service_packs ADD COLUMN purchase_cents INTEGER;
ALTER TABLE service_packs ADD COLUMN price_basis TEXT;
ALTER TABLE service_packs ADD COLUMN extension_reason TEXT;
ALTER TABLE tasks ADD COLUMN support_mode TEXT CHECK(support_mode IN ('remote','onsite'));
ALTER TABLE tasks ADD COLUMN performed_on TEXT;
ALTER TABLE tasks ADD COLUMN session_ref TEXT;
ALTER TABLE tasks ADD COLUMN rate_snapshot_cents INTEGER;
ALTER TABLE invoice_pack_grants ADD COLUMN purchase_cents INTEGER;
ALTER TABLE xero_exports ADD COLUMN pack_snapshot_json TEXT NOT NULL DEFAULT '[]';
INSERT INTO service_types(id,name,hourly_rate_cents,changed_by,updated_at) VALUES('00000000-0000-4000-8000-000000000001','Shared Remote / Onsite pack',0,'migration',datetime('now'));
DROP TRIGGER export_pack_snapshot;
CREATE TRIGGER export_pack_snapshot AFTER INSERT ON xero_exports BEGIN
 INSERT INTO invoice_pack_grants(source_key,invoice_id,service_type_id,name,minutes,purchase_cents)
 SELECT json_extract(value,'$.source_key'),NEW.invoice_id,'00000000-0000-4000-8000-000000000001',json_extract(value,'$.name'),json_extract(value,'$.minutes'),json_extract(value,'$.purchase_cents') FROM json_each(NEW.pack_snapshot_json);
END;
DROP TRIGGER task_service_insert;
DROP TRIGGER task_service_update;
CREATE TRIGGER task_service_insert BEFORE INSERT ON tasks WHEN NEW.service_pack_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM service_packs WHERE id=NEW.service_pack_id AND client_id=NEW.client_id AND (universal=1 OR service_type_id=NEW.service_type_id)) BEGIN SELECT RAISE(ABORT,'Pack must match client'); END;
CREATE TRIGGER task_service_update BEFORE UPDATE ON tasks WHEN NEW.service_pack_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM service_packs WHERE id=NEW.service_pack_id AND client_id=NEW.client_id AND (universal=1 OR service_type_id=NEW.service_type_id)) BEGIN SELECT RAISE(ABORT,'Pack must match client'); END;
CREATE VIEW task_charges AS
WITH base AS (
 SELECT t.*,coalesce(t.rate_snapshot_cents,s.hourly_rate_cents) hourly_rate_cents,
 CASE WHEN t.status='cancelled' THEN 0 ELSE t.billable_minutes END raw_minutes,
 CASE WHEN t.service_pack_id IS NOT NULL AND t.support_mode='remote' THEN 15 WHEN t.service_pack_id IS NOT NULL AND t.support_mode='onsite' THEN 30 ELSE 1 END increment_minutes
 FROM tasks t LEFT JOIN service_types s ON s.id=t.service_type_id
), grouped AS (
 SELECT base.*,sum(raw_minutes) OVER w session_minutes,row_number() OVER (PARTITION BY client_id,coalesce(nullif(session_ref,''),id),performed_on,support_mode,service_pack_id,service_type_id,hourly_rate_cents ORDER BY (status='cancelled'),created_at DESC,id DESC) last_in_session
 FROM base WINDOW w AS (PARTITION BY client_id,coalesce(nullif(session_ref,''),id),performed_on,support_mode,service_pack_id,service_type_id,hourly_rate_cents)
)
SELECT grouped.*,raw_minutes+CASE WHEN last_in_session=1 AND status!='cancelled' THEN ((session_minutes+increment_minutes-1)/increment_minutes)*increment_minutes-session_minutes ELSE 0 END charge_minutes FROM grouped;
DROP VIEW task_billing;
CREATE VIEW task_billing AS
WITH eligible AS (
 SELECT t.*,p.purchased_minutes,
 CASE WHEN p.id IS NULL OR t.status='cancelled' OR (p.expires_on IS NOT NULL AND (coalesce(t.performed_on,substr(t.created_at,1,10))<p.purchased_on OR coalesce(t.performed_on,substr(t.created_at,1,10))>p.expires_on)) THEN 0 ELSE t.charge_minutes END pack_eligible_minutes
 FROM task_charges t LEFT JOIN service_packs p ON p.id=t.service_pack_id
)
SELECT eligible.*,charge_minutes eligible_minutes,
 min(pack_eligible_minutes,max(0,coalesce(purchased_minutes,0)-coalesce(sum(pack_eligible_minutes) OVER (PARTITION BY service_pack_id ORDER BY coalesce(performed_on,substr(created_at,1,10)),created_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0))) covered_minutes
FROM eligible;
CREATE TABLE pack_extensions(id INTEGER PRIMARY KEY,pack_id TEXT NOT NULL REFERENCES service_packs(id),old_expiry TEXT NOT NULL,new_expiry TEXT NOT NULL,reason TEXT NOT NULL,actor TEXT NOT NULL,changed_at TEXT NOT NULL) STRICT;
CREATE TRIGGER pack_expiry_audit AFTER UPDATE OF expires_on ON service_packs WHEN OLD.expires_on IS NOT NULL AND NEW.expires_on!=OLD.expires_on BEGIN
 INSERT INTO pack_extensions(pack_id,old_expiry,new_expiry,reason,actor,changed_at) VALUES(NEW.id,OLD.expires_on,NEW.expires_on,NEW.extension_reason,NEW.changed_by,NEW.updated_at);
END;
UPDATE service_packs SET universal=1,purchased_on=(SELECT json_extract(x.request_json,'$.Invoices[0].Date') FROM invoice_pack_grants g JOIN xero_exports x ON x.invoice_id=g.invoice_id WHERE g.source_key=service_packs.invoice_source) WHERE invoice_source IS NOT NULL;
UPDATE service_packs SET expires_on=CASE WHEN substr(purchased_on,6)='02-29' THEN date(purchased_on,'+1 year','-1 day') ELSE date(purchased_on,'+1 year') END WHERE purchased_on IS NOT NULL;
DROP TRIGGER item_task_no_pack;
DROP TRIGGER task_item_insert;
CREATE TRIGGER task_item_insert BEFORE INSERT ON task_items WHEN NOT EXISTS(SELECT 1 FROM tasks t JOIN jobs j ON j.id=t.job_id WHERE t.id=NEW.task_id AND j.status IN ('open','in_progress')) OR EXISTS(SELECT 1 FROM invoice_lines WHERE task_id=NEW.task_id AND active=1) BEGIN SELECT RAISE(ABORT,'Task is closed or invoiced'); END;

CREATE TRIGGER purchased_pack_hours_immutable BEFORE UPDATE OF purchased_minutes ON service_packs WHEN OLD.universal=1 AND NEW.purchased_minutes!=OLD.purchased_minutes BEGIN SELECT RAISE(ABORT,'Purchased hours come from Xero'); END;
