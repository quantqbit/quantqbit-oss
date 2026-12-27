import {
  DrawingStore,
  InteractiveDrawingsPrimitive,
  computeAnchoredVWAP,
  computePositionMetrics,
  computeRangeVolumeProfile,
  createDrawingSyncGroup,
  registerDrawingTool,
} from '../src/index.js';

const store = new DrawingStore();
const peer = new DrawingStore();
const sync = createDrawingSyncGroup([store, peer]);
sync.destroy();

const primitive = new InteractiveDrawingsPrimitive({ store, magnetMode: 'weak', activeTool: 'trend' });
primitive.setActiveTool('anchored_vwap');
primitive.setTimeframe('5m');
registerDrawingTool({ type: 'my_tool', draw: () => {} });

computeAnchoredVWAP([{ time: 60, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }], 60);
computeRangeVolumeProfile([{ time: 60, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }], 60, 60);
computePositionMetrics('long', [{ time: 60, price: 10 }, { time: 120, price: 12 }, { time: 120, price: 9 }]);
