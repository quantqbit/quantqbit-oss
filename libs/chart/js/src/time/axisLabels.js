/**
 * Text for the time axis and for the time shown beside the crosshair.
 *
 * Both read the wall clock of the chart's time zone through a clock from createClock().
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86400;

const pad2 = (n) => String(n).padStart(2, '0');
const shortYear = (year) => String(year).slice(-2);

const clockText = (p, withSeconds) => {
  const base = `${pad2(p.hour)}:${pad2(p.minute)}`;
  return withSeconds && p.second ? `${base}:${pad2(p.second)}` : base;
};

/**
 * Formatter for lightweight-charts `timeScale.tickMarkFormatter`.
 *
 * - Candles of a day or more: year, then "Mar '26", then "05 Mar '26".
 * - Smaller candles: the time, and the date on the first label of a new day.
 *
 * Returns null for times that are not numbers, so the chart falls back to its own text.
 *
 * @param {{ clock: object, getTimeframeSeconds: () => number }} options
 */
export function createTickMarkFormatter({ clock, getTimeframeSeconds }) {
  return (time, tickMarkType) => {
    if (typeof time !== 'number') return null;
    const p = clock.parts(time);
    const seconds = getTimeframeSeconds() || 60;
    const month = MONTHS[p.month - 1];

    if (seconds >= DAY) {
      if (tickMarkType === 0) return String(p.year);
      if (tickMarkType === 1) return `${month} '${shortYear(p.year)}`;
      return `${pad2(p.day)} ${month} '${shortYear(p.year)}`;
    }

    const text = clockText(p, seconds % 60 !== 0);
    const isMidnight = p.hour === 0 && p.minute === 0 && p.second === 0;
    // Types 0-2 mark a new year, month or day.
    if (tickMarkType <= 2 || isMidnight) {
      const date = `${pad2(p.day)} ${month}`;
      return isMidnight ? date : `${date} ${text}`;
    }
    return text;
  };
}

/**
 * Formatter for lightweight-charts `localization.timeFormatter` (the label under the crosshair).
 * @param {{ clock: object, getTimeframeSeconds: () => number }} options
 */
export function createCrosshairTimeFormatter({ clock, getTimeframeSeconds }) {
  return (time) => {
    if (typeof time !== 'number') return String(time ?? '');
    const p = clock.parts(time);
    const seconds = getTimeframeSeconds() || 60;
    const date = `${pad2(p.day)} ${MONTHS[p.month - 1]} '${shortYear(p.year)}`;
    if (seconds >= DAY) return date;
    return `${date} ${clockText(p, seconds % 60 !== 0)}`;
  };
}
