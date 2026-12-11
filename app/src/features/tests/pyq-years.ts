import type { TestCard as TestCardT } from '@mts/api-contracts';

/** PYQ cards grouped by paper year, keeping the server's order. */
export function groupByYear(tests: TestCardT[]): [string, TestCardT[]][] {
  const groups = new Map<string, TestCardT[]>();
  for (const x of tests) {
    const key = x.year ? String(x.year) : 'Other papers';
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  return [...groups.entries()];
}
