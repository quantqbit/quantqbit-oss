import type {
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  ITimeScaleApi,
  SeriesAttachedParameter,
  SeriesMarker,
  SeriesType,
  Time,
} from 'lightweight-charts';

/** A point on the chart: Unix seconds and a price. */
export interface ShapePoint {
  time: number;
  price: number;
}

/** An extra line drawn with a shape (flag pole, neckline, ratio diagonal, gap marker). */
export interface ShapeLine {
  points: ShapePoint[];
  /** Defaults to the shape's stroke colour. */
  color?: string;
  /** Defaults to 1.8. */
  lineWidth?: number;
  dashed?: boolean;
  /** Small text at the middle of the line. */
  label?: string;
}

/** A letter placed on one corner of a shape. */
export interface ShapeVertexLabel {
  /** Index into `points`. */
  index: number;
  text: string;
  position: 'above' | 'below';
}

/** One thing the layer draws. */
export interface Shape {
  /** Free text. A `kind` with a function in `renderers` is drawn by that function. */
  kind?: string;
  /** Corner points. At least two. With three or more and a `fillColor`, the outline is filled. */
  points: ShapePoint[];
  /** Pairs of indexes into `points` to join with the main line. Without it, the whole outline is drawn. */
  edges?: Array<[number, number]>;
  /** Lists of indexes into `points`; each list is filled on its own instead of the whole outline. */
  subPolygons?: number[][];
  strokeColor?: string;
  fillColor?: string;
  /** Defaults to 2.2. */
  lineWidth?: number;
  dashed?: boolean;
  extraLines?: ShapeLine[];
  vertexLabels?: ShapeVertexLabel[];
  /** Text of the label pill. */
  label?: string;
  /** Which side of the shape the label pill sits on. Defaults to above. */
  labelPosition?: 'above' | 'below';
  /** The report entry this shape was made from. */
  source?: unknown;
  [extra: string]: unknown;
}

/** A label waiting to be drawn as a pill. Coordinates are bitmap pixels. */
export interface PendingLabel {
  text: string;
  color: string;
  anchorX: number;
  anchorY: number;
  below?: boolean;
}

/** What a custom renderer receives. All coordinates are bitmap pixels. */
export interface DrawTools {
  ctx: CanvasRenderingContext2D;
  /** Horizontal bitmap pixels per CSS pixel. */
  hpr: number;
  /** Vertical bitmap pixels per CSS pixel. */
  vpr: number;
  bitmapSize: { width: number; height: number };
  /** Time to x, or null when it cannot be placed. Works for times between bars. */
  timeToX(time: number): number | null;
  /** Price to y, or null when it cannot be placed. */
  priceToY(price: number): number | null;
  /** Many points at once, or null when any one cannot be placed. */
  toCoords(points: ShapePoint[]): Array<{ x: number; y: number }> | null;
  /** Queue a label pill. Pills are drawn last and kept from overlapping. */
  addLabel(label: PendingLabel): void;
  visibleRange: { from: number | null; to: number | null };
  lastBarTime: number | null;
  /** The chart's time scale and the series the shapes belong to, for anything the helpers do not cover. They work in CSS pixels. */
  timeScale: ITimeScaleApi<Time>;
  series: ISeriesApi<SeriesType, Time>;
  options: Required<DrawOptions>;
}

export type ShapeRenderer = (shape: Shape, tools: DrawTools) => void;

export interface DrawOptions {
  /** Font family for every label. Default `sans-serif`. */
  fontFamily?: string;
  /** Background of the label pills. Default a dark, nearly opaque colour. */
  labelBackground?: string;
  /** Stroke colour for shapes that give none. */
  defaultColor?: string;
  /** Draw the label pills. Default true. */
  showLabels?: boolean;
  /**
   * A shape whose newest point lies more than this many bars past the last
   * candle is not drawn. `null` turns the check off. Default 5.
   */
  futureGraceBars?: number | null;
  /**
   * The same check in seconds. When set, it is used in place of `futureGraceBars`.
   * Default `null` (count in bars).
   */
  futureGraceSeconds?: number | null;
  /** Extra drawing functions by shape `kind`. */
  renderers?: Record<string, ShapeRenderer>;
}

export declare const DEFAULT_DRAW_OPTIONS: Required<DrawOptions>;

/** Draw shapes onto a Lightweight Charts bitmap scope. Used by `PatternShapesPrimitive`. */
export declare function drawShapes(
  scope: {
    context: CanvasRenderingContext2D;
    bitmapSize: { width: number; height: number };
    horizontalPixelRatio: number;
    verticalPixelRatio: number;
  },
  env: { timeScale: ITimeScaleApi<Time>; series: ISeriesApi<SeriesType> },
  shapes: Shape[],
  options?: DrawOptions,
): void;

/** A drawing layer for a Lightweight Charts series. Attach with `series.attachPrimitive(layer)`. */
export declare class PatternShapesPrimitive implements ISeriesPrimitive<Time> {
  constructor(shapes?: Shape[], options?: DrawOptions);
  /** Replace every shape and redraw. */
  setShapes(shapes: Shape[]): void;
  /** The shapes currently drawn. */
  shapes(): Shape[];
  /** Change drawing options (merged into the current ones) and redraw. */
  setOptions(options: DrawOptions): void;
  attached(param: SeriesAttachedParameter<Time>): void;
  detached(): void;
  updateAllViews(): void;
  paneViews(): readonly IPrimitivePaneView[];
}

/** `[x, price]`. x is Unix seconds when the geometry has `unit: "time"`, otherwise a bar number. */
export type GeometryPoint = [number, number];

export interface PatternGeometry {
  kind: 'channel' | 'pivots' | 'harmonic' | 'diamond' | 'cup_handle' | 'curve' | 'island' | 'zone' | 'line' | (string & {});
  unit?: 'time' | 'index';
  [key: string]: unknown;
}

/** One entry of `report.chart_patterns` (see the format schema). */
export interface ChartPattern {
  name: string;
  signal: 'bullish' | 'bearish' | 'neutral' | (string & {});
  start_index?: number;
  end_index?: number;
  start_time?: number | null;
  end_time?: number | null;
  neckline?: number | null;
  resistance?: number | null;
  support?: number | null;
  geometry?: PatternGeometry | null;
  [key: string]: unknown;
}

/** One entry of `report.candle_patterns` (see the format schema). */
export interface CandlePattern {
  name: string;
  type: 'bullish' | 'bearish' | 'neutral' | (string & {});
  index: number;
  timestamp?: number;
  candles_involved?: number;
  [key: string]: unknown;
}

export interface CandleLike {
  time: number;
  high: number;
  low: number;
}

export interface PaletteEntry {
  stroke: string;
  fill: string;
}

export interface DirectionColors {
  bullish: string;
  bearish: string;
  neutral: string;
}

export interface PatternsToShapesOptions {
  /** The scanned candles, oldest first. Needed for bar-number geometry and for patterns without geometry. */
  candles?: CandleLike[] | null;
  /** Colours, used in turn. */
  palette?: PaletteEntry[];
  /** Set false to leave harmonic patterns out. Default true. */
  showHarmonics?: boolean;
  /** Patterns shorter than this many bars are left out (islands are kept). Default 3. */
  minBars?: number;
  /** Label text for a pattern. */
  label?: (pattern: ChartPattern) => string;
}

/** Turn `report.chart_patterns` into shapes for `PatternShapesPrimitive`. */
export declare function patternsToShapes(patterns: ChartPattern[], options?: PatternsToShapesOptions): Shape[];

export interface SmcToShapesOptions {
  candles?: CandleLike[] | null;
  showOrderBlocks?: boolean;
  showFVG?: boolean;
  showSweeps?: boolean;
  showDealingRange?: boolean;
  includeInvalidated?: boolean;
}

/** Turn `report.smc` into drawable zone shapes for `PatternShapesPrimitive`. */
export declare function smcToShapes(smcReport: Record<string, unknown> | null | undefined, options?: SmcToShapesOptions): Shape[];

/** Turn `report.regression_channels` into drawable channel shapes. */
export declare function regressionToShapes(channels: ChartPattern[], options?: PatternsToShapesOptions): Shape[];

export interface DivergencesToShapesOptions {
  candles?: CandleLike[] | null;
  includeInvalidated?: boolean;
}

/** Turn `report.divergences` into drawable connector line shapes. */
export declare function divergencesToShapes(
  divergences: Array<Record<string, unknown>>,
  options?: DivergencesToShapesOptions,
): Shape[];

export interface CandleMarkersOptions {
  /** Only needed when patterns carry no `timestamp`. */
  candles?: Array<{ time: number }> | null;
  /** Which patterns to keep, by number of candles. Default `all`. */
  mode?: 'all' | 'multi' | 'single';
  /** Keep doji, spinning top and tweezers. Default false. */
  showNoisy?: boolean;
  /** 0 = no limit. Above the limit, markers are thinned evenly. Default 30. */
  maxMarkers?: number;
  colors?: DirectionColors;
}

/** Turn `report.candle_patterns` into markers for `createSeriesMarkers(series, markers)`. */
export declare function candlePatternsToMarkers(
  candlePatterns: CandlePattern[],
  options?: CandleMarkersOptions,
): Array<SeriesMarker<Time> & { time: number }>;

export interface CandleBoxesOptions {
  /** The scanned candles. Required. */
  candles: CandleLike[];
  /** Keeps the newest boxes. Default 18. */
  maxBoxes?: number;
  colors?: DirectionColors;
}

/** Dashed boxes around candle patterns that span two or more candles. */
export declare function candlePatternsToBoxes(candlePatterns: CandlePattern[], options: CandleBoxesOptions): Shape[];

export declare const PATTERN_PALETTE: PaletteEntry[];
export declare const DIRECTION_COLORS: DirectionColors;
export declare const CANDLE_SHORT_LABELS: Record<string, string>;
export declare const MULTI_CANDLE_COUNTS: Record<string, number>;
export declare const NOISY_CANDLE_NAMES: string[];

/** `head_shoulders` -> `Head Shoulders`; drops a leading `harmonic_`. */
export declare function formatPatternName(name: string | null | undefined): string;
/** Number of candles a candle pattern spans. */
export declare function candleCount(pattern: Partial<CandlePattern> | null | undefined): number;

/** A function that turns Unix seconds into an x pixel (CSS pixels), or null. */
export type TimeToX = (time: number) => number | null;

/** Build a time-to-x function for a series. Handles times that fall between bars and off screen. */
export declare function createTimeToXResolver(
  timeScale: Pick<ITimeScaleApi<Time>, 'timeToCoordinate'> & Partial<Pick<ITimeScaleApi<Time>, 'logicalToCoordinate'>> | null,
  series: { data(): ReadonlyArray<{ time: unknown }> } | null,
): TimeToX;
/** The series' bar times, ascending. */
export declare function extractSortedBarTimes(series: { data(): ReadonlyArray<{ time: unknown }> } | null): number[];
/** The bar interval in seconds, ignoring gaps. */
export declare function estimateBarStepSec(barTimes: number[]): number;
/** CSS pixels between two neighbouring bars, or null. */
export declare function getPxPerBar(
  timeScale: Partial<Pick<ITimeScaleApi<Time>, 'timeToCoordinate' | 'logicalToCoordinate'>> | null,
  barTimes: number[],
): number | null;
