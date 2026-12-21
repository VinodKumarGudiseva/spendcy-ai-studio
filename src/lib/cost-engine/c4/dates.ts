export function c4DateOrdinal(value: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) return undefined;
  return Math.floor(date.valueOf() / 86_400_000);
}

export function isC4CalendarDate(value: string): boolean {
  return c4DateOrdinal(value) !== undefined;
}

/** Both effective bounds are inclusive, matching catalogue context-tier bounds. */
export function isC4DateWithinEffectivePeriod(
  asOfDate: string,
  effectiveFrom?: string,
  effectiveThrough?: string,
): boolean {
  const asOf = c4DateOrdinal(asOfDate);
  const from = effectiveFrom === undefined ? undefined : c4DateOrdinal(effectiveFrom);
  const through = effectiveThrough === undefined ? undefined : c4DateOrdinal(effectiveThrough);
  if (asOf === undefined || (effectiveFrom !== undefined && from === undefined) || (effectiveThrough !== undefined && through === undefined)) return false;
  if (from !== undefined && asOf < from) return false;
  return through === undefined || asOf <= through;
}
