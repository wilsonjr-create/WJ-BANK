export type Period = 7 | 30 | 90;
export type BalancePoint = { date: string; cents: number };

export const DEMO_BALANCE = 2_485_090;
export const PERIODS: Period[] = [7, 30, 90];

// Synthetic visual fixtures only, never ledger balances or live financial data.
const ANCHORS: ReadonlyArray<readonly [number, number]> = [
  [0, 1_985_000], [8, 2_030_000], [14, 1_990_000], [23, 2_135_000],
  [32, 2_080_000], [39, 2_255_000], [47, 2_180_000], [55, 2_295_000],
  [60, 2_255_000], [65, 2_374_000], [69, 2_317_000], [73, 2_456_000],
  [77, 2_418_000], [81, 2_519_500], [85, 2_361_570], [89, DEMO_BALANCE]
];

export function getDemoHistory(period: Period): BalancePoint[] {
  const firstDate = Date.UTC(2026, 10, 1);
  const result: BalancePoint[] = [];
  for (let day = 0; day < 90; day++) {
    let interval = 0;
    while (interval < ANCHORS.length - 2 && day > ANCHORS[interval + 1][0]) interval++;
    const [leftDay, left] = ANCHORS[interval];
    const [rightDay, right] = ANCHORS[interval + 1];
    const fraction = (day - leftDay) / (rightDay - leftDay);
    result.push({
      date: new Date(firstDate + day * 86_400_000).toISOString().slice(0, 10),
      cents: Math.round(left + (right - left) * fraction)
    });
  }
  return result.slice(-period);
}

export function getChartScale(points: BalancePoint[]) {
  const min = Math.min(...points.map(point => point.cents));
  const max = Math.max(...points.map(point => point.cents));
  const raw = (max - min) / 4;
  const step = [10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000].find(value => value >= raw)
    ?? Math.ceil(raw / 100_000) * 100_000;
  const low = Math.floor(min / step) * step;
  const high = low + step * 5;
  const ticks = Array.from({ length: 6 }, (_, i) => high - i * step);
  return { low, high, ticks };
}
