import type { CSSProperties, ForwardRefExoticComponent, RefAttributes } from 'react';
import type {
  ChartOptions,
  CreatePriceLineOptions,
  DeepPartial,
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  SeriesMarker,
  SeriesType,
  Time,
} from 'lightweight-charts';

// ── Data ──────────────────────────────────────────────────────────────────────────────────

/** One candle. `time` is Unix seconds (UTC). */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

/** One point of a line, area or histogram. `time` is Unix seconds (UTC). */
export interface Point {
  time: number;
  value: number;
  color?: string;
}

/** 'plain' = 1234.50, 'compact' = 1.2K / 3.4M, 'indian' = 1.2K / 3.4L / 5.6Cr, or your own function. */
export type NumberFormat = 'plain' | 'compact' | 'indian' | ((value: number) => string);

/** A candle size: seconds, or a string such as '30s', '1min', '5m', '1hour', '1d', '1week'. */
export type Timeframe = number | string;

/** Trading hours of one day, on the clock of the chart's time zone. */
export interface Session {
  /** 'HH:MM' or seconds after midnight. */
  open: string | number;
  /** 'HH:MM' or seconds after midnight. */
  close: string | number;
}

export interface ParsedSession {
  openSeconds: number;
  closeSeconds: number;
}

// ── Theme ─────────────────────────────────────────────────────────────────────────────────

export interface ChartTheme {
  name: string;
  background: string;
  text: string;
  mutedText: string;
  grid: string;
  border: string;
  up: string;
  down: string;
  line: string;
  areaTop?: string;
  areaBottom?: string;
  baselineTopLine?: string;
  baselineTopFill1?: string;
  baselineTopFill2?: string;
  baselineBottomLine?: string;
  baselineBottomFill1?: string;
  baselineBottomFill2?: string;
  priceLine: string;
  ema: string;
  volumeUp: string;
  volumeDown: string;
  panelBackground: string;
  panelBorder: string;
  accent: string;
  valueAreaHigh: string;
  valueAreaLow: string;
  pointOfControl: string;
  /** The small mark beside the busiest volume-profile bar. Falls back to `pointOfControl`. */
  profilePointOfControl?: string;
  /** "r, g, b" */
  profileBuy: string;
  /** "r, g, b" */
  profileSell: string;
  profileText: string;
  verticalLine: string;
  levelAxisText: string;
}

export type ThemeInput = 'dark' | 'light' | (Partial<ChartTheme> & { base?: 'dark' | 'light' });

export declare const THEMES: { dark: ChartTheme; light: ChartTheme };
export declare function resolveTheme(theme?: ThemeInput): ChartTheme;

// ── Series, levels, markers ───────────────────────────────────────────────────────────────

export type ChartSeriesType = 'line' | 'area' | 'baseline' | 'bars' | 'histogram' | 'candlestick';

/** One entry of the `series` prop. */
export interface SeriesConfig {
  /** Defaults to 'line'. */
  type?: ChartSeriesType;
  data: Array<Candle | Point>;
  /** Passed to lightweight-charts as the series options (colour, line width, ...). */
  options?: Record<string, unknown>;
  /** 'right' (default), 'left', or the id of your own price scale. */
  priceScale?: string;
  /** Pane number. 0 (default) is the price pane; 1, 2, ... are panes below it. */
  pane?: number;
  /** True for the series that levels, markers, the price line and extra layers belong to. */
  main?: boolean;
  /** Candle series only: draw Heikin-Ashi candles. */
  heikinAshi?: boolean;
  /** Markers drawn on this series. */
  markers?: Array<SeriesMarker<Time>>;
  /** Name in the tooltip. Defaults to the series id. */
  label?: string;
  /** Text beside the series' value on the price axis. */
  title?: string;
  /** Number format of this series' axis values and tooltip row. */
  format?: NumberFormat;
}

/** A horizontal price level. */
export interface Level {
  price: number;
  color?: string;
  label?: string;
  lineWidth?: number;
  /** 0 solid, 1 dotted, 2 dashed, 3 long dashes, 4 sparse dots. */
  lineStyle?: 0 | 1 | 2 | 3 | 4;
  /** Show a box with the price on the price axis. Defaults to true. */
  axisLabel?: boolean;
  /** Start, in Unix seconds. Give together with `to`. */
  from?: number;
  /** End, in Unix seconds. Give together with `from`. */
  to?: number;
  /** Any time inside the day the level belongs to. Used when `from` / `to` are not given. */
  date?: number;
  /** Seconds the line runs on past its end. */
  extend?: number;
}

export interface LevelSegment {
  from: number;
  to: number;
  price: number;
  color: string;
  lineWidth: number;
  lineStyle: number;
  label: string;
  axisLabel: boolean;
  axisText: string;
}

/** A marker for the `markers` prop. `seriesId` sends it to one series of the `series` prop. */
export type ChartMarker = SeriesMarker<number> & { seriesId?: string };

export interface VerticalLine {
  time: number;
  color?: string;
  label?: string;
}

/** A live price. `time` may be Unix seconds, milliseconds, a Date or a date string. */
export interface Tick {
  time: number | string | Date;
  price: number;
}

// ── The component ─────────────────────────────────────────────────────────────────────────

/** One row of the built-in tooltip. */
export interface TooltipRow {
  text: string;
  color?: string;
  note?: string | number | Node | null;
}

/** What `renderTooltip` receives for the bar under the pointer. */
export interface TooltipInfo {
  /** Time of the bar under the pointer. */
  time: Time | undefined;
  /** Pointer position inside the chart, in CSS pixels. */
  point: { x: number; y: number };
  title: string;
  chartType: string;
  /** True when the main series draws Heikin-Ashi candles. */
  heikinAshi: boolean;
  /** The main series (from `data`): what is drawn there, and the real candle. Null when there is no point here. */
  main: { drawn: Record<string, unknown>; bar: Candle | Point | null } | null;
  /** Every entry of `series` that has a point here, in the order they were declared. */
  series: Array<{
    id: string;
    label: string;
    type: string;
    /** What is drawn (Heikin-Ashi values for a Heikin-Ashi candle series). */
    drawn: Record<string, unknown>;
    /** The real candle, for candle series. */
    bar: Candle | null;
    /** The number the built-in row shows: the real close, or the point's value. */
    value: number | undefined;
  }>;
  /** What `tooltipAnnotation` returned for this time, if it is set. */
  note: string | number | Node | null | undefined;
  /** The rows the chart would show by itself. */
  rows: TooltipRow[];
  theme: ChartTheme;
}

/** What `renderLegend` receives. */
export interface LegendInfo {
  /** The real candle under the pointer. */
  bar: Candle;
  heikinAshi: boolean;
  theme: ChartTheme;
  /** The chart's price format. */
  format: (value: number) => string;
}

export interface ChartProps {
  /** Candles (or points, for a line chart) of the main series. Leave out to use only `series`. */
  data?: Array<Candle | Point> | null;
  /** Extra series, by id. */
  series?: Record<string, SeriesConfig> | null;
  /** How `data` is drawn. Defaults to 'candlestick'. */
  chartType?: 'candlestick' | 'hollow_candlestick' | 'heikin_ashi' | 'bars' | 'line' | 'area' | 'baseline' | 'renko';
  /** Reference price for 'baseline' chartType. Defaults to the first bar's close. */
  baselineValue?: number | null;
  /** Options when `chartType` is 'renko'. */
  renkoOptions?: RenkoOptions | null;
  /** Set 'percent' to normalize `data` and right-scale price-pane `series` onto a synchronized % scale. */
  comparisonMode?: 'none' | 'percent';
  /** Anchor timestamp or policy for `comparisonMode="percent"`. */
  comparisonAnchor?: 'first_visible' | 'first_bar' | number;
  /** Shown as the first line of the tooltip. */
  title?: string;
  /** Candle size. Defaults to '1min'. */
  timeframe?: Timeframe;
  /** IANA time zone for labels and day boundaries. Defaults to 'UTC'. */
  timeZone?: string;
  /** Trading hours. Used for day-bound levels and, with `alignToSession`, for candle starts. */
  session?: Session | null;
  /** Count live candles from the session open instead of from midnight. */
  alignToSession?: boolean;
  /** Defaults to 'dark'. */
  theme?: ThemeInput;
  /** Number format of prices. Defaults to 'plain'. */
  priceFormat?: NumberFormat;
  /** Extra lightweight-charts options, laid over the chart's own one level deep. */
  chartOptions?: DeepPartial<ChartOptions>;
  levels?: Level[];
  /** Price of the "current price" line. */
  currentPrice?: number | string | null;
  showPriceLine?: boolean;
  priceLineOptions?: Partial<CreatePriceLineOptions> | null;
  showFibonacci?: boolean;
  showVolumeProfile?: boolean;
  showVolume?: boolean;
  showEMA?: boolean;
  emaPeriod?: number;
  /** Your own moving-average points; used instead of the built-in calculation. */
  emaData?: Point[] | null;
  /** Candles the Fibonacci / volume profile / volume / EMA layers are worked out from, used in full. */
  overlayBars?: Candle[] | null;
  /** Number of newest candles Fibonacci looks at. Defaults to 66. */
  fibonacciLookback?: number;
  /** Your own Fibonacci levels (ratio, colour, label) in place of the built-in seven. */
  fibonacciLevels?: FibLevel[] | null;
  /** Number of newest candles the volume profile looks at in 'lookback' mode. Defaults to 55. */
  volumeProfileLookback?: number;
  /** Volume profile calculation mode. Defaults to 'lookback' for backwards compatibility. */
  volumeProfileMode?: 'lookback' | 'visible' | 'fixed' | 'session' | 'rolling';
  /** Time range (Unix seconds) used when `volumeProfileMode` is 'fixed'. */
  volumeProfileRange?: { from: number; to: number } | null;
  /** Number of price bins for volume profile. Defaults to 24. */
  volumeProfileBins?: number;
  /** External volume source (e.g. futures/options volume bars or lookup function) for symbols without traded volume. */
  volumeProfileSource?: VolumeSource | null;
  /** Additional volume profile rendering & calculation options. */
  volumeProfileOptions?: VolumeProfileOptions & {
    showDeveloping?: boolean;
    showNakedPOC?: boolean;
    showHVN?: boolean;
    showLVN?: boolean;
    throttleMs?: number;
    windowBars?: number;
  } | null;
  /** Your own number format for the volume written on the volume-profile bars. */
  volumeProfileFormat?: ((volume: number) => string) | null;
  verticalLines?: VerticalLine[] | null;
  markers?: ChartMarker[] | null;
  /** How far a marker may be moved to sit on a candle. Defaults to one candle. */
  markerSnapSeconds?: number | null;
  /** 'floor' (default): the candle that holds the marker's time. 'nearest': the nearest candle. */
  markerSnapMode?: 'floor' | 'nearest';
  /** Extra drawing layers, attached to the main series. */
  primitives?: Array<ISeriesPrimitive<Time>> | null;
  /** Relative pane heights, e.g. [6, 1.5]. */
  paneStretch?: number[] | null;
  showTooltip?: boolean;
  showLegend?: boolean;
  /** Extra text (or an element) shown in brackets after the price in the tooltip. */
  tooltipAnnotation?: ((time: Time | undefined) => string | number | Node | null | undefined) | null;
  /**
   * Build the tooltip content yourself. Return an element or a string (shown as text) to
   * replace the built-in rows, `false` to hide the tooltip, or nothing to keep the built-in rows.
   * The chart still shows, hides and places the box.
   */
  renderTooltip?: ((info: TooltipInfo) => Node | string | false | null | undefined) | null;
  /**
   * Build the open/high/low/close legend yourself. Same return rules as `renderTooltip`.
   */
  renderLegend?: ((info: LegendInfo) => Node | string | false | null | undefined) | null;
  /** CSS properties laid over the tooltip box (for example `{ background, color, border }`). */
  tooltipStyle?: Partial<CSSStyleDeclaration> | null;
  /** CSS properties laid over the legend box. */
  legendStyle?: CSSProperties | null;
  /** true for Q / V / F, or your own keys. Off by default. Works only while the chart has focus. */
  keyboardShortcuts?: boolean | { fullscreen?: string; volumeProfile?: string; fibonacci?: string };
  /** Compare the big data props by identity instead of by a few sampled bars. */
  strictDataCompare?: boolean;
  /** How close (in bars) to an edge the view must come before more data is asked for. Defaults to 50. */
  loadMoreThreshold?: number;
  /** Called with the chart's candles each time a live price starts a new candle. */
  onDataUpdate?: ((bars: Array<Candle | Point>) => void) | null;
  onChartClick?: ((event: { price: number; time: Time | undefined; point: { x: number; y: number } }) => void) | null;
  onFullscreenChange?: ((isFullscreen: boolean) => void) | null;
  onNeedOlderData?: (() => void) | null;
  onNeedNewerData?: (() => void) | null;
  /** Called with the sorted YYYY-MM-DD days (in `timeZone`) that are on screen. */
  onVisibleDatesChange?: ((dates: string[]) => void) | null;
  /** Called when something goes wrong inside the chart. The chart itself never writes to the console. */
  onError?: ((error: unknown, where: string) => void) | null;
  className?: string;
  containerStyle?: CSSProperties;
}

/** The methods on the chart's ref. */
export interface ChartHandle {
  /** Feeds one live price. Builds candles on the main series, or on the series named. */
  pushTick(tick: Tick, seriesId?: string): void;
  /** Passes one point straight to a series of the `series` prop. */
  updatePoint(seriesId: string, point: Candle | Point): void;
  getChart(): IChartApi | null;
  getSeries(): Record<string, ISeriesApi<SeriesType>>;
  getSeries(seriesId: string): ISeriesApi<SeriesType> | null;
  getMainSeries(): ISeriesApi<SeriesType> | null;
  getContainer(): HTMLDivElement | null;
  /** The chart's own candles, live ones included. Do not change the array. */
  getBars(): Array<Candle | Point>;
  getBarsInfo(): { length: number; last: number };
  toggleFibonacci(): void;
  toggleVolumeProfile(): void;
  toggleFullscreen(): Promise<void>;
  resize(): void;
  fitContent(): void;
  scrollToRealTime(): void;
}

export declare const Chart: ForwardRefExoticComponent<ChartProps & RefAttributes<ChartHandle>>;
export default Chart;
export declare function arePropsEqual(prev: ChartProps, next: ChartProps): boolean;

// ── Numbers ───────────────────────────────────────────────────────────────────────────────

export declare function formatPlain(value: number): string;
export declare function formatCompact(value: number): string;
export declare function formatIndian(value: number): string;
export declare function formatValue(value: unknown, format?: NumberFormat): string;
export declare function resolveFormatter(format?: NumberFormat | null): ((value: number) => string) | null;

// ── Time ──────────────────────────────────────────────────────────────────────────────────

export interface ClockParts {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export interface Clock {
  timeZone: string;
  /** Seconds the zone's wall clock is ahead of UTC at that moment. */
  offsetSeconds(time: number): number;
  parts(time: number): ClockParts;
  /** A whole number that is the same for every moment of one calendar day in the zone. */
  dayIndex(time: number): number;
  /** Unix seconds of midnight, in the zone, of the day that holds `time`. */
  startOfDay(time: number): number;
  /** YYYY-MM-DD in the zone. */
  dateString(time: number): string;
}

export declare function createClock(timeZone?: string): Clock;
export declare function parseSession(session?: Session | null): ParsedSession | null;
export declare function timeframeToSeconds(timeframe: Timeframe | null | undefined): number | null;
export declare function timeframeLabel(timeframe: Timeframe | null | undefined): string;
export declare function bucketStart(localSeconds: number, timeframeSeconds: number, sessionOpenSeconds?: number | null): number;

export interface LabelContext {
  clock: Clock;
  getTimeframeSeconds: () => number;
}
export declare function createTickMarkFormatter(context: LabelContext): (time: Time, tickMarkType: number) => string | null;
export declare function createCrosshairTimeFormatter(context: LabelContext): (time: Time) => string;

// ── Indicators ────────────────────────────────────────────────────────────────────────────

export declare function toHeikinAshi(bars: Candle[]): Candle[];
export declare function nextHeikinAshi(previous: Candle | null, bar: Candle): Candle | null;

export interface RenkoOptions {
  boxSize?: number | 'atr' | 'atr_full' | { mode: 'atr'; period?: number; seedBars?: number } | { mode: 'atr_full'; period?: number };
  atrPeriod?: number;
  atrSeedBars?: number;
  source?: 'close' | 'high_low';
  reversalBricks?: number;
  wicks?: boolean;
  maxBricks?: number;
}
export interface RenkoBrick extends Candle {
  volume: number;
  direction: 1 | -1;
  brickIndex: number;
  sourceStartIndex: number;
  sourceEndIndex: number;
  sourceStartTime: number;
  sourceEndTime: number;
  subBrickIndex: number;
  isSyntheticTime: boolean;
}
export interface RenkoResult {
  bricks: RenkoBrick[];
  boxSize: number | null;
  mode: 'fixed' | 'atr' | 'atr_full';
  causal: boolean;
  isRetrospective: boolean;
  isReady: boolean;
  warmupBars: number;
  seedBarIndex: number | null;
  seedTime: number | null;
  brickToSource: Array<{
    brickIndex: number;
    sourceStartIndex: number;
    sourceEndIndex: number;
    sourceStartTime: number;
    sourceEndTime: number;
  }>;
  sourceToBricks: number[][];
}
export declare class RenkoBuilder {
  boxSize: number | null;
  mode: 'fixed' | 'atr';
  causal: boolean;
  isRetrospective: boolean;
  isReady: boolean;
  warmupBars: number;
  seedBarIndex: number | null;
  seedTime: number | null;
  bricks: RenkoBrick[];
  brickToSource: RenkoResult['brickToSource'];
  sourceToBricks: number[][];
  constructor(options?: RenkoOptions);
  push(candle: Candle): RenkoBrick[];
  result(): RenkoResult;
}
export declare function toRenko(candles: Candle[], options?: RenkoOptions): RenkoResult;
export declare function mapSourceTimeToRenkoTime(sourceTime: number, renkoResult: RenkoResult): number | null;

export declare function computeEMA(bars: Array<{ time: number; close: number }>, period: number): Point[];

export interface FibLevel {
  level: number;
  color: string;
  label: string;
}
export declare const FIB_LEVELS: FibLevel[];
export interface FibonacciResult {
  isUptrend: boolean;
  startTime: number;
  endTime: number;
  high: number;
  low: number;
  levels: Array<FibLevel & { price: number }>;
}
export declare function computeFibonacci(
  bars: Array<{ time: number; high: number; low: number }>,
  levels?: FibLevel[],
): FibonacciResult | null;

export type VolumeSource =
  | Array<{ time: number; volume?: number; value?: number }>
  | ((candle: Candle, index: number) => number);

export interface VolumeProfileOptions {
  bins?: number;
  valueAreaPercent?: number;
  distribution?: 'fractional' | 'uniform';
  valueAreaStep?: 'dual' | 'single';
  hvnThreshold?: number;
  lvnThreshold?: number;
  volumeSource?: VolumeSource | null;
  sourceLabel?: string | null;
}

export interface VolumeNode {
  bin: number;
  price: number;
  priceLow: number;
  priceHigh: number;
  totalVolume: number;
  ratioToMean: number;
}

export interface VolumeProfileBin {
  buyVolume: number;
  sellVolume: number;
  totalVolume: number;
  inValueArea: boolean;
  isPOC: boolean;
  isHVN?: boolean;
  isLVN?: boolean;
}
export interface VolumeProfile {
  bins: VolumeProfileBin[];
  /** Value area high. */
  vah: number;
  /** Value area low. */
  val: number;
  /** Point of control: the price with the most volume. */
  poc: number;
  maxVolume: number;
  totalVolume: number;
  priceLow: number;
  priceHigh: number;
  binSize: number;
  pocBin: number;
  vahBin: number;
  valBin: number;
  hvns: VolumeNode[];
  lvns: VolumeNode[];
  distribution: 'fractional' | 'uniform';
  valueAreaStep: 'dual' | 'single';
  sourceLabel: string | null;
  matchedBars: number;
  unmatchedBars: number;
}
export interface FixedRangeVolumeProfile extends VolumeProfile {
  startTime: number;
  endTime: number;
  barCount: number;
}
export interface DevelopingVolumePoint {
  time: number;
  index: number;
  poc: number;
  vah: number;
  val: number;
  totalVolume: number;
}
export interface SessionVolumeProfileEntry {
  date: string;
  startTime: number;
  endTime: number;
  barCount: number;
  profile: VolumeProfile;
  nakedPOC: boolean;
  mitigatedTime: number | null;
}
export interface NakedPOC {
  date: string;
  price: number;
  startTime: number;
  endTime: number;
}
export interface SessionVolumeProfilesResult {
  sessions: SessionVolumeProfileEntry[];
  nakedPOCs: NakedPOC[];
}
export declare function computeVolumeProfile(
  candles: Candle[],
  binsOrOptions?: number | VolumeProfileOptions,
  valueAreaPercent?: number,
): VolumeProfile | null;
export declare class VolumeProfileAccumulator {
  constructor(options?: VolumeProfileOptions);
  push(candle: Candle): VolumeProfile | null;
  profile(): VolumeProfile | null;
}
export declare function computeFixedRangeVolumeProfile(
  candles: Candle[],
  options: VolumeProfileOptions & { fromTime?: number; toTime?: number; from?: number; to?: number },
): FixedRangeVolumeProfile | null;
export declare function computeDevelopingVolumeProfile(
  candles: Candle[],
  options?: VolumeProfileOptions,
): DevelopingVolumePoint[];
export declare function computeRollingVolumeProfile(
  candles: Candle[],
  options?: VolumeProfileOptions & { windowBars?: number; minBars?: number },
): DevelopingVolumePoint[];
export declare function computeSessionVolumeProfiles(
  candles: Candle[],
  options?: VolumeProfileOptions & { timeZone?: string; session?: Session | null },
): SessionVolumeProfilesResult;

// ── Series helpers ────────────────────────────────────────────────────────────────────────

export declare function ensureStrictAscending<T extends { time: number }>(data: T[]): T[];
export declare function alignMarkersToSeriesData<M extends { time: number }>(
  markers: M[],
  seriesData: Array<{ time: unknown; value?: number; close?: number }>,
  maxSnapSeconds?: number,
  preferFloor?: boolean,
): M[];
export declare function sameCandleArray(a: unknown, b: unknown): boolean;
export declare function sameTimeArray(a: unknown, b: unknown): boolean;
export declare function sameSeriesConfig(a: unknown, b: unknown): boolean;

export interface NormalizedPercentResult {
  data: Point[];
  basePrice: number | null;
  baseTime: number | null;
}
export interface ComparisonAlignOptions {
  anchorTime?: number | null;
  visibleFrom?: number | null;
  anchorPolicy?: 'primary' | 'common';
  primaryId?: string | null;
  missingMode?: 'whitespace' | 'carry_forward' | 'omit';
}
export interface AlignedComparisonResult {
  anchorTime: number | null;
  timeline: number[];
  series: Record<string, Array<{ time: number; value?: number }>>;
  basePrices: Record<string, { basePrice: number | null; baseTime: number | null }>;
}
export declare function normalizeSeriesToPercent(
  points: Array<{ time: number; close?: number; value?: number }>,
  anchorTime?: number | null,
  options?: { fallbackToFirst?: boolean },
): NormalizedPercentResult;
export declare function alignComparisonSeries(
  seriesMap: Record<string, Array<{ time: number; close?: number; value?: number }>>,
  options?: ComparisonAlignOptions,
): AlignedComparisonResult;
export declare function formatPercent(value: number): string;

// ── Drawing layers ────────────────────────────────────────────────────────────────────────

export declare class LevelSegmentsPrimitive implements ISeriesPrimitive<Time> {
  constructor(getBarTimes: () => number[], options?: { axisTextColor?: string; fontFamily?: string });
  attached(param: SeriesAttachedParameter<Time>): void;
  detached(): void;
  updateAllViews(): void;
  paneViews(): ReturnType<NonNullable<ISeriesPrimitive<Time>['paneViews']>>;
  priceAxisViews(): ReturnType<NonNullable<ISeriesPrimitive<Time>['priceAxisViews']>>;
  setSegments(segments: LevelSegment[]): void;
  setOptions(options: { axisTextColor?: string; fontFamily?: string }): void;
  redraw(): void;
}
export declare function levelsToSegments(
  levels: Level[],
  context?: {
    clock?: Clock | null;
    session?: ParsedSession | null;
    formatPrice?: (price: number) => string;
    defaultColor?: string;
  },
): LevelSegment[];

export declare class VerticalLinesPrimitive implements ISeriesPrimitive<Time> {
  constructor(lines?: VerticalLine[], options?: { color?: string; fontFamily?: string });
  attached(param: SeriesAttachedParameter<Time>): void;
  detached(): void;
  updateAllViews(): void;
  paneViews(): ReturnType<NonNullable<ISeriesPrimitive<Time>['paneViews']>>;
  setLines(lines: VerticalLine[]): void;
  setOptions(options: { color?: string; fontFamily?: string }): void;
}

export interface VolumeProfileDrawOptions {
  /** "r, g, b" */
  buyColor?: string;
  /** "r, g, b" */
  sellColor?: string;
  pocColor?: string;
  hvnColor?: string;
  lvnColor?: string;
  developingPocColor?: string;
  developingVaColor?: string;
  nakedPocColor?: string;
  textColor?: string;
  fontFamily?: string;
  /** Widest bar as a share of the pane width. Defaults to 0.22. */
  maxWidthRatio?: number;
  barHeight?: number;
  showText?: boolean;
  showHVN?: boolean;
  showLVN?: boolean;
  showDeveloping?: boolean;
  showNakedPOC?: boolean;
  formatVolume?: (volume: number) => string;
}
export declare class VolumeProfilePrimitive implements ISeriesPrimitive<Time> {
  constructor(options?: VolumeProfileDrawOptions);
  attached(param: SeriesAttachedParameter<Time>): void;
  detached(): void;
  updateAllViews(): void;
  paneViews(): ReturnType<NonNullable<ISeriesPrimitive<Time>['paneViews']>>;
  setData(profile: VolumeProfile | null, anchorRange?: { startTime: number; endTime: number } | null): void;
  setSessions(sessions: SessionVolumeProfileEntry[] | null): void;
  setDeveloping(points: DevelopingVolumePoint[] | null): void;
  setNakedPOCs(nakedPOCs: NakedPOC[] | null): void;
  setOptions(options: VolumeProfileDrawOptions): void;
}

// ── React helpers ─────────────────────────────────────────────────────────────────────────

export declare function useStableDeepValue<T>(value: T): T;
export declare function deepEqual(a: unknown, b: unknown): boolean;
