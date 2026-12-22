-- A private, bounded address book. No financial mutation or credential access.
CREATE TABLE bank.saved_recipient (
    id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
    owner_scope_id uuid NOT NULL REFERENCES bank.registered_identity(scope_id),
    target_scope_id uuid NOT NULL REFERENCES bank.registered_identity(scope_id),
    target_account_id uuid NOT NULL,
    label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 64 AND label=btrim(label) AND label !~ '[[:cntrl:]]'),
    favorite boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT saved_recipient_not_self CHECK(owner_scope_id<>target_scope_id),
    CONSTRAINT saved_recipient_unique UNIQUE(owner_scope_id,target_account_id),
    CONSTRAINT saved_recipient_target_fk FOREIGN KEY(target_scope_id,target_account_id) REFERENCES bank.bank_account(scope_id,id)
);
REVOKE ALL ON bank.saved_recipient FROM PUBLIC,wjbank_app;
CREATE INDEX saved_recipient_owner_order_idx ON bank.saved_recipient(owner_scope_id,favorite DESC,updated_at DESC,id);
CREATE INDEX saved_recipient_target_idx ON bank.saved_recipient(target_scope_id,target_account_id);
CREATE INDEX transfer_sender_contact_idx ON bank.internal_transfer(sender_scope_id,recipient_account_id,recorded_at DESC,id);
CREATE INDEX transfer_recipient_contact_idx ON bank.internal_transfer(recipient_scope_id,sender_account_id,recorded_at DESC,id);

CREATE FUNCTION bank.recipient_owner_active(p_owner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM bank.registered_identity i JOIN bank.banking_scope s ON s.id=i.scope_id
 WHERE i.scope_id=p_owner AND i.enabled AND s.kind='REGISTERED');
$$;

-- Exact WJ customer ID or canonical simulated account reference, never prefix or enumeration.
CREATE FUNCTION bank.lookup_recipient(p_owner uuid,p_query text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT a.public_ref FROM bank.registered_identity i
 JOIN bank.banking_scope s ON s.id=i.scope_id AND s.kind='REGISTERED'
 JOIN bank.primary_account m ON m.scope_id=i.scope_id
 JOIN bank.bank_account a ON a.scope_id=m.scope_id AND a.id=m.account_id
 WHERE bank.recipient_owner_active(p_owner) AND i.scope_id<>p_owner AND i.enabled
   AND a.status='ACTIVE'
   AND ((p_query ~ '^wj-[0-9]{4}-[0-9]{4}-[0-9]{4}$' AND i.username=p_query)
     OR (p_query ~ '^WJ-SIM-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' AND a.public_ref=p_query));
$$;

CREATE FUNCTION bank.list_recipients(p_owner uuid)
RETURNS TABLE(contact_id uuid,recipient_ref text,label text,favorite boolean,available boolean,version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT r.id,a.public_ref,r.label,r.favorite,
    (i.enabled AND a.status='ACTIVE' AND m.account_id IS NOT NULL),r.version
 FROM bank.saved_recipient r
 JOIN bank.bank_account a ON a.scope_id=r.target_scope_id AND a.id=r.target_account_id
 JOIN bank.registered_identity i ON i.scope_id=r.target_scope_id
 LEFT JOIN bank.primary_account m ON m.scope_id=r.target_scope_id AND m.account_id=r.target_account_id
 WHERE r.owner_scope_id=p_owner AND bank.recipient_owner_active(p_owner)
 ORDER BY r.favorite DESC,r.updated_at DESC,r.id LIMIT 100;
$$;

-- Serialize address-book writes by owner, including count/uniqueness and version checks.
CREATE FUNCTION bank.lock_recipient_owner(p_owner uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
 PERFORM s.id FROM bank.banking_scope s WHERE s.id=p_owner AND s.kind='REGISTERED' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM i.scope_id FROM bank.registered_identity i WHERE i.scope_id=p_owner AND i.enabled FOR SHARE;
 RETURN FOUND;
END; $$;

CREATE FUNCTION bank.create_recipient(p_owner uuid,p_ref text,p_label text,p_favorite boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE target_scope uuid; target_account uuid; prior bank.saved_recipient%ROWTYPE;
BEGIN
 IF NOT bank.lock_recipient_owner(p_owner) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_ref IS NULL OR p_ref !~ '^WJ-SIM-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$'
    OR p_label IS NULL OR char_length(p_label) NOT BETWEEN 1 AND 64 OR p_label<>btrim(p_label) OR p_label ~ '[[:cntrl:]]'
    OR p_favorite IS NULL THEN RETURN 'INVALID_RECIPIENT'; END IF;
 SELECT a.scope_id,a.id INTO target_scope,target_account FROM bank.bank_account a
 JOIN bank.primary_account m ON m.scope_id=a.scope_id AND m.account_id=a.id
 JOIN bank.registered_identity i ON i.scope_id=a.scope_id
 JOIN bank.banking_scope s ON s.id=a.scope_id AND s.kind='REGISTERED'
 WHERE a.public_ref=p_ref AND a.scope_id<>p_owner AND a.status='ACTIVE' AND i.enabled;
 IF NOT FOUND THEN RETURN 'RECIPIENT_UNAVAILABLE'; END IF;
 SELECT * INTO prior FROM bank.saved_recipient r WHERE r.owner_scope_id=p_owner AND r.target_account_id=target_account;
 IF FOUND THEN
   IF prior.label=p_label AND prior.favorite=p_favorite THEN RETURN 'OK'; END IF;
   RETURN 'RECIPIENT_EXISTS';
 END IF;
 IF (SELECT count(*) FROM bank.saved_recipient r WHERE r.owner_scope_id=p_owner)>=100 THEN RETURN 'RECIPIENT_LIMIT'; END IF;
 INSERT INTO bank.saved_recipient(owner_scope_id,target_scope_id,target_account_id,label,favorite)
 VALUES(p_owner,target_scope,target_account,p_label,p_favorite);
 RETURN 'OK';
END; $$;

CREATE FUNCTION bank.update_recipient(p_owner uuid,p_id uuid,p_version integer,p_label text,p_favorite boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE prior bank.saved_recipient%ROWTYPE;
BEGIN
 IF NOT bank.lock_recipient_owner(p_owner) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_id IS NULL OR p_version IS NULL OR p_version<1 OR p_label IS NULL OR char_length(p_label) NOT BETWEEN 1 AND 64
    OR p_label<>btrim(p_label) OR p_label ~ '[[:cntrl:]]' OR p_favorite IS NULL THEN RETURN 'INVALID_RECIPIENT'; END IF;
 SELECT * INTO prior FROM bank.saved_recipient r WHERE r.owner_scope_id=p_owner AND r.id=p_id;
 IF NOT FOUND THEN RETURN 'RECIPIENT_NOT_FOUND'; END IF;
 IF prior.version<>p_version THEN RETURN 'RECIPIENT_VERSION_CONFLICT'; END IF;
 UPDATE bank.saved_recipient r SET label=p_label,favorite=p_favorite,version=r.version+1,updated_at=now()
 WHERE r.owner_scope_id=p_owner AND r.id=p_id AND r.version=p_version;
 RETURN 'OK';
END; $$;

CREATE FUNCTION bank.delete_recipient(p_owner uuid,p_id uuid,p_version integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE prior_version integer;
BEGIN
 IF NOT bank.lock_recipient_owner(p_owner) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_id IS NULL OR p_version IS NULL OR p_version<1 THEN RETURN 'INVALID_RECIPIENT'; END IF;
 SELECT r.version INTO prior_version FROM bank.saved_recipient r WHERE r.owner_scope_id=p_owner AND r.id=p_id;
 IF NOT FOUND THEN RETURN 'RECIPIENT_NOT_FOUND'; END IF;
 IF prior_version<>p_version THEN RETURN 'RECIPIENT_VERSION_CONFLICT'; END IF;
 DELETE FROM bank.saved_recipient r WHERE r.owner_scope_id=p_owner AND r.id=p_id AND r.version=p_version;
 RETURN 'OK';
END; $$;

-- All-time totals and latest 50 immutable transfers for exactly one owned contact.
-- A zero-activity contact produces a sentinel row; a foreign/nonexistent one produces no rows.
CREATE FUNCTION bank.recipient_activity(p_owner uuid,p_id uuid)
RETURNS TABLE(transfer_id uuid,recorded_at timestamptz,amount_minor text,sent_minor text,received_minor text,total_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 WITH owned AS (
    SELECT r.target_account_id FROM bank.saved_recipient r WHERE r.owner_scope_id=p_owner AND r.id=p_id
    AND bank.recipient_owner_active(p_owner)
 ), entries AS (
    SELECT t.id,t.recorded_at,-t.amount_minor AS amount FROM bank.internal_transfer t
    JOIN owned o ON o.target_account_id=t.recipient_account_id WHERE t.sender_scope_id=p_owner
    UNION ALL
    SELECT t.id,t.recorded_at,t.amount_minor AS amount FROM bank.internal_transfer t
    JOIN owned o ON o.target_account_id=t.sender_account_id WHERE t.recipient_scope_id=p_owner
 ), totals AS (
    SELECT COALESCE(sum(-amount) FILTER(WHERE amount<0),0) AS sent,
           COALESCE(sum(amount) FILTER(WHERE amount>0),0) AS received,count(*) AS n FROM entries
 ), recent AS (
    SELECT e.id,e.recorded_at,e.amount FROM entries e ORDER BY e.recorded_at DESC,e.id DESC LIMIT 50
 )
 SELECT r.id,r.recorded_at,r.amount::text,t.sent::text,t.received::text,t.n
 FROM owned o CROSS JOIN totals t LEFT JOIN recent r ON true
 ORDER BY r.recorded_at DESC,r.id DESC;
$$;

REVOKE ALL ON FUNCTION bank.recipient_owner_active(uuid),bank.lookup_recipient(uuid,text),bank.list_recipients(uuid),
 bank.lock_recipient_owner(uuid),bank.create_recipient(uuid,text,text,boolean),bank.update_recipient(uuid,uuid,integer,text,boolean),
 bank.delete_recipient(uuid,uuid,integer),bank.recipient_activity(uuid,uuid) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.recipient_owner_active(uuid),bank.lookup_recipient(uuid,text),bank.list_recipients(uuid),
 bank.create_recipient(uuid,text,text,boolean),bank.update_recipient(uuid,uuid,integer,text,boolean),
 bank.delete_recipient(uuid,uuid,integer),bank.recipient_activity(uuid,uuid) TO wjbank_app;
