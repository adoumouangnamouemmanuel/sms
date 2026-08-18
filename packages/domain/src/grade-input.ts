/**
 * Phase 5.4 - grade input normalization (roadmap §11.4).
 *
 * The grid accepts comma or period as decimal separator (AGENTS.md §9.1),
 * normalizes once at the input boundary, and validates before persistence.
 * Empty/malformed input yields `null` - never 0 (zero is a valid grade and is
 * only ever produced by typing an explicit "0").
 */

/**
 * Parse a grade string (comma or period) to integer hundredths.
 *
 * Returns `null` for unparseable input: an empty or malformed field must never
 * commit 0 or the scale maximum. A bare "0" or "0,00" is a valid zero.
 */
export function parseGradeInput(value: string): { ok: true; hundredths: number } | { ok: false } {
  const normalized = value.trim().replace(',', '.');

  // Plain decimal only - a parseFloat prefix match would silently commit a
  // wrong value for "12abc" or "1,234,56".
  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return { ok: false };
  }

  const parsed = Number.parseFloat(normalized);

  if (!Number.isFinite(parsed)) {
    return { ok: false };
  }

  return { ok: true, hundredths: Math.round(parsed * 100) };
}

/**
 * Render hundredths for a grade cell. The scale maximum drives the decimals:
 * a /20 scale shows "14,5" for half marks and "12" for whole marks; precision
 * beyond hundredths is otherwise two decimals.
 */
export function formatGradeHundredths(hundredths: number, scaleMax: number): string {
  if (hundredths % 100 === 0) {
    return String(hundredths / 100);
  }
  if (hundredths % 10 === 0 && scaleMax < 100) {
    return (hundredths / 100).toFixed(1).replace('.', ',');
  }
  return (hundredths / 100).toFixed(2).replace('.', ',');
}
