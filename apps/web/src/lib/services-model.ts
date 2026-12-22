export const CREDIT_LIMIT = 500_000;
export const INITIAL_CREDIT_USED = 83_540;

export const DEMO_CONTACTS = [
  { id: "WJ-SIM-ALFA-001", name: "Conta Demo Lisboa", alias: "@demo-lisboa", initials: "DL" },
  { id: "WJ-SIM-BETA-002", name: "Conta Demo Madrid", alias: "@demo-madrid", initials: "DM" },
  { id: "WJ-SIM-GAMA-003", name: "Conta Demo Dublin", alias: "@demo-dublin", initials: "DD" },
  { id: "WJ-SIM-DELTA-004", name: "Conta Demo Paris", alias: "@demo-paris", initials: "DP" },
  { id: "WJ-SIM-OMEGA-005", name: "Conta Demo Berlim", alias: "@demo-berlim", initials: "DB" }
] as const;
export type DemoContact = (typeof DEMO_CONTACTS)[number];

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();

export function searchDemoContacts(query: string): DemoContact[] {
  const key = normalize(query);
  return DEMO_CONTACTS.filter(contact => normalize(contact.name+" "+contact.alias+" "+contact.id).includes(key));
}

/** Simulation only — exact cents, no account, balance, or ledger mutation. */
export function adjustDemoAmount(current: number, delta: number, ceiling: number): number | null {
  if (![current,delta,ceiling].every(Number.isSafeInteger) || current < 0 || ceiling < 0 || current > ceiling || delta === 0) return null;
  const next = current + delta;
  return Number.isSafeInteger(next) && next >= 0 && next <= ceiling ? next : null;
}
