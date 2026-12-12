-- Automatic allocations are recomputed in support-date order, then earliest pack expiry.
-- Invoice portions reserve capacity first and remain immutable until cancellation.
ALTER TABLE tasks ADD COLUMN pack_auto INTEGER NOT NULL DEFAULT 0 CHECK(pack_auto IN (0,1));
CREATE TABLE invoice_pack_lines (
 invoice_id TEXT NOT NULL REFERENCES invoices(id),task_id TEXT NOT NULL REFERENCES tasks(id),pack_id TEXT NOT NULL REFERENCES service_packs(id),
 covered_minutes INTEGER NOT NULL CHECK(covered_minutes>0),PRIMARY KEY(invoice_id,task_id,pack_id)
) STRICT;
INSERT INTO invoice_pack_lines SELECT invoice_id,task_id,service_pack_id,covered_minutes FROM invoice_lines WHERE service_pack_id IS NOT NULL AND covered_minutes>0;
DROP VIEW task_billing;
DROP VIEW task_charges;
CREATE VIEW task_charges AS
WITH base AS (
 SELECT t.*,coalesce(t.rate_snapshot_cents,s.hourly_rate_cents) hourly_rate_cents,
 CASE WHEN t.status='cancelled' THEN 0 ELSE t.billable_minutes END raw_minutes,
 CASE WHEN (t.service_pack_id IS NOT NULL OR t.pack_auto=1) AND t.support_mode='remote' THEN 15 WHEN (t.service_pack_id IS NOT NULL OR t.pack_auto=1) AND t.support_mode='onsite' THEN 30 ELSE 1 END increment_minutes
 FROM tasks t LEFT JOIN service_types s ON s.id=t.service_type_id
), grouped AS (
 SELECT base.*,sum(raw_minutes) OVER w session_minutes,row_number() OVER (PARTITION BY client_id,coalesce(nullif(session_ref,''),id),performed_on,support_mode,service_pack_id,pack_auto,service_type_id,hourly_rate_cents ORDER BY (status='cancelled'),created_at DESC,id DESC) last_in_session
 FROM base WINDOW w AS (PARTITION BY client_id,coalesce(nullif(session_ref,''),id),performed_on,support_mode,service_pack_id,pack_auto,service_type_id,hourly_rate_cents)
)
SELECT grouped.*,raw_minutes+CASE WHEN last_in_session=1 AND status!='cancelled' THEN ((session_minutes+increment_minutes-1)/increment_minutes)*increment_minutes-session_minutes ELSE 0 END charge_minutes FROM grouped;

CREATE VIEW task_pack_allocations AS
WITH RECURSIVE
candidates AS (
 SELECT row_number() OVER (ORDER BY coalesce(t.performed_on,substr(t.created_at,1,10)),t.created_at,t.id,coalesce(p.expires_on,'9999-12-31'),p.id) seq,
 t.id task_id,p.id pack_id,t.charge_minutes,p.purchased_minutes
 FROM task_charges t JOIN service_packs p ON p.client_id=t.client_id
 AND (t.pack_auto=1 OR t.service_pack_id=p.id)
 AND (p.universal=1 OR p.service_type_id=t.service_type_id)
 AND (p.purchased_on IS NULL OR coalesce(t.performed_on,substr(t.created_at,1,10))>=p.purchased_on)
 AND (p.expires_on IS NULL OR coalesce(t.performed_on,substr(t.created_at,1,10))<=p.expires_on)
 WHERE t.status!='cancelled' AND t.service_type_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM invoice_lines l WHERE l.task_id=t.id AND l.active=1)
), frozen AS (
 SELECT 'p:'||p.pack_id key,sum(p.covered_minutes) used FROM invoice_pack_lines p JOIN invoice_lines l ON l.invoice_id=p.invoice_id AND l.task_id=p.task_id WHERE l.active=1 GROUP BY p.pack_id
), allocated(seq,task_id,pack_id,covered_minutes,balances) AS (
 SELECT 0,NULL,NULL,0,coalesce((SELECT json_group_object(key,used) FROM frozen),'{}')
 UNION ALL
 SELECT c.seq,c.task_id,c.pack_id,max(0,min(c.charge_minutes-coalesce(json_extract(a.balances,'$."t:'||c.task_id||'"'),0),c.purchased_minutes-coalesce(json_extract(a.balances,'$."p:'||c.pack_id||'"'),0))),
 json_set(a.balances,'$."t:'||c.task_id||'"',coalesce(json_extract(a.balances,'$."t:'||c.task_id||'"'),0)+max(0,min(c.charge_minutes-coalesce(json_extract(a.balances,'$."t:'||c.task_id||'"'),0),c.purchased_minutes-coalesce(json_extract(a.balances,'$."p:'||c.pack_id||'"'),0))),
 '$."p:'||c.pack_id||'"',coalesce(json_extract(a.balances,'$."p:'||c.pack_id||'"'),0)+max(0,min(c.charge_minutes-coalesce(json_extract(a.balances,'$."t:'||c.task_id||'"'),0),c.purchased_minutes-coalesce(json_extract(a.balances,'$."p:'||c.pack_id||'"'),0))))
 FROM allocated a JOIN candidates c ON c.seq=a.seq+1
)
SELECT task_id,pack_id,covered_minutes FROM allocated WHERE covered_minutes>0;
CREATE VIEW pack_usage AS
 SELECT task_id,pack_id,covered_minutes FROM task_pack_allocations
 UNION ALL SELECT p.task_id,p.pack_id,p.covered_minutes FROM invoice_pack_lines p JOIN invoice_lines l ON l.invoice_id=p.invoice_id AND l.task_id=p.task_id WHERE l.active=1;
CREATE VIEW task_billing AS
 SELECT t.*,t.charge_minutes eligible_minutes,
 coalesce((SELECT l.covered_minutes FROM invoice_lines l WHERE l.task_id=t.id AND l.active=1),
 (SELECT sum(a.covered_minutes) FROM task_pack_allocations a WHERE a.task_id=t.id),0) covered_minutes
 FROM task_charges t;
CREATE TRIGGER invoice_pack_snapshot BEFORE INSERT ON invoice_lines BEGIN
 INSERT INTO invoice_pack_lines(invoice_id,task_id,pack_id,covered_minutes)
 SELECT NEW.invoice_id,NEW.task_id,pack_id,covered_minutes FROM task_pack_allocations WHERE task_id=NEW.task_id;
END;
CREATE TRIGGER invoiced_multi_pack_lock BEFORE UPDATE OF purchased_minutes ON service_packs WHEN NEW.purchased_minutes!=OLD.purchased_minutes AND EXISTS(SELECT 1 FROM invoice_pack_lines p JOIN invoice_lines l ON l.invoice_id=p.invoice_id AND l.task_id=p.task_id WHERE p.pack_id=OLD.id AND l.active=1) BEGIN SELECT RAISE(ABORT,'Pack allowance is reserved by an invoice'); END;
