/** Ten stroke/fill pairs. Pattern number N uses entry N modulo 10. */
export const PATTERN_PALETTE = [
  { stroke: '#00E5FF', fill: 'rgba(0, 229, 255, 0.10)' },
  { stroke: '#FF9100', fill: 'rgba(255, 145, 0, 0.10)' },
  { stroke: '#E040FB', fill: 'rgba(224, 64, 251, 0.10)' },
  { stroke: '#00E676', fill: 'rgba(0, 230, 118, 0.10)' },
  { stroke: '#FFD740', fill: 'rgba(255, 215, 64, 0.10)' },
  { stroke: '#FF5252', fill: 'rgba(255, 82, 82, 0.10)' },
  { stroke: '#40C4FF', fill: 'rgba(64, 196, 255, 0.10)' },
  { stroke: '#B2FF59', fill: 'rgba(178, 255, 89, 0.10)' },
  { stroke: '#FF80AB', fill: 'rgba(255, 128, 171, 0.10)' },
  { stroke: '#B388FF', fill: 'rgba(179, 136, 255, 0.10)' },
];

/** Colours for candle-pattern markers and boxes. */
export const DIRECTION_COLORS = {
  bullish: '#00E676',
  bearish: '#FF5252',
  neutral: '#FFD740',
};

/** Short marker text for long candle-pattern names. */
export const CANDLE_SHORT_LABELS = {
  three_outside_up: '3 Out Up',
  three_outside_down: '3 Out Dn',
  three_inside_up: '3 In Up',
  three_inside_down: '3 In Dn',
  rising_three_methods: 'Rising 3M',
  falling_three_methods: 'Falling 3M',
  tristar_bullish: 'Tri-Star',
  tristar_bearish: 'Tri-Star',
  abandoned_baby_bullish: 'Aband Baby',
  abandoned_baby_bearish: 'Aband Baby',
  kicker_bullish: 'Kicker',
  kicker_bearish: 'Kicker',
  mat_hold_bullish: 'Mat Hold',
  mat_hold_bearish: 'Mat Hold',
  belt_hold_bullish: 'Belt Hold',
  belt_hold_bearish: 'Belt Hold',
};

/** How many candles each multi-candle pattern spans, for reports that do not say. */
export const MULTI_CANDLE_COUNTS = {
  bullish_engulfing: 2,
  bearish_engulfing: 2,
  tweezer_top: 2,
  tweezer_bottom: 2,
  bullish_harami: 2,
  bearish_harami: 2,
  piercing_line: 2,
  dark_cloud_cover: 2,
  kicker_bullish: 2,
  kicker_bearish: 2,
  morning_star: 3,
  evening_star: 3,
  three_white_soldiers: 3,
  three_black_crows: 3,
  three_inside_up: 3,
  three_inside_down: 3,
  three_outside_up: 3,
  three_outside_down: 3,
  tristar_bullish: 3,
  tristar_bearish: 3,
  abandoned_baby_bullish: 3,
  abandoned_baby_bearish: 3,
  rising_three_methods: 5,
  falling_three_methods: 5,
  mat_hold_bullish: 5,
  mat_hold_bearish: 5,
};

/** Candle patterns that fire so often they are hidden unless asked for. */
export const NOISY_CANDLE_NAMES = ['doji', 'spinning_top', 'tweezer_top', 'tweezer_bottom'];

/** `head_shoulders` -> `Head Shoulders`; drops a leading `harmonic_`. */
export function formatPatternName(name) {
  return String(name || '')
    .replace(/^harmonic_/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Number of candles a candle pattern spans. */
export function candleCount(pattern) {
  const raw = Number(pattern?.candles_involved);
  if (Number.isFinite(raw) && raw >= 1) return Math.round(raw);
  const key = String(pattern?.name || '').toLowerCase();
  return MULTI_CANDLE_COUNTS[key] || 1;
}
