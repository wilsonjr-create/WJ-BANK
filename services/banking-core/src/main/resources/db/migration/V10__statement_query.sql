-- Read-only scoped statement. All totals and page rows use the same SQL snapshot.
CREATE INDEX journal_scope_recorded_idx ON bank.journal_entry(scope_id,recorded_at DESC,id DESC);
CREATE FUNCTION bank.query_primary_statement(
 p_scope uuid,p_from date,p_to date,p_direction text,p_operation text,
 p_min bigint,p_max bigint,p_search text,p_offset integer,p_limit integer,p_as_of timestamptz)
RETURNS TABLE(result_code text,as_of timestamptz,account_ref text,balance_minor text,
 total_count bigint,incoming_minor text,outgoing_minor text,net_minor text,
 journal_id uuid,operation_type text,amount_minor text,recorded_at timestamptz,
 transfer_id uuid,counterpart_ref text,contact_label text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 WITH args AS (
  SELECT least(coalesce(p_as_of,statement_timestamp()),statement_timestamp()) AS cutoff
  WHERE p_direction IN ('ALL','IN','OUT') AND p_operation IN ('ALL','OPENING_FUNDING','SIMULATION_FUNDING','INTERNAL_TRANSFER','REVERSAL')
   AND p_offset BETWEEN 0 AND 1000000 AND p_limit IN (25,50,1000)
   AND (p_min IS NULL OR p_min BETWEEN 0 AND 10000000000000)
   AND (p_max IS NULL OR p_max BETWEEN 0 AND 10000000000000)
   AND (p_min IS NULL OR p_max IS NULL OR p_min<=p_max)
   AND (p_from IS NULL OR p_to IS NULL OR p_from<=p_to)
   AND char_length(p_search)<=100
 ), owner AS (
  SELECT s.id FROM bank.banking_scope s WHERE s.id=p_scope AND
   ((s.kind='DEMO' AND s.expires_at>statement_timestamp()) OR
    (s.kind='REGISTERED' AND EXISTS(SELECT 1 FROM bank.registered_identity i WHERE i.scope_id=s.id AND i.enabled)))
 ), account AS (
  SELECT a.id,a.public_ref,l.id AS ledger_id FROM owner o
   JOIN bank.primary_account m ON m.scope_id=o.id
   JOIN bank.bank_account a ON a.id=m.account_id AND a.scope_id=o.id
   JOIN bank.ledger_account l ON l.scope_id=o.id AND l.bank_account_id=a.id
 ), movement AS MATERIALIZED (
  SELECT j.id,j.operation_type,j.recorded_at,
   sum(CASE p.side WHEN 'CREDIT' THEN p.amount_minor::numeric ELSE -p.amount_minor::numeric END) AS amount,
   coalesce(ts.id,tr.id) AS transfer_id,coalesce(ts.recipient_ref,tr.sender_ref) AS counterpart_ref,
   r.label AS contact_label
  FROM args x CROSS JOIN account a
   JOIN bank.journal_posting p ON p.scope_id=p_scope AND p.ledger_account_id=a.ledger_id
   JOIN bank.journal_entry j ON j.scope_id=p.scope_id AND j.id=p.journal_entry_id
   LEFT JOIN bank.internal_transfer ts ON ts.sender_scope_id=p_scope AND ts.sender_journal_id=j.id
   LEFT JOIN bank.internal_transfer tr ON tr.recipient_scope_id=p_scope AND tr.recipient_journal_id=j.id
   LEFT JOIN bank.saved_recipient r ON r.owner_scope_id=p_scope AND r.target_account_id=coalesce(ts.recipient_account_id,tr.sender_account_id)
  WHERE j.recorded_at<=x.cutoff
  GROUP BY j.id,j.operation_type,j.recorded_at,ts.id,tr.id,ts.recipient_ref,tr.sender_ref,r.label
 ), filtered AS MATERIALIZED (
  SELECT m.* FROM movement m WHERE
   (p_from IS NULL OR m.recorded_at>=p_from::timestamp AT TIME ZONE 'UTC')
   AND (p_to IS NULL OR m.recorded_at<(p_to+1)::timestamp AT TIME ZONE 'UTC')
   AND (p_direction='ALL' OR (p_direction='IN' AND m.amount>0) OR (p_direction='OUT' AND m.amount<0))
   AND (p_operation='ALL' OR m.operation_type=p_operation)
   AND (p_min IS NULL OR abs(m.amount)>=p_min) AND (p_max IS NULL OR abs(m.amount)<=p_max)
   AND (p_search='' OR strpos(lower(concat_ws(' ',m.id::text,m.operation_type,m.transfer_id::text,m.counterpart_ref,m.contact_label)),lower(p_search))>0)
 ), totals AS (
  SELECT count(*) AS n,coalesce(sum(amount) FILTER(WHERE amount>0),0) AS incoming,
    coalesce(sum(-amount) FILTER(WHERE amount<0),0) AS outgoing,coalesce(sum(amount),0) AS net FROM filtered
 ), balance AS (
  SELECT coalesce(sum(amount),0) AS amount FROM movement
 ), page AS (
  SELECT f.* FROM filtered f ORDER BY f.recorded_at DESC,f.id DESC
  OFFSET greatest(0,least(coalesce(p_offset,0),1000000)) LIMIT greatest(0,least(coalesce(p_limit,0),1000))
 )
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM owner) THEN 'SCOPE_INACTIVE'
        WHEN a.id IS NULL THEN 'ACCOUNT_NOT_OPEN' ELSE 'OK' END,
   x.cutoff,a.public_ref,b.amount::text,t.n,t.incoming::text,t.outgoing::text,t.net::text,
   p.id,p.operation_type,p.amount::text,p.recorded_at,p.transfer_id,p.counterpart_ref,p.contact_label
 FROM args x CROSS JOIN totals t CROSS JOIN balance b
 LEFT JOIN account a ON true LEFT JOIN page p ON true
 ORDER BY p.recorded_at DESC,p.id DESC;
$$;
REVOKE ALL ON FUNCTION bank.query_primary_statement(uuid,date,date,text,text,bigint,bigint,text,integer,integer,timestamptz) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.query_primary_statement(uuid,date,date,text,text,bigint,bigint,text,integer,integer,timestamptz) TO wjbank_app;
