CREATE TABLE pack_date_history (
 id INTEGER PRIMARY KEY,pack_id TEXT NOT NULL REFERENCES service_packs(id),
 old_purchase TEXT,new_purchase TEXT,old_expiry TEXT,new_expiry TEXT,
 reason TEXT NOT NULL,actor TEXT NOT NULL,changed_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER pack_dates_audit AFTER UPDATE OF purchased_on,expires_on ON service_packs
WHEN OLD.purchased_on IS NOT NEW.purchased_on OR OLD.expires_on IS NOT NEW.expires_on BEGIN
 INSERT INTO pack_date_history(pack_id,old_purchase,new_purchase,old_expiry,new_expiry,reason,actor,changed_at)
 VALUES(NEW.id,OLD.purchased_on,NEW.purchased_on,OLD.expires_on,NEW.expires_on,NEW.extension_reason,NEW.changed_by,NEW.updated_at);
END;
