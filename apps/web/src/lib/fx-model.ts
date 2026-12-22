export const FX_CODES = ["USD","GBP","CHF","JPY","BRL","CAD","AUD","CNY","SEK","NOK","DKK","PLN"] as const;
export type FxCode = (typeof FX_CODES)[number];
export type FxQuote = { quote: FxCode; rate: number; date: string };
export type FxSnapshot = { base: "EUR"; source: "BCE"; quotes: FxQuote[]; retrievedAt: string };
export const FX_GROUP_SIZE = 3;
export const FX_GROUPS = Math.ceil(FX_CODES.length / FX_GROUP_SIZE);

const isFxCode = (value: unknown): value is FxCode =>
  typeof value === "string" && FX_CODES.some(code => code === value);

export function normalizeFxRows(value: unknown): FxQuote[] {
  if (!Array.isArray(value)) return [];
  const found = new Map<FxCode, FxQuote>();
  for (const item of value) {
    if (!item || typeof item !== "object" || item.base !== "EUR" || !isFxCode(item.quote) ||
        typeof item.rate !== "number" || !Number.isFinite(item.rate) || item.rate <= 0 ||
        typeof item.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) continue;
    const time = Date.parse(item.date + "T00:00:00Z");
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== item.date) continue;
    const existing = found.get(item.quote);
    if (!existing || item.date > existing.date) {
      found.set(item.quote, { quote: item.quote, rate: item.rate, date: item.date });
    }
  }
  return FX_CODES.flatMap(code => found.has(code) ? [found.get(code)!] : []);
}

export function getFxGroup(group: number): FxCode[] {
  const normalized = ((Math.trunc(group) % FX_GROUPS) + FX_GROUPS) % FX_GROUPS;
  return FX_CODES.slice(normalized * FX_GROUP_SIZE, normalized * FX_GROUP_SIZE + FX_GROUP_SIZE);
}
