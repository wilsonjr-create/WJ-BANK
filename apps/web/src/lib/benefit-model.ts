export const CODES=["WJ-CAF","WJ-RST","WJ-MOB","WJ-BOK","WJ-DIG","WJ-LNG","WJ-BAG","WJ-WEL"] as const;
export const CATEGORIES=["TRAVEL","DINING","SHOPPING","MOBILITY","DIGITAL","LIFESTYLE"] as const;
export type OfferCode=typeof CODES[number];
export type Category=typeof CATEGORIES[number];
export type Tier=1|2|3;
export type GrantKind="WELCOME"|"MONTHLY";
export type VoucherStatus="ACTIVE"|"USED"|"EXPIRED";
export type Offer={code:OfferCode;category:Category;points:number;valueMinor:string;minTier:Tier;validDays:number;featured:boolean;redeemedThisMonth:boolean};
export type RedeemRequest={key:string;offerCode:OfferCode;points:number;period:string};
export type Grant={id:string;kind:GrantKind;period:string|null;points:number;recordedAt:string;replayed:boolean;simulated:true};
export type Redemption=RedeemRequest&{id:string;valueMinor:string;coupon:string;recordedAt:string;expiresAt:string;usedAt:string|null;status:VoucherStatus;replayed:boolean;simulated:true};
export type Profile={scopeId:string;simulated:true;currency:"EUR";asOf:string;period:string;accountStatus:"ACTIVE"|"FROZEN"|"CLOSED"|"NOT_OPEN";earned:number;spent:number;points:number;tier:Tier;enrolled:boolean;monthlyClaimed:boolean;nextMonthlyAt:string;redemptionCount:number;activeCount:number;offers:Offer[];grants:Grant[];redemptions:Redemption[]};
const uuid=(s:unknown):s is string=>typeof s==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const code=(s:unknown):s is OfferCode=>typeof s==="string"&&CODES.includes(s as OfferCode);
const period=(s:unknown):s is string=>typeof s==="string"&&/^20\d{2}-(0[1-9]|1[0-2])$|^2100-(0[1-9]|1[0-2])$/.test(s);
const day=(s:unknown):s is string=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const instant=(s:unknown):s is string=>typeof s==="string"&&s.includes("T")&&Number.isFinite(Date.parse(s));
const integer=(n:unknown,max=100000000):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0&&n<=max;
const positive=(n:unknown,max=100000):n is number=>integer(n,max)&&n>0;
const minor=(s:unknown):s is string=>typeof s==="string"&&/^[1-9][0-9]{0,5}$/.test(s)&&Number(s)>=100&&Number(s)<=100000;
const check=(v:unknown)=>{if(!v)throw Error("Invalid benefit response");};
const datePeriod=(stamp:string)=>new Date(stamp).toISOString().slice(0,7);
const nextMonth=(month:string)=>{const d=new Date(month+"-01T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+1);return d.toISOString().slice(0,10);};
export function tierFor(earned:number):Tier{return earned>=2800?3:earned>=1600?2:1;}
export function tierProgress(earned:number){
 const tier=tierFor(earned),floor=tier===1?0:tier===2?1600:2800,next=tier===1?1600:tier===2?2800:null;
 return {tier,next,remaining:next===null?0:Math.max(0,next-earned),percent:next===null?100:Math.max(0,Math.min(100,(earned-floor)/(next-floor)*100))};
}
export function validRedeem(v:unknown):v is RedeemRequest{
 if(!v||typeof v!=="object")return false;const r=v as RedeemRequest;return uuid(r.key)&&code(r.offerCode)&&positive(r.points)&&period(r.period);
}
export function decodeGrant(raw:unknown,expected?:{kind:GrantKind;period:string|null}):Grant{
 const g=raw as Grant;check(g&&uuid(g.id)&&["WELCOME","MONTHLY"].includes(g.kind)&&instant(g.recordedAt)&&typeof g.replayed==="boolean"&&g.simulated===true);
 check(g.kind==="WELCOME"?g.period===null&&g.points===1200:period(g.period)&&g.period===datePeriod(g.recordedAt)&&g.points===400);
 if(expected)check(g.kind===expected.kind&&g.period===expected.period);
 return g;
}
export function decodeRedemption(raw:unknown,expected?:RedeemRequest):Redemption{
 check(validRedeem(raw));const r=raw as Redemption;
 check(uuid(r.id)&&minor(r.valueMinor)&&typeof r.coupon==="string"&&/^WJ-DEMO-[A-F0-9]{32}$/.test(r.coupon)
 &&instant(r.recordedAt)&&instant(r.expiresAt)&&Date.parse(r.expiresAt)>Date.parse(r.recordedAt)&&datePeriod(r.recordedAt)===r.period&&typeof r.replayed==="boolean"&&r.simulated===true
 &&["ACTIVE","USED","EXPIRED"].includes(r.status)&&(r.status==="USED"?instant(r.usedAt)&&Date.parse(r.usedAt!)>=Date.parse(r.recordedAt)&&Date.parse(r.usedAt!)<Date.parse(r.expiresAt):r.usedAt===null));
 if(expected)check(r.key===expected.key&&r.offerCode===expected.offerCode&&r.points===expected.points&&r.period===expected.period);
 return r;
}
export function decodeProfile(raw:unknown,scope:string):Profile{
 const p=raw as Profile;
 check(p&&uuid(scope)&&p.scopeId===scope&&p.simulated===true&&p.currency==="EUR"&&instant(p.asOf)&&period(p.period)&&datePeriod(p.asOf)===p.period
 &&["ACTIVE","FROZEN","CLOSED","NOT_OPEN"].includes(p.accountStatus)&&integer(p.earned)&&integer(p.spent)&&integer(p.points)&&p.points===p.earned-p.spent&&p.tier===tierFor(p.earned)
 &&typeof p.enrolled==="boolean"&&typeof p.monthlyClaimed==="boolean"&&p.enrolled===(p.earned>=1200)&&(!p.monthlyClaimed||p.enrolled)
 &&day(p.nextMonthlyAt)&&p.nextMonthlyAt===nextMonth(p.period)&&integer(p.redemptionCount,1000)&&integer(p.activeCount,24)&&p.activeCount<=p.redemptionCount
 &&Array.isArray(p.offers)&&p.offers.length===CODES.length&&Array.isArray(p.grants)&&p.grants.length<=24&&Array.isArray(p.redemptions)&&p.redemptions.length===Math.min(50,p.redemptionCount));
 check(p.earned===0||p.earned>=1200&&(p.earned-1200)%400===0);
 const offers=new Map<OfferCode,Offer>();for(const o of p.offers){check(o&&code(o.code)&&!offers.has(o.code)&&CATEGORIES.includes(o.category)&&positive(o.points)&&minor(o.valueMinor)&&[1,2,3].includes(o.minTier)&&positive(o.validDays,60)&&typeof o.featured==="boolean"&&typeof o.redeemedThisMonth==="boolean");offers.set(o.code,o);}
 const grants=new Set<string>();let earned=0;for(const g of p.grants){decodeGrant(g);check(!grants.has(g.kind+g.period)&&Date.parse(g.recordedAt)<=Date.parse(p.asOf));grants.add(g.kind+g.period);earned+=g.points;}
 check(p.monthlyClaimed===grants.has("MONTHLY"+p.period)&&earned<=p.earned&&(p.grants.length<24?earned===p.earned:true));
 const keys=new Set<string>(),ids=new Set<string>(),monthly=new Set<OfferCode>();let spent=0,active=0;
 for(const r of p.redemptions){
  decodeRedemption(r);const o=offers.get(r.offerCode)!;check(o&&o.points===r.points&&o.valueMinor===r.valueMinor&&Date.parse(r.expiresAt)-Date.parse(r.recordedAt)===o.validDays*86400000
  &&Date.parse(r.recordedAt)<=Date.parse(p.asOf)&&(!r.usedAt||Date.parse(r.usedAt)<=Date.parse(p.asOf))&&!keys.has(r.key)&&!ids.has(r.id)
  &&r.status===(r.usedAt?"USED":Date.parse(r.expiresAt)<=Date.parse(p.asOf)?"EXPIRED":"ACTIVE"));
  keys.add(r.key);ids.add(r.id);spent+=r.points;if(r.status==="ACTIVE")active++;
  if(r.period===p.period){check(!monthly.has(r.offerCode));monthly.add(r.offerCode);}
 }
 check(spent<=p.spent&&(p.redemptionCount<=50?spent===p.spent:true)&&active===p.activeCount&&p.offers.every(o=>o.redeemedThisMonth===monthly.has(o.code)));
 return p;
}
export type Availability="AVAILABLE"|"ACCOUNT"|"ENROLL"|"REDEEMED"|"TIER"|"POINTS"|"LIMIT";
export function eligibility(p:Profile,o:Offer):Availability{
 if(p.accountStatus!=="ACTIVE")return "ACCOUNT";if(!p.enrolled)return "ENROLL";if(o.redeemedThisMonth)return "REDEEMED";if(p.tier<o.minTier)return "TIER";if(p.points<o.points)return "POINTS";if(p.redemptionCount>=1000)return "LIMIT";return "AVAILABLE";
}
export function definitiveRejection(status:number,code:string){
 return status===400&&code==="INVALID_BENEFIT"||status===409&&["ACCOUNT_UNAVAILABLE","BENEFIT_PERIOD_CHANGED","BENEFIT_ENROLL_FIRST","BENEFIT_ALREADY_REDEEMED","BENEFIT_TIER_REQUIRED","BENEFIT_INSUFFICIENT_POINTS","BENEFIT_LIMIT"].includes(code);
}
export function activity(p:Profile){
 return [...p.grants.map(g=>({id:g.id,kind:g.kind,code:null,points:g.points,at:g.recordedAt})),...p.redemptions.map(r=>({id:r.id,kind:"REDEEM" as const,code:r.offerCode,points:-r.points,at:r.recordedAt}))].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||a.id.localeCompare(b.id));
}
