import { describe, expect, test } from 'vitest';
import { createCrosshairTimeFormatter, createTickMarkFormatter } from '../src/time/axisLabels.js';
import { createClock, parseSession } from '../src/time/clock.js';
import { bucketStart, timeframeLabel, timeframeToSeconds } from '../src/time/timeframe.js';

const utc = (...args) => Math.floor(Date.UTC(...args) / 1000);

describe('candle sizes', () => {
  test('reads seconds, numbers and the short and long unit names', () => {
    expect(timeframeToSeconds(90)).toBe(90);
    expect(timeframeToSeconds('30s')).toBe(30);
    expect(timeframeToSeconds('1min')).toBe(60);
    expect(timeframeToSeconds('5m')).toBe(300);
    expect(timeframeToSeconds('1hour')).toBe(3600);
    expect(timeframeToSeconds('4h')).toBe(14400);
    expect(timeframeToSeconds('1day')).toBe(86400);
    expect(timeframeToSeconds('1d')).toBe(86400);
    expect(timeframeToSeconds('1week')).toBe(604800);
    expect(timeframeToSeconds('1.5min')).toBe(90);
  });

  test('gives null for anything that is not a size', () => {
    expect(timeframeToSeconds('fast')).toBeNull();
    expect(timeframeToSeconds('')).toBeNull();
    expect(timeframeToSeconds(null)).toBeNull();
    expect(timeframeToSeconds(0)).toBeNull();
    expect(timeframeToSeconds(-5)).toBeNull();
  });

  test('short labels', () => {
    expect(timeframeLabel('30s')).toBe('30s');
    expect(timeframeLabel('90s')).toBe('1.5m');
    expect(timeframeLabel('1hour')).toBe('1h');
    expect(timeframeLabel('1day')).toBe('1d');
    expect(timeframeLabel('1week')).toBe('1w');
    expect(timeframeLabel('nonsense')).toBe('nonsense');
  });

  test('candles count from midnight by default', () => {
    const t = 9 * 3600 + 25 * 60; // 09:25
    expect(bucketStart(t, 300)).toBe(9 * 3600 + 25 * 60);
    expect(bucketStart(t, 420)).toBe(9 * 3600 + 20 * 60); // 7-minute candles from midnight
    expect(bucketStart(t, 3600)).toBe(9 * 3600);
  });

  test('candles can count from the session open instead', () => {
    const open = 9 * 3600 + 15 * 60; // 09:15
    expect(bucketStart(9 * 3600 + 25 * 60, 420, open)).toBe(9 * 3600 + 22 * 60);
    expect(bucketStart(9 * 3600 + 15 * 60, 420, open)).toBe(open);
    // a day or more always counts from midnight
    expect(bucketStart(86400 + 5000, 86400, open)).toBe(86400);
  });
});

describe('clock for a time zone', () => {
  test('UTC shows the time as it is', () => {
    const clock = createClock();
    const t = utc(2026, 0, 5, 3, 45, 7);
    expect(clock.timeZone).toBe('UTC');
    expect(clock.offsetSeconds(t)).toBe(0);
    expect(clock.parts(t)).toEqual({ year: 2026, month: 1, day: 5, hour: 3, minute: 45, second: 7 });
    expect(clock.dateString(t)).toBe('2026-01-05');
    expect(clock.startOfDay(t)).toBe(utc(2026, 0, 5));
  });

  test('India is five and a half hours ahead', () => {
    const clock = createClock('Asia/Kolkata');
    const t = utc(2026, 0, 5, 3, 45);
    expect(clock.offsetSeconds(t)).toBe(19800);
    expect(clock.parts(t)).toMatchObject({ day: 5, hour: 9, minute: 15 });
    expect(clock.startOfDay(t)).toBe(utc(2026, 0, 4, 18, 30));
    // 20:00 UTC is already the next day in India
    expect(clock.dateString(utc(2026, 0, 5, 20, 0))).toBe('2026-01-06');
    expect(clock.dayIndex(utc(2026, 0, 5, 20, 0))).toBe(clock.dayIndex(t) + 1);
  });

  test('New York follows its summer and winter clock', () => {
    const clock = createClock('America/New_York');
    expect(clock.offsetSeconds(utc(2026, 0, 15, 12))).toBe(-5 * 3600);
    expect(clock.offsetSeconds(utc(2026, 6, 15, 12))).toBe(-4 * 3600);
    // 09:30 in New York on a summer day
    expect(clock.parts(utc(2026, 6, 15, 13, 30))).toMatchObject({ hour: 9, minute: 30 });
    // the day the clock goes forward (8 March 2026) still starts at local midnight
    expect(clock.startOfDay(utc(2026, 2, 8, 18))).toBe(utc(2026, 2, 8, 5));
  });

  test('an unknown zone is an error', () => {
    expect(() => createClock('Mars/Olympus')).toThrow(RangeError);
  });

  test('trading hours are read from text or seconds', () => {
    expect(parseSession({ open: '09:15', close: '15:30' })).toEqual({ openSeconds: 33300, closeSeconds: 55800 });
    expect(parseSession({ open: 34200, close: 57600 })).toEqual({ openSeconds: 34200, closeSeconds: 57600 });
    expect(parseSession(null)).toBeNull();
    expect(parseSession({ open: '15:30', close: '09:15' })).toBeNull();
    expect(parseSession({ open: 'soon', close: '15:30' })).toBeNull();
  });
});

describe('time labels', () => {
  const india = createClock('Asia/Kolkata');

  test('small candles show the time, and the date on a new day', () => {
    const format = createTickMarkFormatter({ clock: india, getTimeframeSeconds: () => 300 });
    expect(format(utc(2026, 0, 5, 4, 30), 3)).toBe('10:00');
    expect(format(utc(2026, 0, 5, 3, 45), 2)).toBe('05 Jan 09:15');
    expect(format(utc(2026, 0, 4, 18, 30), 3)).toBe('05 Jan'); // midnight in India
  });

  test('candles that start mid-minute show seconds', () => {
    const format = createTickMarkFormatter({ clock: india, getTimeframeSeconds: () => 30 });
    expect(format(utc(2026, 0, 5, 4, 30, 30), 4)).toBe('10:00:30');
    expect(format(utc(2026, 0, 5, 4, 31, 0), 3)).toBe('10:01');
  });

  test('daily candles show dates only', () => {
    const format = createTickMarkFormatter({ clock: india, getTimeframeSeconds: () => 86400 });
    const t = utc(2026, 2, 5, 3, 45);
    expect(format(t, 0)).toBe('2026');
    expect(format(t, 1)).toBe("Mar '26");
    expect(format(t, 2)).toBe("05 Mar '26");
  });

  test('times that are not numbers are left to the chart', () => {
    const format = createTickMarkFormatter({ clock: india, getTimeframeSeconds: () => 300 });
    expect(format({ year: 2026, month: 1, day: 5 }, 2)).toBeNull();
  });

  test('the crosshair label gives the full date and time', () => {
    const intraday = createCrosshairTimeFormatter({ clock: india, getTimeframeSeconds: () => 60 });
    const daily = createCrosshairTimeFormatter({ clock: india, getTimeframeSeconds: () => 86400 });
    const t = utc(2026, 0, 5, 3, 45);
    expect(intraday(t)).toBe("05 Jan '26 09:15");
    expect(daily(t)).toBe("05 Jan '26");
  });
});
