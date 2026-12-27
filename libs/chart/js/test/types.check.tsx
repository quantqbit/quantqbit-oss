// Compiled by `npm run typecheck`. Never run. It proves the type file accepts normal use.
import { useRef } from 'react';
import type { ISeriesPrimitive, Time } from 'lightweight-charts';
import {
  Chart,
  LevelSegmentsPrimitive,
  VolumeProfilePrimitive,
  computeEMA,
  computeDevelopingVolumeProfile,
  computeFixedRangeVolumeProfile,
  computeRollingVolumeProfile,
  computeSessionVolumeProfiles,
  computeVolumeProfile,
  VolumeProfileAccumulator,
  createClock,
  levelsToSegments,
  parseSession,
  timeframeToSeconds,
  type Candle,
  type ChartHandle,
  type Level,
  type SeriesConfig,
} from '../src/index.js';

const candles: Candle[] = [{ time: 60, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }];
const levels: Level[] = [{ price: 1.2, label: 'S1', date: 60, extend: 3600 }];
const series: Record<string, SeriesConfig> = {
  volume: { type: 'histogram', pane: 1, data: [{ time: 60, value: 10 }], format: 'compact' },
  other: { type: 'line', priceScale: 'left', data: [{ time: 60, value: 3 }], format: (v) => `${v}%` },
};
const layer = {} as ISeriesPrimitive<Time>;

export function Example() {
  const chart = useRef<ChartHandle>(null);
  const feed = () => {
    chart.current?.pushTick({ time: Date.now(), price: 1.6 });
    chart.current?.pushTick({ time: new Date(), price: 3.1 }, 'other');
    chart.current?.getMainSeries()?.applyOptions({ visible: true });
    chart.current?.getChart()?.timeScale().fitContent();
  };
  return (
    <Chart
      ref={chart}
      data={candles}
      series={series}
      chartType="heikin_ashi"
      timeframe="5min"
      timeZone="America/New_York"
      session={{ open: '09:30', close: '16:00' }}
      alignToSession
      theme={{ base: 'light', up: '#0a0' }}
      priceFormat={(v) => v.toFixed(4)}
      chartOptions={{ timeScale: { barSpacing: 8 } }}
      levels={levels}
      markers={[{ time: 60, position: 'aboveBar', shape: 'arrowDown', color: '#f00', text: 'A', seriesId: 'other' }]}
      primitives={[layer]}
      paneStretch={[6, 1.5]}
      showVolume
      showEMA
      keyboardShortcuts={{ fullscreen: 'x' }}
      tooltipAnnotation={(time) => (time ? 'note' : null)}
      renderTooltip={({ main, series: extra, rows, title }) => (main ? `${title} ${extra.length} ${rows.length}` : false)}
      renderLegend={({ bar, format }) => `C ${format(bar.close)}`}
      tooltipStyle={{ background: '#fff', width: '200px' }}
      legendStyle={{ top: 20 }}
      volumeProfileFormat={(volume) => `${Math.round(volume / 1000)}K`}
      fibonacciLevels={[{ level: 0, color: '#888', label: 'Low' }, { level: 1, color: '#888', label: 'High' }]}
      onChartClick={({ price }) => price.toFixed(2)}
      onVisibleDatesChange={(dates) => dates.join(',')}
      onError={(error, where) => [error, where]}
      onDataUpdate={feed}
    />
  );
}

const clock = createClock('Asia/Kolkata');
const segments = levelsToSegments(levels, { clock, session: parseSession({ open: '09:15', close: '15:30' }) });
new LevelSegmentsPrimitive(() => [60]).setSegments(segments);
new VolumeProfilePrimitive({ showText: false, showHVN: true, showLVN: true, showDeveloping: true, showNakedPOC: true }).setData(computeVolumeProfile(candles));
const vpAcc = new VolumeProfileAccumulator({ bins: 16, distribution: 'fractional' });
vpAcc.push(candles[0]);
computeFixedRangeVolumeProfile(candles, { fromTime: 60, toTime: 60, bins: 8 });
computeDevelopingVolumeProfile(candles, { bins: 8 });
computeRollingVolumeProfile(candles, { windowBars: 5, bins: 8 });
computeSessionVolumeProfiles(candles, { timeZone: 'UTC' });
computeEMA(candles, 3).map((p) => p.value);
const seconds: number | null = timeframeToSeconds('1hour');
void seconds;
