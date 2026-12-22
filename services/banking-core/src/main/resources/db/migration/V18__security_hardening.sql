-- Shared admission limits and append-only authentication outcomes for the sandbox.
-- No real money, credential material, IP addresses or raw aliases are logged.
CREATE TABLE bank.auth_rate_window (
 kind text NOT NULL CHECK(kind IN ('LOGIN','REGISTER','DEMO','CSRF')),
 subject text NOT NULL CHECK(subject='' OR (kind='LOGIN' AND subject~'^[a-f0-9]{64}$')),
 bucket timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 600),
 PRIMARY KEY(kind,subject)
);
CREATE TABLE bank.auth_security_event (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('REGISTERED','REGISTER_REJECTED','LOGIN_ACCEPTED','LOGIN_REJECTED','DEMO_OPENED')),
 scope_id uuid,
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 CHECK((kind IN ('REGISTERED','LOGIN_ACCEPTED','DEMO_OPENED'))=(scope_id IS NOT NULL))
);
-- Deliberately no FK: deletion of a sandbox identity must not erase the security trail.
CREATE INDEX auth_security_event_time ON bank.auth_security_event(recorded_at DESC,id);
CREATE TRIGGER auth_security_event_immutable BEFORE UPDATE OR DELETE ON bank.auth_security_event FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER auth_security_event_no_truncate BEFORE TRUNCATE ON bank.auth_security_event FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();

CREATE FUNCTION bank.take_auth_admission(p_kind text,p_subject text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE v_limit integer; v_bucket timestamptz; v_used integer;
BEGIN
 v_limit:=CASE p_kind WHEN 'LOGIN' THEN 40 WHEN 'REGISTER' THEN 10 WHEN 'DEMO' THEN 20 WHEN 'CSRF' THEN 600 ELSE NULL END;
 IF v_limit IS NULL OR p_subject IS NULL OR
    (p_kind='LOGIN' AND p_subject!~'^[a-f0-9]{64}$') OR
    (p_kind<>'LOGIN' AND p_subject<>'') THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='WJBANK_INVALID_AUTH_ADMISSION';
 END IF;
 -- All aliases take the same global row first. The global budget bounds new aliases.
 v_bucket:=clock_timestamp();
 INSERT INTO bank.auth_rate_window AS w(kind,subject,bucket,attempts) VALUES(p_kind,'',v_bucket,1)
 ON CONFLICT(kind,subject) DO UPDATE SET
   bucket=CASE WHEN w.bucket<=excluded.bucket-interval '60 seconds' THEN excluded.bucket ELSE w.bucket END,
   attempts=CASE WHEN w.bucket<=excluded.bucket-interval '60 seconds' THEN 1 ELSE w.attempts+1 END
 WHERE w.bucket<=excluded.bucket-interval '60 seconds' OR w.attempts<v_limit
 RETURNING attempts INTO v_used;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_kind<>'LOGIN' THEN RETURN true; END IF;
 -- Prune only stale alias counters, under the same global LOGIN lock.
 DELETE FROM bank.auth_rate_window WHERE kind='LOGIN' AND subject<>'' AND bucket<v_bucket-interval '2 minutes';
 INSERT INTO bank.auth_rate_window AS w(kind,subject,bucket,attempts) VALUES('LOGIN',p_subject,v_bucket,1)
 ON CONFLICT(kind,subject) DO UPDATE SET
   bucket=CASE WHEN w.bucket<=excluded.bucket-interval '60 seconds' THEN excluded.bucket ELSE w.bucket END,
   attempts=CASE WHEN w.bucket<=excluded.bucket-interval '60 seconds' THEN 1 ELSE w.attempts+1 END
 WHERE w.bucket<=excluded.bucket-interval '60 seconds' OR w.attempts<5
 RETURNING attempts INTO v_used;
 RETURN FOUND;
END;
$$;

CREATE FUNCTION bank.record_auth_security_event(p_kind text,p_scope uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE v_id uuid;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('REGISTERED','REGISTER_REJECTED','LOGIN_ACCEPTED','LOGIN_REJECTED','DEMO_OPENED') OR
    ((p_kind IN ('REGISTERED','LOGIN_ACCEPTED','DEMO_OPENED'))<>(p_scope IS NOT NULL)) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='WJBANK_INVALID_AUTH_EVENT';
 END IF;
 IF p_scope IS NOT NULL AND NOT EXISTS(SELECT 1 FROM bank.banking_scope s WHERE s.id=p_scope AND s.kind=CASE WHEN p_kind='DEMO_OPENED' THEN 'DEMO' ELSE 'REGISTERED' END) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='WJBANK_INVALID_AUTH_EVENT_SCOPE';
 END IF;
 INSERT INTO bank.auth_security_event(kind,scope_id) VALUES(p_kind,p_scope) RETURNING id INTO v_id;
 RETURN v_id;
END;
$$;

CREATE FUNCTION bank.auth_session_status(p_scope uuid,p_kind text,p_epoch bigint) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT CASE
   WHEN s.id IS NULL OR s.kind IS DISTINCT FROM p_kind THEN 'SCOPE_INACTIVE'
   WHEN s.kind='DEMO' THEN CASE WHEN s.expires_at>statement_timestamp() THEN 'ACTIVE' ELSE 'SCOPE_INACTIVE' END
   WHEN i.scope_id IS NULL OR NOT i.enabled THEN 'SCOPE_INACTIVE'
   WHEN i.credential_epoch IS DISTINCT FROM p_epoch THEN 'SESSION_REVOKED'
   ELSE 'ACTIVE' END
 FROM (SELECT p_scope AS id) q
 LEFT JOIN bank.banking_scope s ON s.id=q.id
 LEFT JOIN bank.registered_identity i ON i.scope_id=s.id;
$$;
-- Consolidate the existing least-privilege contract and pin every definer path.
REVOKE ALL ON ALL TABLES IN SCHEMA bank FROM PUBLIC,wjbank_app;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA bank FROM PUBLIC;
DO $$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='bank' AND p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
 LOOP
   EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog, bank, pg_temp',f.signature);
 END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION bank.take_auth_admission(text,text),bank.record_auth_security_event(text,uuid),bank.auth_session_status(uuid,text,bigint) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.take_auth_admission(text,text),bank.record_auth_security_event(text,uuid),bank.auth_session_status(uuid,text,bigint) TO wjbank_app;
