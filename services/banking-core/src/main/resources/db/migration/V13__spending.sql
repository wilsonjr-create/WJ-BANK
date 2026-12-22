-- Classification and budget metadata only. No new ledger operation or balance.
CREATE TABLE bank.spending_category (
 scope_id uuid NOT NULL, journal_id uuid NOT NULL,
 category text NOT NULL CHECK(category IN ('FOOD','TRANSPORT','HOUSING','SHOPPING','SERVICES','HEALTH','EDUCATION','LEISURE','OTHER','UNCLASSIFIED','EXCLUDED')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 PRIMARY KEY(scope_id,journal_id),
 FOREIGN KEY(scope_id,journal_id) REFERENCES bank.journal_entry(scope_id,id)
);
CREATE TABLE bank.spending_budget (
 scope_id uuid NOT NULL REFERENCES bank.banking_scope(id), month date NOT NULL CHECK(extract(day FROM month)=1),
 category text NOT NULL CHECK(category IN ('FOOD','TRANSPORT','HOUSING','SHOPPING','SERVICES','HEALTH','EDUCATION','LEISURE','OTHER')),
 limit_minor bigint NOT NULL CHECK(limit_minor BETWEEN 0 AND 100000000),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 PRIMARY KEY(scope_id,month,category)
);
REVOKE ALL ON bank.spending_category,bank.spending_budget FROM PUBLIC,wjbank_app;
CREATE INDEX spending_transfer_scope_time_idx ON bank.internal_transfer(sender_scope_id,recorded_at DESC);
CREATE FUNCTION bank.save_spending_category(p_scope uuid,p_journal uuid,p_category text,p_version integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE old bank.spending_category%ROWTYPE;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_category IS NULL OR p_category NOT IN ('FOOD','TRANSPORT','HOUSING','SHOPPING','SERVICES','HEALTH','EDUCATION','LEISURE','OTHER','UNCLASSIFIED','EXCLUDED')
 OR p_version IS NULL OR p_version<0 OR p_journal IS NULL THEN RETURN 'INVALID_SPENDING'; END IF;
 -- The immutable transfer contract verifies the sender-side debit and amount.
 IF NOT EXISTS(SELECT 1 FROM bank.internal_transfer t JOIN bank.primary_account a ON a.scope_id=t.sender_scope_id AND a.account_id=t.sender_account_id
 WHERE t.sender_scope_id=p_scope AND t.sender_journal_id=p_journal) THEN RETURN 'SPENDING_UNAVAILABLE'; END IF;
 SELECT * INTO old FROM bank.spending_category WHERE scope_id=p_scope AND journal_id=p_journal;
 IF FOUND THEN
  IF old.category=p_category THEN RETURN 'OK'; END IF;
  IF old.version<>p_version THEN RETURN 'SPENDING_VERSION_CONFLICT'; END IF;
  UPDATE bank.spending_category SET category=p_category,version=version+1 WHERE scope_id=p_scope AND journal_id=p_journal;
 ELSE
  IF p_version<>0 THEN RETURN 'SPENDING_VERSION_CONFLICT'; END IF;
  INSERT INTO bank.spending_category(scope_id,journal_id,category) VALUES(p_scope,p_journal,p_category);
 END IF;
 RETURN 'OK';
END; $$;
CREATE FUNCTION bank.save_spending_budget(p_scope uuid,p_month date,p_category text,p_limit bigint,p_version integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE old bank.spending_budget%ROWTYPE; current_month date:=date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_month IS NULL OR extract(day FROM p_month)<>1 OR p_month>current_month OR p_month<(current_month-interval '119 months')::date
 OR p_category IS NULL OR p_category NOT IN ('FOOD','TRANSPORT','HOUSING','SHOPPING','SERVICES','HEALTH','EDUCATION','LEISURE','OTHER')
 OR p_limit IS NULL OR p_limit NOT BETWEEN 0 AND 100000000 OR p_version IS NULL OR p_version<0 THEN RETURN 'INVALID_SPENDING'; END IF;
 IF NOT EXISTS(SELECT 1 FROM bank.primary_account a WHERE a.scope_id=p_scope) THEN RETURN 'ACCOUNT_NOT_OPEN'; END IF;
 SELECT * INTO old FROM bank.spending_budget WHERE scope_id=p_scope AND month=p_month AND category=p_category;
 IF FOUND THEN
  IF old.limit_minor=p_limit THEN RETURN 'OK'; END IF;
  IF old.version<>p_version THEN RETURN 'SPENDING_VERSION_CONFLICT'; END IF;
  UPDATE bank.spending_budget SET limit_minor=p_limit,version=version+1 WHERE scope_id=p_scope AND month=p_month AND category=p_category;
 ELSE
  IF p_version<>0 THEN RETURN 'SPENDING_VERSION_CONFLICT'; END IF;
  INSERT INTO bank.spending_budget(scope_id,month,category,limit_minor) VALUES(p_scope,p_month,p_category,p_limit);
 END IF;
 RETURN 'OK';
END; $$;
-- Every aggregate, recurring candidate and history page shares the same SQL statement snapshot.
CREATE FUNCTION bank.query_spending(p_scope uuid,p_month date,p_filter text,p_search text,p_offset integer,p_limit integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 WITH args AS (
 SELECT p_month AS month,(p_month+interval '1 month')::date AS next_month,(p_month-interval '5 months')::date AS start_month
 WHERE bank.pocket_owner_active(p_scope) AND p_month IS NOT NULL AND extract(day FROM p_month)=1
 AND p_month<=date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC')::date
 AND p_month>=(date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC')-interval '119 months')::date
 AND p_filter IN ('ALL','SPENDING','FOOD','TRANSPORT','HOUSING','SHOPPING','SERVICES','HEALTH','EDUCATION','LEISURE','OTHER','UNCLASSIFIED','EXCLUDED')
 AND p_search IS NOT NULL AND char_length(p_search)<=100 AND p_offset BETWEEN 0 AND 1000000 AND p_limit IN (25,1000) AND (p_limit<>1000 OR p_offset=0)
 ), categories AS (
 SELECT unnest(ARRAY['FOOD','TRANSPORT','HOUSING','SHOPPING','SERVICES','HEALTH','EDUCATION','LEISURE','OTHER']) AS category
 ), movements AS MATERIALIZED (
 SELECT t.sender_journal_id AS journal_id,t.recipient_ref AS counterpart_ref,r.label AS contact_label,t.amount_minor,
 j.recorded_at,date_trunc('month',j.recorded_at AT TIME ZONE 'UTC')::date AS month,
 coalesce(c.category,'UNCLASSIFIED') AS category,coalesce(c.version,0) AS version
 FROM args x JOIN bank.internal_transfer t ON t.sender_scope_id=p_scope
 JOIN bank.primary_account a ON a.scope_id=t.sender_scope_id AND a.account_id=t.sender_account_id
 JOIN bank.journal_entry j ON j.scope_id=t.sender_scope_id AND j.id=t.sender_journal_id
 LEFT JOIN bank.spending_category c ON c.scope_id=t.sender_scope_id AND c.journal_id=t.sender_journal_id
 LEFT JOIN bank.saved_recipient r ON r.owner_scope_id=t.sender_scope_id AND r.target_account_id=t.recipient_account_id
 WHERE j.recorded_at>=x.start_month::timestamp AT TIME ZONE 'UTC'
 AND j.recorded_at<x.next_month::timestamp AT TIME ZONE 'UTC' AND j.recorded_at<=statement_timestamp()
 ), current_rows AS MATERIALIZED (SELECT m.* FROM movements m WHERE m.month=p_month),
 category_stats AS (
 SELECT c.category,coalesce(sum(m.amount_minor),0)::text AS spent_minor,count(m.journal_id) AS count,
 coalesce(b.limit_minor,0)::text AS budget_minor,coalesce(b.version,0) AS budget_version
 FROM categories c LEFT JOIN current_rows m ON m.category=c.category
 LEFT JOIN bank.spending_budget b ON b.scope_id=p_scope AND b.month=p_month AND b.category=c.category
 GROUP BY c.category,b.limit_minor,b.version
 ), trend AS (
 SELECT d::date AS month,coalesce(sum(m.amount_minor) FILTER(WHERE m.category NOT IN ('UNCLASSIFIED','EXCLUDED')),0)::text AS spent_minor
 FROM args x CROSS JOIN LATERAL generate_series(x.start_month::timestamp,x.month::timestamp,interval '1 month') AS dates(d)
 LEFT JOIN movements m ON m.month=d::date GROUP BY d
 ), filtered AS MATERIALIZED (
 SELECT m.* FROM current_rows m WHERE (p_filter='ALL' OR (p_filter='SPENDING' AND m.category NOT IN ('UNCLASSIFIED','EXCLUDED')) OR p_filter=m.category)
 AND (p_search='' OR strpos(lower(concat_ws(' ',m.contact_label,m.counterpart_ref,m.journal_id::text)),lower(p_search))>0)
 ), page AS (SELECT * FROM filtered ORDER BY recorded_at DESC,journal_id DESC OFFSET greatest(0,least(coalesce(p_offset,0),1000000)) LIMIT greatest(0,least(coalesce(p_limit,0),1000))),
 top_rows AS (SELECT * FROM current_rows WHERE category NOT IN ('UNCLASSIFIED','EXCLUDED') ORDER BY amount_minor DESC,journal_id LIMIT 5),
 recurring AS (
 SELECT counterpart_ref,category,max(contact_label) AS contact_label,count(*) AS count,count(DISTINCT month) AS months,
 sum(amount_minor)::text AS total_minor,(max(recorded_at) AT TIME ZONE 'UTC')::date AS last_day
 FROM movements WHERE month>=(p_month-interval '2 months')::date AND category NOT IN ('UNCLASSIFIED','EXCLUDED')
 GROUP BY counterpart_ref,category HAVING count(DISTINCT month)>=2 ORDER BY count(DISTINCT month) DESC,sum(amount_minor) DESC,counterpart_ref,category LIMIT 10
 )
 SELECT jsonb_build_object('scopeId',p_scope,'currency','EUR','simulated',true,'asOf',statement_timestamp(),'month',p_month,
 'accountOpen',EXISTS(SELECT 1 FROM bank.primary_account a WHERE a.scope_id=p_scope),
 'spentMinor',(SELECT coalesce(sum(amount_minor) FILTER(WHERE category NOT IN ('UNCLASSIFIED','EXCLUDED')),0)::text FROM current_rows),
 'unclassifiedMinor',(SELECT coalesce(sum(amount_minor) FILTER(WHERE category='UNCLASSIFIED'),0)::text FROM current_rows),
 'excludedMinor',(SELECT coalesce(sum(amount_minor) FILTER(WHERE category='EXCLUDED'),0)::text FROM current_rows),
 'classifiedCount',(SELECT count(*) FROM current_rows WHERE category NOT IN ('UNCLASSIFIED','EXCLUDED')),
 'categories',(SELECT jsonb_agg(jsonb_build_object('category',category,'spentMinor',spent_minor,'count',count,'budgetMinor',budget_minor,'budgetVersion',budget_version) ORDER BY category) FROM category_stats),
 'trend',(SELECT jsonb_agg(jsonb_build_object('month',month,'spentMinor',spent_minor) ORDER BY month) FROM trend),
 'top',coalesce((SELECT jsonb_agg(jsonb_build_object('journalId',journal_id,'counterpartRef',counterpart_ref,'contactLabel',contact_label,'amountMinor',amount_minor::text,'recordedAt',recorded_at,'category',category,'version',version) ORDER BY amount_minor DESC,journal_id) FROM top_rows),'[]'::jsonb),
 'recurring',coalesce((SELECT jsonb_agg(jsonb_build_object('counterpartRef',counterpart_ref,'contactLabel',contact_label,'category',category,'count',count,'months',months,'totalMinor',total_minor,'lastDay',last_day) ORDER BY months DESC,total_minor::numeric DESC,counterpart_ref,category) FROM recurring),'[]'::jsonb),
 'offset',p_offset,'limit',p_limit,'totalCount',(SELECT count(*) FROM filtered),'filteredMinor',(SELECT coalesce(sum(amount_minor),0)::text FROM filtered),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('journalId',journal_id,'counterpartRef',counterpart_ref,'contactLabel',contact_label,'amountMinor',amount_minor::text,'recordedAt',recorded_at,'category',category,'version',version) ORDER BY recorded_at DESC,journal_id DESC) FROM page),'[]'::jsonb))
 FROM args;
$$;
REVOKE ALL ON FUNCTION bank.save_spending_category(uuid,uuid,text,integer),bank.save_spending_budget(uuid,date,text,bigint,integer),bank.query_spending(uuid,date,text,text,integer,integer) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.save_spending_category(uuid,uuid,text,integer),bank.save_spending_budget(uuid,date,text,bigint,integer),bank.query_spending(uuid,date,text,text,integer,integer) TO wjbank_app;
