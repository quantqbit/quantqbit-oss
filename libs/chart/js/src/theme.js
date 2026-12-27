/**
 * Colours of the chart. Pass `theme="dark"`, `theme="light"`, or an object with any of these
 * keys (missing keys come from `base`, which defaults to 'dark').
 */

export const THEMES = {
  dark: {
    name: 'dark',
    background: '#131722',
    text: '#D1D4DC',
    mutedText: '#8A8F9C',
    grid: 'rgba(42, 46, 57, 0.8)',
    border: '#2A2E39',
    up: '#26A69A',
    down: '#EF5350',
    line: '#4C9AFF',
    areaTop: 'rgba(76, 154, 255, 0.32)',
    areaBottom: 'rgba(76, 154, 255, 0.02)',
    baselineTopLine: '#26A69A',
    baselineTopFill1: 'rgba(38, 166, 154, 0.28)',
    baselineTopFill2: 'rgba(38, 166, 154, 0.02)',
    baselineBottomLine: '#EF5350',
    baselineBottomFill1: 'rgba(239, 83, 80, 0.02)',
    baselineBottomFill2: 'rgba(239, 83, 80, 0.28)',
    priceLine: '#FF9F1C',
    ema: '#F5A623',
    volumeUp: 'rgba(38, 166, 154, 0.5)',
    volumeDown: 'rgba(239, 83, 80, 0.5)',
    panelBackground: 'rgba(30, 34, 45, 0.92)',
    panelBorder: 'rgba(255, 255, 255, 0.16)',
    accent: '#4C9AFF',
    valueAreaHigh: '#EF5350',
    valueAreaLow: '#26C6DA',
    pointOfControl: '#FFD54F',
    profileBuy: '0, 188, 212',
    profileSell: '233, 30, 99',
    profileText: '#FFFFFF',
    verticalLine: 'rgba(255, 193, 7, 0.7)',
    levelAxisText: '#000000',
  },
  light: {
    name: 'light',
    background: '#FFFFFF',
    text: '#191919',
    mutedText: '#6B7280',
    grid: 'rgba(197, 203, 206, 0.5)',
    border: '#D6DCDE',
    up: '#26A69A',
    down: '#EF5350',
    line: '#1F77B4',
    areaTop: 'rgba(31, 119, 180, 0.28)',
    areaBottom: 'rgba(31, 119, 180, 0.02)',
    baselineTopLine: '#26A69A',
    baselineTopFill1: 'rgba(38, 166, 154, 0.24)',
    baselineTopFill2: 'rgba(38, 166, 154, 0.02)',
    baselineBottomLine: '#EF5350',
    baselineBottomFill1: 'rgba(239, 83, 80, 0.02)',
    baselineBottomFill2: 'rgba(239, 83, 80, 0.24)',
    priceLine: '#E8590C',
    ema: '#D9480F',
    volumeUp: 'rgba(38, 166, 154, 0.5)',
    volumeDown: 'rgba(239, 83, 80, 0.5)',
    panelBackground: 'rgba(255, 255, 255, 0.92)',
    panelBorder: 'rgba(0, 0, 0, 0.14)',
    accent: '#1F77B4',
    valueAreaHigh: '#D32F2F',
    valueAreaLow: '#0097A7',
    pointOfControl: '#F9A825',
    profileBuy: '0, 188, 212',
    profileSell: '233, 30, 99',
    profileText: '#000000',
    verticalLine: 'rgba(230, 150, 0, 0.8)',
    levelAxisText: '#000000',
  },
};

/** The full colour set for a theme name or a partial colour object. */
export function resolveTheme(theme) {
  if (theme && typeof theme === 'object') {
    const base = THEMES[theme.base] || THEMES.dark;
    return { ...base, ...theme, name: theme.name || base.name };
  }
  return THEMES[theme] || THEMES.dark;
}
