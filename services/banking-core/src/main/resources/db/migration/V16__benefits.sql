-- WJ Rewards is a non-monetary sandbox. It never writes banking cash, ledger or postings.
CREATE TABLE bank.benefit_offer(
 code text PRIMARY KEY CHECK(code~'^WJ-[A-Z]{3}$'),
 category text NOT NULL CHECK(category IN ('TRAVEL','DINING','SHOPPING','MOBILITY','DIGITAL','LIFESTYLE')),
 points integer NOT NULL CHECK(points BETWEEN 100 AND 100000),
 value_minor bigint NOT NULL CHECK(value_minor BETWEEN 100 AND 100000),
 min_tier integer NOT NULL CHECK(min_tier BETWEEN 1 AND 3),
 valid_days integer NOT NULL CHECK(valid_days BETWEEN 1 AND 60),
 featured boolean NOT NULL DEFAULT false
);
INSERT INTO bank.benefit_offer(code,category,points,value_minor,min_tier,valid_days,featured) VALUES
 ('WJ-CAF','DINING',300,500,1,30,true),
 ('WJ-RST','DINING',600,1000,1,30,false),
 ('WJ-MOB','MOBILITY',400,750,1,30,false),
 ('WJ-BOK','SHOPPING',500,1000,1,30,false),
 ('WJ-DIG','DIGITAL',350,600,1,30,false),
 ('WJ-LNG','TRAVEL',800,2000,2,30,true),
 ('WJ-BAG','TRAVEL',650,1500,2,30,false),
 ('WJ-WEL','LIFESTYLE',1000,2500,3,30,true);
CREATE TABLE bank.benefit_grant(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),scope_id uuid NOT NULL REFERENCES bank.banking_scope(id),
 kind text NOT NULL CHECK(kind IN ('WELCOME','MONTHLY')),period date,
 points integer NOT NULL,recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 CHECK((kind='WELCOME' AND period IS NULL AND points=1200) OR
       (kind='MONTHLY' AND period IS NOT NULL AND extract(day FROM period)=1 AND points=400 AND period=date_trunc('month',recorded_at AT TIME ZONE 'UTC')::date))
);
CREATE UNIQUE INDEX benefit_welcome_once ON bank.benefit_grant(scope_id) WHERE kind='WELCOME';
CREATE UNIQUE INDEX benefit_month_once ON bank.benefit_grant(scope_id,period) WHERE kind='MONTHLY';
CREATE INDEX benefit_grant_history ON bank.benefit_grant(scope_id,recorded_at DESC,id DESC);
CREATE TABLE bank.benefit_redemption(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),scope_id uuid NOT NULL REFERENCES bank.banking_scope(id),
 key uuid NOT NULL,offer_code text NOT NULL REFERENCES bank.benefit_offer(code),
 period date NOT NULL CHECK(extract(day FROM period)=1),points integer NOT NULL CHECK(points BETWEEN 100 AND 100000),
 value_minor bigint NOT NULL CHECK(value_minor BETWEEN 100 AND 100000),
 coupon text NOT NULL UNIQUE CHECK(coupon~'^WJ-DEMO-[A-F0-9]{32}$'),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 expires_at timestamptz NOT NULL CHECK(expires_at>recorded_at),
 UNIQUE(scope_id,key),UNIQUE(scope_id,offer_code,period),UNIQUE(scope_id,id),
 CHECK(period=date_trunc('month',recorded_at AT TIME ZONE 'UTC')::date)
);
CREATE INDEX benefit_redemption_history ON bank.benefit_redemption(scope_id,recorded_at DESC,id DESC);
CREATE TABLE bank.benefit_use(
 scope_id uuid NOT NULL,redemption_id uuid PRIMARY KEY,used_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 FOREIGN KEY(scope_id,redemption_id) REFERENCES bank.benefit_redemption(scope_id,id)
);
REVOKE ALL ON bank.benefit_offer,bank.benefit_grant,bank.benefit_redemption,bank.benefit_use FROM PUBLIC,wjbank_app;
CREATE TRIGGER benefit_offer_immutable BEFORE UPDATE OR DELETE ON bank.benefit_offer FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER benefit_grant_immutable BEFORE UPDATE OR DELETE ON bank.benefit_grant FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER benefit_redemption_immutable BEFORE UPDATE OR DELETE ON bank.benefit_redemption FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER benefit_use_immutable BEFORE UPDATE OR DELETE ON bank.benefit_use FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER benefit_offer_no_truncate BEFORE TRUNCATE ON bank.benefit_offer FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER benefit_grant_no_truncate BEFORE TRUNCATE ON bank.benefit_grant FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER benefit_redemption_no_truncate BEFORE TRUNCATE ON bank.benefit_redemption FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER benefit_use_no_truncate BEFORE TRUNCATE ON bank.benefit_use FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();

CREATE FUNCTION bank.benefit_earned(p_scope uuid) RETURNS bigint LANGUAGE sql STABLE SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT coalesce(sum(points),0) FROM bank.benefit_grant WHERE scope_id=p_scope;
$$;
CREATE FUNCTION bank.benefit_spent(p_scope uuid) RETURNS bigint LANGUAGE sql STABLE SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT coalesce(sum(points),0) FROM bank.benefit_redemption WHERE scope_id=p_scope;
$$;
CREATE FUNCTION bank.benefit_tier(p_earned bigint) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT CASE WHEN p_earned>=2800 THEN 3 WHEN p_earned>=1600 THEN 2 ELSE 1 END;
$$;
-- Protect the non-monetary points ledger even for an accidental privileged write.
CREATE FUNCTION bank.check_benefit_grant() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
 IF NOT bank.lock_pocket_owner(NEW.scope_id) OR (NEW.kind='MONTHLY' AND NOT EXISTS(SELECT 1 FROM bank.benefit_grant WHERE scope_id=NEW.scope_id AND kind='WELCOME' AND recorded_at<=NEW.recorded_at))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_BENEFIT_INVALID_GRANT'; END IF;
 RETURN NEW;
END; $$;
CREATE CONSTRAINT TRIGGER benefit_grant_valid AFTER INSERT ON bank.benefit_grant DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_benefit_grant();

CREATE FUNCTION bank.check_benefit_redemption() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE offer bank.benefit_offer%ROWTYPE;
BEGIN
 IF NOT bank.lock_pocket_owner(NEW.scope_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_BENEFIT_SCOPE'; END IF;
 SELECT * INTO offer FROM bank.benefit_offer WHERE code=NEW.offer_code;
 IF NOT FOUND OR NEW.points<>offer.points OR NEW.value_minor<>offer.value_minor
 OR NEW.expires_at<>NEW.recorded_at+make_interval(secs=>offer.valid_days*86400)
 OR bank.benefit_tier(bank.benefit_earned(NEW.scope_id))<offer.min_tier
 OR bank.benefit_earned(NEW.scope_id)-bank.benefit_spent(NEW.scope_id)<0
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_BENEFIT_INVALID_REDEMPTION'; END IF;
 RETURN NEW;
END; $$;
CREATE CONSTRAINT TRIGGER benefit_redemption_valid AFTER INSERT ON bank.benefit_redemption DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_benefit_redemption();
CREATE FUNCTION bank.check_benefit_use() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM bank.benefit_redemption r WHERE r.scope_id=NEW.scope_id AND r.id=NEW.redemption_id AND NEW.used_at>=r.recorded_at AND NEW.used_at<r.expires_at)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_BENEFIT_VOUCHER_EXPIRED'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER benefit_use_valid BEFORE INSERT ON bank.benefit_use FOR EACH ROW EXECUTE FUNCTION bank.check_benefit_use();

CREATE FUNCTION bank.benefit_grant_json(g bank.benefit_grant,p_replayed boolean) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT jsonb_build_object('id',g.id,'kind',g.kind,'period',CASE WHEN g.period IS NULL THEN NULL ELSE to_char(g.period,'YYYY-MM') END,'points',g.points,'recordedAt',g.recorded_at,'replayed',p_replayed,'simulated',true);
$$;
CREATE FUNCTION bank.benefit_redemption_json(r bank.benefit_redemption,p_replayed boolean) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT jsonb_build_object('id',r.id,'key',r.key,'offerCode',r.offer_code,'period',to_char(r.period,'YYYY-MM'),'points',r.points,'valueMinor',r.value_minor::text,
 'coupon',r.coupon,'recordedAt',r.recorded_at,'expiresAt',r.expires_at,
 'usedAt',(SELECT u.used_at FROM bank.benefit_use u WHERE u.scope_id=r.scope_id AND u.redemption_id=r.id),
 'status',CASE WHEN EXISTS(SELECT 1 FROM bank.benefit_use u WHERE u.scope_id=r.scope_id AND u.redemption_id=r.id) THEN 'USED'
  WHEN r.expires_at<=statement_timestamp() THEN 'EXPIRED' ELSE 'ACTIVE' END,
 'replayed',p_replayed,'simulated',true);
$$;

CREATE FUNCTION bank.claim_benefit_points(p_scope uuid,p_kind text,p_period date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE g bank.benefit_grant%ROWTYPE; today_month date:=date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN jsonb_build_object('error','SCOPE_INACTIVE'); END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('WELCOME','MONTHLY') OR (p_kind='WELCOME' AND p_period IS NOT NULL)
 OR (p_kind='MONTHLY' AND (p_period IS NULL OR extract(day FROM p_period)<>1)) THEN RETURN jsonb_build_object('error','INVALID_BENEFIT'); END IF;
 SELECT * INTO g FROM bank.benefit_grant x WHERE x.scope_id=p_scope AND x.kind=p_kind AND x.period IS NOT DISTINCT FROM p_period;
 IF FOUND THEN RETURN bank.benefit_grant_json(g,true); END IF;
 IF bank.pocket_account_ledger(p_scope) IS NULL THEN RETURN jsonb_build_object('error','ACCOUNT_UNAVAILABLE'); END IF;
 IF p_kind='MONTHLY' AND p_period<>today_month THEN RETURN jsonb_build_object('error','BENEFIT_PERIOD_CHANGED'); END IF;
 IF p_kind='MONTHLY' AND NOT EXISTS(SELECT 1 FROM bank.benefit_grant WHERE scope_id=p_scope AND kind='WELCOME') THEN RETURN jsonb_build_object('error','BENEFIT_ENROLL_FIRST'); END IF;
 INSERT INTO bank.benefit_grant(scope_id,kind,period,points) VALUES(p_scope,p_kind,p_period,CASE WHEN p_kind='WELCOME' THEN 1200 ELSE 400 END) RETURNING * INTO g;
 RETURN bank.benefit_grant_json(g,false);
END; $$;

CREATE FUNCTION bank.redeem_benefit(p_scope uuid,p_key uuid,p_offer text,p_points integer,p_period date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE offer bank.benefit_offer%ROWTYPE; r bank.benefit_redemption%ROWTYPE; earned bigint; today_month date:=date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN jsonb_build_object('error','SCOPE_INACTIVE'); END IF;
 IF p_key IS NULL OR p_offer IS NULL OR p_points IS NULL OR p_points<1 OR p_period IS NULL OR extract(day FROM p_period)<>1 THEN RETURN jsonb_build_object('error','INVALID_BENEFIT'); END IF;
 SELECT * INTO r FROM bank.benefit_redemption x WHERE x.scope_id=p_scope AND x.key=p_key;
 IF FOUND THEN
  IF r.offer_code<>p_offer OR r.points<>p_points OR r.period<>p_period THEN RETURN jsonb_build_object('error','IDEMPOTENCY_CONFLICT'); END IF;
  RETURN bank.benefit_redemption_json(r,true);
 END IF;
 IF bank.pocket_account_ledger(p_scope) IS NULL THEN RETURN jsonb_build_object('error','ACCOUNT_UNAVAILABLE'); END IF;
 IF p_period<>today_month THEN RETURN jsonb_build_object('error','BENEFIT_PERIOD_CHANGED'); END IF;
 SELECT * INTO offer FROM bank.benefit_offer WHERE code=p_offer;
 IF NOT FOUND OR offer.points<>p_points THEN RETURN jsonb_build_object('error','INVALID_BENEFIT'); END IF;
 IF NOT EXISTS(SELECT 1 FROM bank.benefit_grant WHERE scope_id=p_scope AND kind='WELCOME') THEN RETURN jsonb_build_object('error','BENEFIT_ENROLL_FIRST'); END IF;
 IF EXISTS(SELECT 1 FROM bank.benefit_redemption WHERE scope_id=p_scope AND offer_code=p_offer AND period=p_period) THEN RETURN jsonb_build_object('error','BENEFIT_ALREADY_REDEEMED'); END IF;
 earned:=bank.benefit_earned(p_scope);
 IF bank.benefit_tier(earned)<offer.min_tier THEN RETURN jsonb_build_object('error','BENEFIT_TIER_REQUIRED'); END IF;
 IF earned-bank.benefit_spent(p_scope)<offer.points THEN RETURN jsonb_build_object('error','BENEFIT_INSUFFICIENT_POINTS'); END IF;
 IF (SELECT count(*) FROM bank.benefit_redemption WHERE scope_id=p_scope)>=1000 THEN RETURN jsonb_build_object('error','BENEFIT_LIMIT'); END IF;
 INSERT INTO bank.benefit_redemption(scope_id,key,offer_code,period,points,value_minor,coupon,expires_at)
 VALUES(p_scope,p_key,p_offer,p_period,offer.points,offer.value_minor,'WJ-DEMO-'||upper(replace(gen_random_uuid()::text,'-','')),statement_timestamp()+make_interval(secs=>offer.valid_days*86400))
 RETURNING * INTO r;
 RETURN bank.benefit_redemption_json(r,false);
END; $$;

CREATE FUNCTION bank.use_benefit(p_scope uuid,p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE r bank.benefit_redemption%ROWTYPE;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN jsonb_build_object('error','SCOPE_INACTIVE'); END IF;
 SELECT * INTO r FROM bank.benefit_redemption WHERE scope_id=p_scope AND id=p_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','BENEFIT_NOT_FOUND'); END IF;
 IF EXISTS(SELECT 1 FROM bank.benefit_use WHERE scope_id=p_scope AND redemption_id=p_id) THEN RETURN bank.benefit_redemption_json(r,true); END IF;
 IF bank.pocket_account_ledger(p_scope) IS NULL THEN RETURN jsonb_build_object('error','ACCOUNT_UNAVAILABLE'); END IF;
 IF r.expires_at<=statement_timestamp() THEN RETURN jsonb_build_object('error','BENEFIT_EXPIRED'); END IF;
 INSERT INTO bank.benefit_use(scope_id,redemption_id) VALUES(p_scope,p_id);
 RETURN bank.benefit_redemption_json(r,false);
END; $$;

CREATE FUNCTION bank.benefit_snapshot(p_scope uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 WITH owner AS (SELECT p_scope AS id WHERE bank.pocket_owner_active(p_scope)),
 clock AS (SELECT statement_timestamp() AS now_at,date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC')::date AS month),
 grants AS MATERIALIZED (SELECT g.* FROM bank.benefit_grant g JOIN owner o ON o.id=g.scope_id),
 redemptions AS MATERIALIZED (SELECT r.* FROM bank.benefit_redemption r JOIN owner o ON o.id=r.scope_id),
 totals AS (SELECT coalesce((SELECT sum(points) FROM grants),0) AS earned,coalesce((SELECT sum(points) FROM redemptions),0) AS spent),
 account AS (SELECT a.status FROM owner o JOIN bank.primary_account p ON p.scope_id=o.id JOIN bank.bank_account a ON a.scope_id=o.id AND a.id=p.account_id)
 SELECT jsonb_build_object('scopeId',p_scope,'simulated',true,'currency','EUR','asOf',c.now_at,'period',to_char(c.month,'YYYY-MM'),
  'accountStatus',coalesce((SELECT status FROM account),'NOT_OPEN'),'earned',t.earned,'spent',t.spent,'points',t.earned-t.spent,'tier',bank.benefit_tier(t.earned),
  'enrolled',EXISTS(SELECT 1 FROM grants WHERE kind='WELCOME'),'monthlyClaimed',EXISTS(SELECT 1 FROM grants WHERE kind='MONTHLY' AND period=c.month),
  'nextMonthlyAt',(c.month+interval '1 month')::date,'redemptionCount',(SELECT count(*) FROM redemptions),
  'activeCount',(SELECT count(*) FROM redemptions r WHERE r.expires_at>c.now_at AND NOT EXISTS(SELECT 1 FROM bank.benefit_use u WHERE u.scope_id=r.scope_id AND u.redemption_id=r.id)),
  'offers',(SELECT jsonb_agg(jsonb_build_object('code',a.code,'category',a.category,'points',a.points,'valueMinor',a.value_minor::text,'minTier',a.min_tier,'validDays',a.valid_days,'featured',a.featured,
     'redeemedThisMonth',EXISTS(SELECT 1 FROM redemptions r WHERE r.offer_code=a.code AND r.period=c.month)) ORDER BY a.featured DESC,a.points,a.code) FROM bank.benefit_offer a),
  'grants',coalesce((SELECT jsonb_agg(g.receipt ORDER BY g.recorded_at DESC,g.id DESC) FROM (SELECT x.id,x.recorded_at,bank.benefit_grant_json(x,false) AS receipt FROM bank.benefit_grant x JOIN owner o ON o.id=x.scope_id ORDER BY x.recorded_at DESC,x.id DESC LIMIT 24) g),'[]'::jsonb),
  'redemptions',coalesce((SELECT jsonb_agg(r.receipt ORDER BY r.recorded_at DESC,r.id DESC) FROM (SELECT x.id,x.recorded_at,bank.benefit_redemption_json(x,false) AS receipt FROM bank.benefit_redemption x JOIN owner o ON o.id=x.scope_id ORDER BY x.recorded_at DESC,x.id DESC LIMIT 50) r),'[]'::jsonb))
 FROM totals t CROSS JOIN clock c WHERE EXISTS(SELECT 1 FROM owner);
$$;

REVOKE ALL ON FUNCTION bank.benefit_earned(uuid),bank.benefit_spent(uuid),bank.benefit_tier(bigint),bank.check_benefit_grant(),bank.check_benefit_redemption(),bank.check_benefit_use(),
 bank.benefit_grant_json(bank.benefit_grant,boolean),bank.benefit_redemption_json(bank.benefit_redemption,boolean),
 bank.claim_benefit_points(uuid,text,date),bank.redeem_benefit(uuid,uuid,text,integer,date),bank.use_benefit(uuid,uuid),bank.benefit_snapshot(uuid) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.claim_benefit_points(uuid,text,date),bank.redeem_benefit(uuid,uuid,text,integer,date),bank.use_benefit(uuid,uuid),bank.benefit_snapshot(uuid) TO wjbank_app;
