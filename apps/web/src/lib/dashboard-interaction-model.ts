/** Interpolate integer cents for presentation only. Never used in ledger calculations. */
export function interpolateCents(start: number, end: number, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  return Math.round(start + (end - start) * (1 - Math.pow(1 - p, 3)));
}

/** Accent-insensitive search for the simulated statement. */
export function normalizeStatementQuery(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function matchesStatementQuery(fields: readonly string[], query: string): boolean {
  return normalizeStatementQuery(fields.join(" ")).includes(normalizeStatementQuery(query));
}
