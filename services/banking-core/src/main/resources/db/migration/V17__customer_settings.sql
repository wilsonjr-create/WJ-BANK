-- Personal preferences and security events; no financial mutations.
ALTER TABLE bank.registered_identity ADD COLUMN credential_epoch bigint NOT NULL DEFAULT 0 CHECK(credential_epoch>=0);

CREATE TABLE bank.customer_settings (
 scope_id uuid PRIMARY KEY REFERENCES bank.banking_scope(id),
 display_name text NOT NULL DEFAULT '' CHECK(char_length(display_name)<=48 AND display_name!~'[[:cntrl:]]'),
 locale text CHECK(locale IN ('en-GB','pt-PT','es-ES','ar-SA','zh-CN','ja-JP','ko-KR','zh-TW','it-IT')),
 theme text CHECK(theme IN ('dark','light')),
 hide_balances boolean NOT NULL DEFAULT false,
 version bigint NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
 updated_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE TABLE bank.settings_event (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope_id uuid NOT NULL REFERENCES bank.banking_scope(id),
 kind text NOT NULL CHECK(kind IN ('PREFERENCES_UPDATED','PASSWORD_CHANGED','SESSIONS_REVOKED')),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX settings_event_history ON bank.settings_event(scope_id,recorded_at DESC,id DESC);
CREATE TRIGGER settings_event_immutable BEFORE UPDATE OR DELETE ON bank.settings_event FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER settings_event_no_truncate BEFORE TRUNCATE ON bank.settings_event FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();
REVOKE ALL ON bank.customer_settings,bank.settings_event FROM PUBLIC,wjbank_app;

-- Preserve earlier login contracts while introducing database-backed session invalidation.
CREATE FUNCTION bank.find_registered_identity_v2(p_username text)
RETURNS TABLE(scope_id uuid,password_hash text,credential_epoch bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT i.scope_id,i.password_hash,i.credential_epoch FROM bank.registered_identity i
 JOIN bank.banking_scope s ON s.id=i.scope_id AND s.kind='REGISTERED'
 WHERE i.username=p_username AND i.enabled;
$$;

-- Epoch deliberately does not change the existing per-module disabled-identity semantics.
CREATE FUNCTION bank.credential_epoch_matches(p_scope uuid,p_epoch bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM bank.registered_identity WHERE scope_id=p_scope AND credential_epoch=p_epoch);
$$;

CREATE FUNCTION bank.settings_snapshot(p_scope uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT jsonb_build_object('scopeId',p_scope,'simulated',true,'currency','EUR','kind',o.kind,
  'displayName',coalesce(s.display_name,''),'locale',s.locale,'theme',s.theme,'hideBalances',coalesce(s.hide_balances,false),
  'version',coalesce(s.version,0),'updatedAt',s.updated_at,
  'events',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'recordedAt',e.recorded_at) ORDER BY e.recorded_at DESC,e.id DESC)
   FROM (SELECT id,kind,recorded_at FROM bank.settings_event WHERE scope_id=p_scope ORDER BY recorded_at DESC,id DESC LIMIT 20) e),'[]'::jsonb))
 FROM bank.banking_scope o LEFT JOIN bank.customer_settings s ON s.scope_id=o.id
 WHERE o.id=p_scope AND bank.pocket_owner_active(p_scope);
$$;

CREATE FUNCTION bank.save_customer_settings(p_scope uuid,p_epoch bigint,p_version bigint,p_name text,p_locale text,p_theme text,p_hide boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE old bank.customer_settings%ROWTYPE;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN jsonb_build_object('error','SCOPE_INACTIVE'); END IF;
 IF EXISTS(SELECT 1 FROM bank.registered_identity WHERE scope_id=p_scope AND credential_epoch IS DISTINCT FROM p_epoch) THEN RETURN jsonb_build_object('error','SESSION_REVOKED'); END IF;
 IF p_version IS NULL OR p_version<0 OR p_version>=9007199254740991 OR p_name IS NULL OR char_length(p_name)>48 OR p_name~'[[:cntrl:]]'
 OR (p_locale IS NOT NULL AND p_locale NOT IN ('en-GB','pt-PT','es-ES','ar-SA','zh-CN','ja-JP','ko-KR','zh-TW','it-IT'))
 OR (p_theme IS NOT NULL AND p_theme NOT IN ('dark','light')) OR p_hide IS NULL THEN RETURN jsonb_build_object('error','INVALID_SETTINGS'); END IF;
 SELECT * INTO old FROM bank.customer_settings WHERE scope_id=p_scope;
 IF p_version<>coalesce(old.version,0) THEN RETURN jsonb_build_object('error','SETTINGS_VERSION_CONFLICT'); END IF;
 IF coalesce(old.display_name,'')=p_name AND old.locale IS NOT DISTINCT FROM p_locale AND old.theme IS NOT DISTINCT FROM p_theme AND coalesce(old.hide_balances,false)=p_hide THEN RETURN bank.settings_snapshot(p_scope); END IF;
 INSERT INTO bank.customer_settings(scope_id,display_name,locale,theme,hide_balances,version)
 VALUES(p_scope,p_name,p_locale,p_theme,p_hide,p_version+1)
 ON CONFLICT(scope_id) DO UPDATE SET display_name=excluded.display_name,locale=excluded.locale,theme=excluded.theme,hide_balances=excluded.hide_balances,version=excluded.version,updated_at=statement_timestamp();
 INSERT INTO bank.settings_event(scope_id,kind) VALUES(p_scope,'PREFERENCES_UPDATED');
 RETURN bank.settings_snapshot(p_scope);
END; $$;

-- Only the credential already bound to the authenticated registered scope can be used.
CREATE FUNCTION bank.settings_credential(p_scope uuid,p_epoch bigint) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT password_hash FROM bank.registered_identity WHERE scope_id=p_scope AND enabled AND credential_epoch=p_epoch;
$$;
CREATE FUNCTION bank.rotate_customer_credentials(p_scope uuid,p_epoch bigint,p_old_hash text,p_new_hash text,p_kind text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('PASSWORD_CHANGED','SESSIONS_REVOKED') OR p_old_hash IS NULL OR
 (p_kind='PASSWORD_CHANGED' AND (p_new_hash IS NULL OR p_new_hash=p_old_hash OR p_new_hash!~'^\$2[aby]\$12\$[./A-Za-z0-9]{53}$')) OR
 (p_kind='SESSIONS_REVOKED' AND p_new_hash IS NOT NULL) THEN RETURN 'INVALID_SETTINGS'; END IF;
 UPDATE bank.registered_identity SET password_hash=coalesce(p_new_hash,password_hash),credential_epoch=credential_epoch+1
 WHERE scope_id=p_scope AND enabled AND credential_epoch=p_epoch AND password_hash=p_old_hash;
 IF NOT FOUND THEN RETURN 'SESSION_REVOKED'; END IF;
 INSERT INTO bank.settings_event(scope_id,kind) VALUES(p_scope,p_kind);
 RETURN 'OK';
END; $$;

REVOKE ALL ON FUNCTION bank.find_registered_identity_v2(text),bank.credential_epoch_matches(uuid,bigint),bank.settings_snapshot(uuid),
 bank.save_customer_settings(uuid,bigint,bigint,text,text,text,boolean),bank.settings_credential(uuid,bigint),bank.rotate_customer_credentials(uuid,bigint,text,text,text) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.find_registered_identity_v2(text),bank.credential_epoch_matches(uuid,bigint),bank.settings_snapshot(uuid),
 bank.save_customer_settings(uuid,bigint,bigint,text,text,text,boolean),bank.settings_credential(uuid,bigint),bank.rotate_customer_credentials(uuid,bigint,text,text,text) TO wjbank_app;
