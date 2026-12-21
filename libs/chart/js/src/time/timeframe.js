/**
 * Candle sizes ("timeframes").
 *
 * A size is a number of seconds, or a short string: '30s', '1min', '5m', '1hour', '1d', '1week'.
 */

const UNIT_SECONDS = {
  s: 1,
  sec: 1,
  m: 60,
  min: 60,
  h: 3600,
  hour: 3600,
  d: 86400,
  day: 86400,
  w: 604800,
  week: 604800,
};

const DAY = 86400;

/** Candle size in seconds, or null when the value is not a known size. */
export const timeframeToSeconds = (timeframe) => {
  if (typeof timeframe === 'number') return Number.isFinite(timeframe) && timeframe > 0 ? timeframe : null;
  const m = /^(\d+(?:\.\d+)?)\s*(s|sec|m|min|h|hour|d|day|w|week)$/i.exec(String(timeframe ?? '').trim());
  if (!m) return null;
  const seconds = Number(m[1]) * UNIT_SECONDS[m[2].toLowerCase()];
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
};

/** Short label for a size: 30s, 1.5m, 7m, 1h, 1d, 1w. */
export const timeframeLabel = (timeframe) => {
  const s = timeframeToSeconds(timeframe);
  if (s == null) return String(timeframe ?? '');
  if (s >= 604800 && s % 604800 === 0) return `${s / 604800}w`;
  if (s >= DAY && s % DAY === 0) return `${s / DAY}d`;
  if (s >= 3600 && s % 3600 === 0) return `${s / 3600}h`;
  if (s < 60) return `${s}s`;
  return `${+(s / 60).toFixed(2)}m`;
};

/**
 * Start of the candle that holds a time.
 *
 * `localSeconds` is the time on the wall clock of the chart's time zone, counted as seconds
 * (real time plus the zone's offset). Candles count from midnight. When `sessionOpenSeconds`
 * is given (seconds after midnight, e.g. 09:15 = 33300) candles count from the session open
 * of that day instead, which matters for sizes that do not divide an hour, such as 7 minutes.
 * Sizes of a day or more always count from midnight.
 */
export const bucketStart = (localSeconds, timeframeSeconds, sessionOpenSeconds = null) => {
  const size = timeframeSeconds || 60;
  if (sessionOpenSeconds == null || size >= DAY) return Math.floor(localSeconds / size) * size;
  const dayStart = Math.floor(localSeconds / DAY) * DAY;
  const open = dayStart + sessionOpenSeconds;
  return open + Math.floor((localSeconds - open) / size) * size;
};
