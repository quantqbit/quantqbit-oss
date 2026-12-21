/**
 * A clock for one time zone.
 *
 * Bar times on the chart are always real UTC seconds. The clock answers "what does the wall
 * clock in this zone show at that moment", which is what axis labels, day boundaries and
 * candle starts need. It uses the browser's own time-zone data (Intl), so clock changes
 * (daylight saving) are handled.
 */

const DAY = 86400;
const CACHE_STEP = 900; // offsets are looked up once per 15 minutes of real time
const CACHE_LIMIT = 5000;

const pad2 = (n) => String(n).padStart(2, '0');

function buildClock(timeZone, offsetSeconds) {
  const parts = (t) => {
    const d = new Date((t + offsetSeconds(t)) * 1000);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
    };
  };
  const dayIndex = (t) => Math.floor((t + offsetSeconds(t)) / DAY);
  const startOfDay = (t) => {
    const localMidnight = dayIndex(t) * DAY;
    const guess = localMidnight - offsetSeconds(t);
    // One correction, for days on which the clock changes between midnight and `t`
    return localMidnight - offsetSeconds(guess);
  };
  const dateString = (t) => {
    const p = parts(t);
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  };
  return { timeZone, offsetSeconds, parts, dayIndex, startOfDay, dateString };
}

const UTC_NAMES = new Set(['UTC', 'ETC/UTC', 'GMT', 'ETC/GMT', 'Z']);

/**
 * @param {string} [timeZone='UTC'] IANA name such as 'Asia/Kolkata' or 'America/New_York'
 * @returns {{ timeZone: string, offsetSeconds: (t: number) => number, parts: Function,
 *   dayIndex: (t: number) => number, startOfDay: (t: number) => number, dateString: (t: number) => string }}
 */
export function createClock(timeZone = 'UTC') {
  const zone = timeZone || 'UTC';
  if (UTC_NAMES.has(String(zone).toUpperCase())) return buildClock('UTC', () => 0);

  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch (_) {
    throw new RangeError(`Unknown time zone: ${zone}`);
  }

  const cache = new Map();
  const offsetSeconds = (t) => {
    const key = Math.floor(t / CACHE_STEP);
    let offset = cache.get(key);
    if (offset === undefined) {
      const at = key * CACHE_STEP;
      const p = {};
      for (const part of formatter.formatToParts(new Date(at * 1000))) p[part.type] = part.value;
      const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
      offset = Math.round(wall / 1000 - at);
      if (cache.size >= CACHE_LIMIT) cache.clear();
      cache.set(key, offset);
    }
    return offset;
  };
  return buildClock(zone, offsetSeconds);
}

const toDaySeconds = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0);
};

/**
 * Trading hours of one day. `{ open: '09:15', close: '15:30' }` (wall-clock time in the chart's
 * time zone), or seconds after midnight. Returns null when the value is missing or not valid.
 * @returns {{ openSeconds: number, closeSeconds: number } | null}
 */
export function parseSession(session) {
  if (!session) return null;
  const openSeconds = toDaySeconds(session.open);
  const closeSeconds = toDaySeconds(session.close);
  if (openSeconds == null || closeSeconds == null) return null;
  if (openSeconds < 0 || closeSeconds > DAY || closeSeconds <= openSeconds) return null;
  return { openSeconds, closeSeconds };
}
