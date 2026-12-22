-- Planning metadata only. The pocket's target and ledger remain authoritative.
CREATE TABLE bank.savings_goal (
 scope_id uuid NOT NULL, pocket_id uuid NOT NULL,
 start_day date NOT NULL, baseline_minor numeric NOT NULL CHECK(baseline_minor>=0 AND scale(baseline_minor)=0),
 deadline date NOT NULL CHECK(deadline>start_day),
 priority text NOT NULL CHECK(priority IN ('HIGH','MEDIUM','LOW')),
 monthly_minor bigint NOT NULL CHECK(monthly_minor BETWEEN 0 AND 100000000),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 archived boolean NOT NULL DEFAULT false,
 PRIMARY KEY(scope_id,pocket_id),
 FOREIGN KEY(scope_id,pocket_id) REFERENCES bank.pocket(scope_id,id)
);
REVOKE ALL ON bank.savings_goal FROM PUBLIC,wjbank_app;
CREATE FUNCTION bank.read_goals(p_scope uuid)
RETURNS TABLE(pocket_id uuid,name text,icon text,target_minor bigint,saved_minor numeric,pocket_version integer,pocket_archived boolean,
 start_day date,baseline_minor numeric,deadline date,priority text,monthly_minor bigint,version integer,archived boolean,
 auto_frequency text,auto_minor bigint,next_due date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT p.id,p.name,p.icon,p.target_minor,bank.pocket_balance(p.scope_id,p.ledger_id),p.version,p.archived,
 g.start_day,g.baseline_minor,g.deadline,g.priority,g.monthly_minor,g.version,g.archived,p.auto_frequency,p.auto_minor,p.next_due
 FROM bank.savings_goal g JOIN bank.pocket p ON p.scope_id=g.scope_id AND p.id=g.pocket_id
 WHERE g.scope_id=p_scope AND bank.pocket_owner_active(p_scope)
 ORDER BY g.archived,p.archived,g.deadline,p.id;
$$;
-- version=0 creates a new plan; existing version updates it. No transfer or journal is generated.
CREATE FUNCTION bank.save_goal(p_scope uuid,p_pocket uuid,p_version integer,p_pocket_version integer,p_target bigint,
 p_deadline date,p_priority text,p_monthly bigint,p_archive boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE p bank.pocket%ROWTYPE; g bank.savings_goal%ROWTYPE; today date:=(statement_timestamp() AT TIME ZONE 'UTC')::date; exists_goal boolean;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_pocket IS NULL OR p_version IS NULL OR p_version<0 OR p_pocket_version IS NULL OR p_pocket_version<1
 OR p_target IS NULL OR p_target NOT BETWEEN 1 AND 100000000 OR p_deadline IS NULL OR p_priority IS NULL
 OR p_priority NOT IN ('HIGH','MEDIUM','LOW') OR p_monthly IS NULL OR p_monthly NOT BETWEEN 0 AND 100000000 OR p_archive IS NULL
 THEN RETURN 'INVALID_GOAL'; END IF;
 SELECT * INTO p FROM bank.pocket x WHERE x.scope_id=p_scope AND x.id=p_pocket;
 IF NOT FOUND THEN RETURN 'GOAL_UNAVAILABLE'; END IF;
 SELECT * INTO g FROM bank.savings_goal x WHERE x.scope_id=p_scope AND x.pocket_id=p_pocket;
 exists_goal:=FOUND;
 IF p_version=0 AND exists_goal THEN
  IF g.deadline=p_deadline AND g.priority=p_priority AND g.monthly_minor=p_monthly AND g.archived=p_archive AND p.target_minor=p_target
   THEN RETURN 'OK'; END IF;
  RETURN 'GOAL_VERSION_CONFLICT';
 END IF;
 IF (NOT exists_goal AND p_version<>0) OR (exists_goal AND g.version<>p_version) OR p.version<>p_pocket_version
 THEN RETURN 'GOAL_VERSION_CONFLICT'; END IF;
 IF p.archived AND (NOT exists_goal OR NOT p_archive) THEN RETURN 'GOAL_UNAVAILABLE'; END IF;
 IF (NOT exists_goal AND p_archive) OR (p_deadline<=today AND (NOT exists_goal OR p_deadline<>g.deadline))
 OR p_deadline>today+3653 OR (exists_goal AND p_deadline<=g.start_day) THEN RETURN 'INVALID_GOAL'; END IF;
 IF p.archived AND p_target<>p.target_minor THEN RETURN 'GOAL_UNAVAILABLE'; END IF;
 IF p.target_minor<>p_target THEN
  UPDATE bank.pocket SET target_minor=p_target,version=version+1 WHERE scope_id=p_scope AND id=p_pocket;
 END IF;
 IF exists_goal THEN
  UPDATE bank.savings_goal SET deadline=p_deadline,priority=p_priority,monthly_minor=p_monthly,archived=p_archive,version=version+1
   WHERE scope_id=p_scope AND pocket_id=p_pocket;
 ELSE
  INSERT INTO bank.savings_goal(scope_id,pocket_id,start_day,baseline_minor,deadline,priority,monthly_minor)
   VALUES(p_scope,p_pocket,today,bank.pocket_balance(p_scope,p.ledger_id),p_deadline,p_priority,p_monthly);
 END IF;
 RETURN 'OK';
END; $$;
-- Closing balances derived from immutable pocket movements, not synthetic chart points.
CREATE FUNCTION bank.goal_history(p_scope uuid,p_pocket uuid)
RETURNS TABLE(day date,saved_minor numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 WITH owned AS (
  SELECT g.pocket_id FROM bank.savings_goal g WHERE g.scope_id=p_scope AND g.pocket_id=p_pocket AND bank.pocket_owner_active(p_scope)
 ), daily AS (
  SELECT (m.recorded_at AT TIME ZONE 'UTC')::date AS d,
   sum(CASE m.direction WHEN 'DEPOSIT' THEN m.amount_minor::numeric ELSE -m.amount_minor::numeric END) AS delta
  FROM owned o JOIN bank.pocket_movement m ON m.scope_id=p_scope AND m.pocket_id=o.pocket_id
  GROUP BY 1
 ), balances AS (
  SELECT d,sum(delta) OVER(ORDER BY d ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS balance FROM daily
 )
 SELECT d,balance FROM balances WHERE d>=(statement_timestamp() AT TIME ZONE 'UTC')::date-89 ORDER BY d;
$$;
REVOKE ALL ON FUNCTION bank.read_goals(uuid),bank.save_goal(uuid,uuid,integer,integer,bigint,date,text,bigint,boolean),bank.goal_history(uuid,uuid) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.read_goals(uuid),bank.save_goal(uuid,uuid,integer,integer,bigint,date,text,bigint,boolean),bank.goal_history(uuid,uuid) TO wjbank_app;
