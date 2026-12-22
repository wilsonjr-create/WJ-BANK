/** Read-only presentation model. All amounts are validated integer euro cents. */
export type AccountActivityRow={
  journalId:string;
  operationType:string;
  recordedAt:string;
  amount:number;
  counterpartRef:string|null;
  transferId:string|null;
};
export const ACCOUNT_PERIODS=[7,30,90] as const;
export type AccountPeriod=typeof ACCOUNT_PERIODS[number];
const dayMs=86400000;
function assertSafeAmount(amount:number){
  if(!Number.isSafeInteger(amount)||Math.abs(amount)>10_000_000_000_000)throw Error("INVALID_MINOR");
}
export function summarizeAccountActivity(rows:readonly AccountActivityRow[],capturedAt:string,period:AccountPeriod){
  if(!ACCOUNT_PERIODS.includes(period))throw Error("INVALID_PERIOD");
  const end=Date.parse(capturedAt);
  if(!Number.isFinite(end))throw Error("INVALID_SNAPSHOT_DATE");
  const start=Math.floor(end/dayMs)*dayMs-(period-1)*dayMs;
  let incoming=0,outgoing=0,count=0;
  for(const row of rows){
    assertSafeAmount(row.amount);
    const time=Date.parse(row.recordedAt);
    if(!Number.isFinite(time))throw Error("INVALID_ACTIVITY_DATE");
    if(time<start||time>end)continue;
    count++;
    if(row.amount>0)incoming+=row.amount;
    else if(row.amount<0)outgoing-=row.amount;
  }
  if(!Number.isSafeInteger(incoming)||!Number.isSafeInteger(outgoing)||!Number.isSafeInteger(incoming-outgoing))throw Error("UNSAFE_TOTAL");
  return {incoming,outgoing,net:incoming-outgoing,count};
}
export function euroDecimal(cents:number):string{
  assertSafeAmount(cents);
  const abs=Math.abs(cents);
  return (cents<0?"-":"")+Math.floor(abs/100)+"."+String(abs%100).padStart(2,"0");
}
const quote=(value:string)=>'"'+value.replace(/"/g,'""')+'"';
// Prefix formula-like TEXT values before CSV quoting. Amounts are formatted
// from exact integer cents separately; ordinary negative numbers stay numeric.
function safeText(value:string):string{
  return quote(/^[\u0000-\u0020]*[=+\-@]/.test(value)||/^[\t\r\n]/.test(value)?"'"+value:value);
}
export function accountActivityCsv(rows:readonly AccountActivityRow[]):string{
  const header=["simulated","recorded_at_utc","operation_type","amount_eur","currency","journal_id","counterpart_reference","transfer_id"];
  const body=rows.map(row=>[
    "true",safeText(new Date(row.recordedAt).toISOString()),safeText(row.operationType),euroDecimal(row.amount),"EUR",
    safeText(row.journalId),safeText(row.counterpartRef??""),safeText(row.transferId??"")
  ].join(","));
  return [header.join(","),...body].join("\r\n")+"\r\n";
}
