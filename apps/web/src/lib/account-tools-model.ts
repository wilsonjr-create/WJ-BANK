export type DemoMovement = { amount: number; category: string };

export function parseEuroCents(input: string): number | null {
  const clean = input.trim()
    .replace(/[٠-٩۰-۹０-９]/g, digit => String(digit.charCodeAt(0) - (digit >= "０" ? 0xff10 : digit >= "۰" ? 0x06f0 : 0x0660)))
    .replace(/[,.٫．，]/g, ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2,"0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function savingsMonths(targetCents: number | null, monthlyCents: number | null): number | null {
  if (targetCents === null || monthlyCents === null || !Number.isSafeInteger(targetCents) || !Number.isSafeInteger(monthlyCents) ||
      targetCents <= 0 || monthlyCents <= 0) return null;
  return Math.ceil(targetCents / monthlyCents);
}

export function spendingSummary(movements: readonly DemoMovement[]) {
  const groups = new Map<string, number>();
  let total = 0;
  for (const movement of movements) {
    if (!Number.isSafeInteger(movement.amount) || movement.amount >= 0 || movement.category === "Cofrinhos") continue;
    const value = -movement.amount;
    total += value;
    groups.set(movement.category,(groups.get(movement.category)||0)+value);
  }
  return { total, groups: Array.from(groups,([name,cents])=>({name,cents})).sort((a,b)=>b.cents-a.cents) };
}

export function illustrativeCashback(movements: readonly DemoMovement[]) {
  const eligible = movements.filter(movement => movement.category === "Compras" || movement.category === "Restauração");
  return Math.round(spendingSummary(eligible).total / 100);
}
