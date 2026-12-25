// ============================================================
// money.ts — Centavo-quantized PHP money arithmetic & formatting
//
// All arithmetic goes through integer centavos to eliminate
// IEEE-754 floating-point drift (e.g., 0.1 + 0.2 !== 0.3).
// ============================================================

const PHP_DECIMAL_FORMATTER = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Convert a peso amount to integer centavos.
 * Non-finite inputs (NaN, Infinity, -Infinity) return 0.
 * Normalizes -0 to 0.
 */
export function toCentavos(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  const centavos = Math.round(amount * 100);
  return centavos === 0 ? 0 : centavos;
}

/**
 * Convert integer centavos back to a peso number.
 * Non-finite inputs return 0. Normalizes -0 to 0.
 */
export function fromCentavos(centavos: number): number {
  if (!Number.isFinite(centavos)) return 0;
  const value = centavos / 100;
  return value === 0 ? 0 : value;
}

/**
 * Add two peso amounts via centavo-quantized integer math.
 */
export function addMoney(a: number, b: number): number {
  return fromCentavos(toCentavos(a) + toCentavos(b));
}

/**
 * Subtract peso amount `b` from `a` via centavo-quantized integer math.
 */
export function subtractMoney(a: number, b: number): number {
  return fromCentavos(toCentavos(a) - toCentavos(b));
}

export interface FormatSignedPhpOptions {
  /** When true, positive non-zero values are prefixed with '+'. */
  showPlus?: boolean;
  /** When true, masks the formatted amount as '****'. */
  hideAmounts?: boolean;
}

/**
 * Format a signed PHP amount without ever stripping the '-' sign.
 *
 * - hideAmounts: '****'
 * - zero / -0 / non-finite: '₱0.00'
 * - negative: '-₱1,234.56'
 * - positive: '+₱1,234.56' (when showPlus) or '₱1,234.56'
 */
export function formatSignedPhp(
  amount: number,
  opts?: FormatSignedPhpOptions
): string {
  if (opts?.hideAmounts) return '****';

  const centavos = toCentavos(amount);
  if (centavos === 0) return '₱0.00';

  const formattedMagnitude = PHP_DECIMAL_FORMATTER.format(
    (centavos < 0 ? -centavos : centavos) / 100
  );

  if (centavos < 0) {
    return `-₱${formattedMagnitude}`;
  }
  return opts?.showPlus ? `+₱${formattedMagnitude}` : `₱${formattedMagnitude}`;
}
