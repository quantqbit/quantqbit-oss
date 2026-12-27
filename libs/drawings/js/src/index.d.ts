import type {
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  ITimeScaleApi,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';

export declare const DRAWINGS_FORMAT: 'quantqbit-drawings/1';
export declare const BUILT_IN_TOOL_TYPES: string[];
export declare const DEFAULT_FIB_LEVELS: number[];
export declare const DEFAULT_FIB_EXT_LEVELS: number[];

export interface DrawingPoint {
  time: number;
  price: number;
}

export interface DrawingStyle {
  color?: string;
  fillColor?: string;
  bandColor?: string;
  lineWidth?: number;
  dashed?: boolean;
  [extra: string]: unknown;
}

export interface Drawing {
  id: string;
  type: string;
  points: DrawingPoint[];
  style: DrawingStyle;
  text?: string;
  locked: boolean;
  visible: boolean;
  visibleTimeframes: string[] | null;
  options: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface DrawingPayload {
  format: 'quantqbit-drawings/1';
  drawings: Drawing[];
}

export interface DrawingChangeEvent {
  type: string;
  origin: string;
  drawings: Drawing[];
  selectedId: string | null;
  item: Drawing | null;
}

export interface DrawingStoreOptions {
  maxHistory?: number;
  timeframe?: string | null;
  id?: string;
}

export declare function sanitizeDrawing(raw: Partial<Drawing> & { type: string; points: DrawingPoint[] }): Drawing | null;

export declare class DrawingStore {
  id: string;
  constructor(initialDrawings?: Array<Partial<Drawing>>, options?: DrawingStoreOptions);
  subscribe(listener: (event: DrawingChangeEvent) => void): () => void;
  list(): Drawing[];
  visibleList(timeframe?: string | null): Drawing[];
  get(id: string): Drawing | null;
  getSelectedId(): string | null;
  select(id: string | null): void;
  setActiveTimeframe(timeframe: string | null): void;
  beginTransaction(): void;
  commitTransaction(): void;
  cancelTransaction(): void;
  add(raw: Partial<Drawing> & { type: string; points: DrawingPoint[] }, options?: { origin?: string; recordHistory?: boolean }): Drawing | null;
  update(id: string, patch: Partial<Drawing>, options?: { origin?: string; force?: boolean; recordHistory?: boolean }): Drawing | null;
  remove(id: string, options?: { origin?: string; force?: boolean; recordHistory?: boolean }): boolean;
  lock(id: string, locked?: boolean, options?: { origin?: string }): Drawing | null;
  setVisible(id: string, visible?: boolean, options?: { origin?: string }): Drawing | null;
  clear(options?: { origin?: string; includeLocked?: boolean }): void;
  canUndo(): boolean;
  canRedo(): boolean;
  undo(): boolean;
  redo(): boolean;
  replaceAll(drawings: Array<Partial<Drawing>>, options?: { origin?: string; recordHistory?: boolean }): void;
  toJSON(): DrawingPayload;
  fromJSON(input: string | DrawingPayload, options?: { recordHistory?: boolean }): Drawing[];
}

export interface DrawingSyncGroup {
  add(store: DrawingStore): () => void;
  remove(store: DrawingStore): void;
  size(): number;
  destroy(): void;
}

export declare function createDrawingSyncGroup(initialStores?: DrawingStore[]): DrawingSyncGroup;

export interface CoordinateProjector {
  bars: Array<{ time: number; open?: number; high?: number; low?: number; close?: number; value?: number; volume?: number }>;
  barTimes: number[];
  stepSec: number;
  pxPerBar: number | null;
  width?: number;
  timeToX(time: number): number | null;
  xToTime(cssX: number): number | null;
  priceToY(price: number): number | null;
  yToPrice(cssY: number): number | null;
  nearestBar(time: number): { time: number; open?: number; high?: number; low?: number; close?: number; value?: number; volume?: number } | null;
}

export declare function extractSortedBars(series: { data(): ReadonlyArray<{ time: unknown }> } | null): Array<{ time: number; [k: string]: unknown }>;
export declare function estimateBarStepSec(barTimes: number[]): number;
export declare function lowerBoundTime(bars: ReadonlyArray<{ time: number }>, time: number): number;
export declare function getPxPerBar(
  timeScale: Partial<Pick<ITimeScaleApi<Time>, 'timeToCoordinate' | 'logicalToCoordinate'>> | null,
  barTimes: number[],
): number | null;
export declare function createCoordinateProjector(
  timeScale: Partial<Pick<ITimeScaleApi<Time>, 'timeToCoordinate' | 'logicalToCoordinate' | 'coordinateToLogical' | 'coordinateToTime'>> | null,
  series: (Partial<Pick<ISeriesApi<SeriesType, Time>, 'priceToCoordinate' | 'coordinateToPrice'>> & { data(): ReadonlyArray<{ time: unknown }> }) | null,
  barsOverride?: Array<{ time: number; [k: string]: unknown }> | null,
): CoordinateProjector;

export type MagnetMode = 'off' | 'weak' | 'strong';
export declare function resolveMagnetMode(mode?: MagnetMode, invert?: boolean): MagnetMode;
export declare function snapPoint(
  raw: { time: number; price: number; x?: number; y?: number },
  projector: CoordinateProjector,
  options?: { mode?: MagnetMode; thresholdPx?: number; invert?: boolean },
): { time: number; price: number; snapped: boolean; field: string | null };
export declare function constrainAngle(anchorPx: { x: number; y: number }, currentPx: { x: number; y: number }): { x: number; y: number };

export type VolumeSource =
  | Array<{ time: number; volume?: number; value?: number }>
  | ((candle: Record<string, unknown>, index: number) => number);

export interface AnchoredVwapPoint {
  time: number;
  vwap: number;
  sigma: number;
  bands: Array<{ mult: number; upper: number; lower: number }>;
}

export declare function computeAnchoredVWAP(
  candles: Array<{ time: number; open?: number; high?: number; low?: number; close?: number; value?: number; volume?: number }>,
  anchorTime: number,
  options?: { bandMultipliers?: number[]; priceSource?: 'hlc3' | 'close' | 'hl2' | 'ohlc4'; volumeSource?: VolumeSource | null },
): { points: AnchoredVwapPoint[]; isTwapFallback: boolean };

export interface RangeVolumeProfile {
  bins: Array<{ buyVolume: number; sellVolume: number; totalVolume: number; inValueArea: boolean; isPOC: boolean }>;
  poc: number;
  vah: number;
  val: number;
  pocBin: number;
  vahBin: number;
  valBin: number;
  maxVolume: number;
  totalVolume: number;
  priceLow: number;
  priceHigh: number;
  binSize: number;
  startTime: number;
  endTime: number;
  barCount: number;
}

export declare function computeRangeVolumeProfile(
  candles: Array<{ time: number; open: number; high: number; low: number; close: number; volume?: number }>,
  fromTime: number,
  toTime: number,
  options?: { bins?: number; valueAreaPercent?: number; volumeSource?: VolumeSource | null },
): RangeVolumeProfile | null;

export interface PositionMetrics {
  direction: 'long' | 'short';
  entry: number;
  target: number;
  stop: number;
  riskPerUnit: number;
  rewardPerUnit: number;
  rrRatio: number;
  targetPct: number;
  stopPct: number;
  riskCapital: number;
  quantity: number;
  projectedProfit: number;
  projectedLoss: number;
}

export declare function computePositionMetrics(
  direction: 'long' | 'short',
  points: DrawingPoint[],
  options?: { accountSize?: number; riskPercent?: number; riskAmount?: number | null; lotSize?: number },
): PositionMetrics | null;

export interface MeasureStats {
  priceDelta: number;
  pctChange: number;
  barCount: number;
  durationSeconds: number;
  cumulativeVolume: number;
}

export declare function computeMeasureStats(
  candles: Array<{ time: number; volume?: number }>,
  p0: DrawingPoint,
  p1: DrawingPoint,
  options?: { volumeSource?: VolumeSource | null },
): MeasureStats | null;

export interface DrawingToolDefinition {
  type: string;
  requiredPoints?: number;
  transient?: boolean;
  getHandles?(drawing: Drawing, proj: CoordinateProjector): Array<{ index: number; x: number; y: number }>;
  hitTest?(drawing: Drawing, ptPx: { x: number; y: number }, proj: CoordinateProjector, radiusPx: number): boolean;
  applyHandleDrag?(drawing: Drawing, handleIndex: number, newAnchor: DrawingPoint, context: { proj: CoordinateProjector }): Drawing;
  move?(drawing: Drawing, deltaTime: number, deltaPrice: number): Drawing;
  draw(
    drawing: Drawing,
    scope: { context: CanvasRenderingContext2D; bitmapSize: { width: number; height: number }; horizontalPixelRatio: number; verticalPixelRatio: number },
    proj: CoordinateProjector,
    state: { selected: boolean; hovered: boolean; showHandles: boolean; volumeSource: VolumeSource | null },
  ): void;
}

export interface ToolRegistry {
  get(type: string): DrawingToolDefinition | null;
  list(): string[];
  register(toolDef: DrawingToolDefinition): void;
}

export declare function registerDrawingTool(toolDef: DrawingToolDefinition): DrawingToolDefinition;
export declare function createToolRegistry(customTools?: DrawingToolDefinition[]): ToolRegistry;

export interface InteractiveDrawingsOptions {
  store?: DrawingStore;
  drawings?: Array<Partial<Drawing>>;
  timeframe?: string | null;
  customTools?: DrawingToolDefinition[];
  activeTool?: string | null;
  magnetMode?: MagnetMode;
  volumeSource?: VolumeSource | null;
  defaultStyle?: DrawingStyle;
  keyboardShortcuts?: boolean;
  container?: HTMLElement | null;
  onSelect?: ((id: string | null) => void) | null;
  onToolComplete?: ((drawing: Drawing | null) => void) | null;
  onChange?: ((event: DrawingChangeEvent) => void) | null;
}

export declare class InteractiveDrawingsPrimitive implements ISeriesPrimitive<Time> {
  store: DrawingStore;
  constructor(options?: InteractiveDrawingsOptions);
  attached(param: SeriesAttachedParameter<Time>): void;
  detached(): void;
  updateAllViews(): void;
  paneViews(): readonly IPrimitivePaneView[];
  setActiveTool(toolType: string | null): void;
  getActiveTool(): string | null;
  setMagnetMode(mode: MagnetMode): void;
  getMagnetMode(): MagnetMode;
  setTimeframe(timeframe: string | null): void;
  setVolumeSource(volumeSource: VolumeSource | null): void;
  registerTool(toolDef: DrawingToolDefinition): void;
  undo(): boolean;
  redo(): boolean;
  toJSON(): DrawingPayload;
  fromJSON(payload: string | DrawingPayload): Drawing[];
  destroy(): void;
}
