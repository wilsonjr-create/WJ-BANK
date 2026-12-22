-- Only preferences and hypothetical quotes: no bank account, journal, posting or balance changes.
CREATE TABLE bank.exchange_watch(
 scope_id uuid NOT NULL REFERENCES bank.banking_scope(id) ON DELETE CASCADE,
 currency text NOT NULL CHECK(currency IN ('USD','GBP','CHF','JPY','BRL','CAD','AUD','CNY','SEK','NOK','DKK','PLN')),
 favorite boolean NOT NULL, direction text CHECK(direction IN ('ABOVE','BELOW')),
 threshold numeric(18,8) CHECK(threshold>0 AND threshold<=1000000),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 PRIMARY KEY(scope_id,currency), CHECK((direction IS NULL)=(threshold IS NULL))
);
CREATE TABLE bank.exchange_simulation(
 scope_id uuid NOT NULL REFERENCES bank.banking_scope(id) ON DELETE CASCADE, id uuid NOT NULL,
 source_currency text NOT NULL CHECK(source_currency IN ('EUR','USD','GBP','CHF','JPY','BRL','CAD','AUD','CNY','SEK','NOK','DKK','PLN')),
 target_currency text NOT NULL CHECK(target_currency IN ('EUR','USD','GBP','CHF','JPY','BRL','CAD','AUD','CNY','SEK','NOK','DKK','PLN')),
 source_minor bigint NOT NULL CHECK(source_minor BETWEEN 1 AND 100000000),
 fee_minor bigint NOT NULL CHECK(fee_minor>=0 AND fee_minor<source_minor),
 received_minor bigint NOT NULL CHECK(received_minor>0),
 source_rate numeric(18,8) NOT NULL CHECK(source_rate>0 AND source_rate<=1000000),
 target_rate numeric(18,8) NOT NULL CHECK(target_rate>0 AND target_rate<=1000000),
 observation_day date NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(scope_id,id),CHECK(source_currency<>target_currency),
 CHECK(source_currency<>'EUR' OR source_rate=1),CHECK(target_currency<>'EUR' OR target_rate=1)
);
CREATE INDEX exchange_sim_history_idx ON bank.exchange_simulation(scope_id,recorded_at DESC,id DESC);
REVOKE ALL ON bank.exchange_watch,bank.exchange_simulation FROM PUBLIC,wjbank_app;
CREATE FUNCTION bank.save_exchange_watch(p_scope uuid,p_currency text,p_favorite boolean,p_direction text,p_threshold numeric,p_version integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE old bank.exchange_watch%ROWTYPE;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_currency IS NULL OR p_currency NOT IN ('USD','GBP','CHF','JPY','BRL','CAD','AUD','CNY','SEK','NOK','DKK','PLN')
 OR p_favorite IS NULL OR p_version IS NULL OR p_version<0 OR ((p_direction IS NULL)<>(p_threshold IS NULL))
 OR (p_direction IS NOT NULL AND p_direction NOT IN ('ABOVE','BELOW')) OR (p_threshold IS NOT NULL AND (p_threshold<=0 OR p_threshold>1000000 OR scale(p_threshold)>8)) THEN RETURN 'INVALID_EXCHANGE'; END IF;
 SELECT * INTO old FROM bank.exchange_watch WHERE scope_id=p_scope AND currency=p_currency;
 IF FOUND THEN
  IF old.favorite=p_favorite AND old.direction IS NOT DISTINCT FROM p_direction AND old.threshold IS NOT DISTINCT FROM p_threshold THEN RETURN 'OK'; END IF;
  IF old.version<>p_version THEN RETURN 'EXCHANGE_VERSION_CONFLICT'; END IF;
  UPDATE bank.exchange_watch SET favorite=p_favorite,direction=p_direction,threshold=p_threshold,version=version+1 WHERE scope_id=p_scope AND currency=p_currency;
 ELSE
  IF p_version<>0 THEN RETURN 'EXCHANGE_VERSION_CONFLICT'; END IF;
  INSERT INTO bank.exchange_watch(scope_id,currency,favorite,direction,threshold) VALUES(p_scope,p_currency,p_favorite,p_direction,p_threshold);
 END IF;
 RETURN 'OK';
END; $$;
CREATE FUNCTION bank.exchange_profile(p_scope uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT jsonb_build_object('scopeId',p_scope,'simulated',true,
 'watch',coalesce((SELECT jsonb_agg(jsonb_build_object('currency',currency,'favorite',favorite,'direction',direction,'threshold',threshold::text,'version',version) ORDER BY currency) FROM bank.exchange_watch WHERE scope_id=p_scope),'[]'::jsonb),
 'simulations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'source',source_currency,'target',target_currency,'amountMinor',source_minor::text,'feeMinor',fee_minor::text,'receivedMinor',received_minor::text,'sourceRate',source_rate::text,'targetRate',target_rate::text,'day',observation_day,'recordedAt',recorded_at) ORDER BY recorded_at DESC,id DESC)
 FROM (SELECT * FROM bank.exchange_simulation WHERE scope_id=p_scope ORDER BY recorded_at DESC,id DESC LIMIT 50) s),'[]'::jsonb))
 WHERE bank.pocket_owner_active(p_scope);
$$;
-- Request key and input are immutable, even when the provider has since refreshed.
CREATE FUNCTION bank.exchange_simulation_replay(p_scope uuid,p_id uuid,p_source text,p_target text,p_minor bigint) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE s bank.exchange_simulation%ROWTYPE;
BEGIN
 IF NOT bank.pocket_owner_active(p_scope) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 SELECT * INTO s FROM bank.exchange_simulation WHERE scope_id=p_scope AND id=p_id;
 IF NOT FOUND THEN RETURN 'NEW'; END IF;
 IF s.source_currency=p_source AND s.target_currency=p_target AND s.source_minor=p_minor THEN RETURN 'OK'; END IF;
 RETURN 'IDEMPOTENCY_CONFLICT';
END; $$;
CREATE FUNCTION bank.save_exchange_simulation(p_scope uuid,p_id uuid,p_source text,p_target text,p_minor bigint,p_day date,p_source_rate numeric,p_target_rate numeric) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE replay text; fee bigint; result numeric; source_factor numeric; target_factor numeric; today date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_id IS NULL OR p_source IS NULL OR p_target IS NULL OR p_source=p_target OR p_source NOT IN ('EUR','USD','GBP','CHF','JPY','BRL','CAD','AUD','CNY','SEK','NOK','DKK','PLN') OR p_target NOT IN ('EUR','USD','GBP','CHF','JPY','BRL','CAD','AUD','CNY','SEK','NOK','DKK','PLN')
 OR p_minor IS NULL OR p_minor NOT BETWEEN 1 AND 100000000 THEN RETURN 'INVALID_EXCHANGE'; END IF;
 replay:=bank.exchange_simulation_replay(p_scope,p_id,p_source,p_target,p_minor);
 IF replay<>'NEW' THEN RETURN replay; END IF;
 IF p_day IS NULL OR p_day>today OR p_day<today-7 OR p_source_rate IS NULL OR p_target_rate IS NULL
 OR p_source_rate<=0 OR p_target_rate<=0 OR p_source_rate>1000000 OR p_target_rate>1000000 OR scale(p_source_rate)>8 OR scale(p_target_rate)>8
 OR (p_source='EUR' AND p_source_rate<>1) OR (p_target='EUR' AND p_target_rate<>1) THEN RETURN 'INVALID_EXCHANGE'; END IF;
 -- Fixed simulated fee of 0.5%, rounded half up to source currency minor units.
 fee:=round(p_minor::numeric*0.005)::bigint;
 source_factor:=CASE WHEN p_source='JPY' THEN 1 ELSE 100 END;
 target_factor:=CASE WHEN p_target='JPY' THEN 1 ELSE 100 END;
 -- Scale first, then exact integer quotient and remainder (no division rounding).
 result:=(p_minor-fee)*p_target_rate*target_factor;
 result:=div(result,p_source_rate*source_factor)+CASE WHEN mod(result,p_source_rate*source_factor)*2>=p_source_rate*source_factor THEN 1 ELSE 0 END;
 IF result<=0 OR result>9223372036854775807 THEN RETURN 'INVALID_EXCHANGE'; END IF;
 IF (SELECT count(*) FROM bank.exchange_simulation WHERE scope_id=p_scope)>=1000 THEN RETURN 'EXCHANGE_HISTORY_LIMIT'; END IF;
 INSERT INTO bank.exchange_simulation(scope_id,id,source_currency,target_currency,source_minor,fee_minor,received_minor,source_rate,target_rate,observation_day)
 VALUES(p_scope,p_id,p_source,p_target,p_minor,fee,result::bigint,p_source_rate,p_target_rate,p_day);
 RETURN 'OK';
END; $$;
REVOKE ALL ON FUNCTION bank.save_exchange_watch(uuid,text,boolean,text,numeric,integer),bank.exchange_profile(uuid),bank.exchange_simulation_replay(uuid,uuid,text,text,bigint),bank.save_exchange_simulation(uuid,uuid,text,text,bigint,date,numeric,numeric) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.save_exchange_watch(uuid,text,boolean,text,numeric,integer),bank.exchange_profile(uuid),bank.exchange_simulation_replay(uuid,uuid,text,text,bigint),bank.save_exchange_simulation(uuid,uuid,text,text,bigint,date,numeric,numeric) TO wjbank_app;
