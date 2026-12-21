/**
 * Number formats for price axes and tooltips.
 *
 *   'plain'    1234567.5  -> "1234567.50"   (the default)
 *   'compact'  1234567.5  -> "1.2M"         (K, M, B, T)
 *   'indian'   1234567.5  -> "12.3L"        (K, L = lakh, Cr = crore)
 *   function   your own (value) => string
 */

const unit = (abs, sign, steps) => {
  for (const [size, suffix] of steps) {
    if (abs >= size) return `${sign}${(abs / size).toFixed(1)}${suffix}`;
  }
  return null;
};

export const formatPlain = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : '';
};

const COMPACT_STEPS = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
const INDIAN_STEPS = [[1e7, 'Cr'], [1e5, 'L'], [1e3, 'K']];

export const formatCompact = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return unit(Math.abs(n), n < 0 ? '-' : '', COMPACT_STEPS) ?? n.toFixed(2);
};

export const formatIndian = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return unit(Math.abs(n), n < 0 ? '-' : '', INDIAN_STEPS) ?? n.toFixed(2);
};

/**
 * The function for a format name. Returns null for 'plain' (and for anything unknown), which
 * means "leave the chart's own number format in place".
 * @returns {((value: number) => string) | null}
 */
export function resolveFormatter(format) {
  if (typeof format === 'function') return format;
  if (format === 'compact') return formatCompact;
  if (format === 'indian') return formatIndian;
  return null;
}

/** Text for a value in a format; values that are not numbers are shown as they are. */
export function formatValue(value, format) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value == null ? '' : String(value);
  const formatter = resolveFormatter(format) || formatPlain;
  return String(formatter(value));
}
