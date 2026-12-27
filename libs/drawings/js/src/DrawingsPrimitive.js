import { createCoordinateProjector } from './coords.js';
import { constrainAngle, snapPoint } from './magnet.js';
import { DrawingStore } from './store.js';
import { createToolRegistry } from './tools.js';

const MOUSE_HIT_RADIUS_PX = 7;
const TOUCH_HIT_RADIUS_PX = 18;
const HANDLE_HIT_BONUS_PX = 4;

/**
 * Interactive Lightweight Charts v5 series primitive managing user drawings,
 * mouse/touch pointer gestures, magnet snapping, Shift-drag ruler, undo/redo,
 * locking, cross-timeframe filtering, and extensible custom tools.
 */
export class InteractiveDrawingsPrimitive {
  constructor(options = {}) {
    this.store = options.store instanceof DrawingStore ? options.store : new DrawingStore(options.drawings || [], { timeframe: options.timeframe });
    this._registry = createToolRegistry(options.customTools || []);
    this._activeTool = options.activeTool || null;
    this._magnetMode = options.magnetMode || 'off';
    this._volumeSource = options.volumeSource ?? null;
    this._defaultStyle = options.defaultStyle || {};
    this._keyboardShortcuts = options.keyboardShortcuts !== false;
    this._onSelect = typeof options.onSelect === 'function' ? options.onSelect : null;
    this._onToolComplete = typeof options.onToolComplete === 'function' ? options.onToolComplete : null;
    this._onChange = typeof options.onChange === 'function' ? options.onChange : null;

    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._element = null;
    this._externalElement = options.container || null;

    this._draft = null;
    this._ruler = null;
    this._hoveredId = null;
    this._dragState = null;
    this._savedChartOpts = null;

    this._unsubStore = null;

    const source = this;
    const renderer = {
      draw(target) {
        if (!source._chart || !source._series) return;
        target.useBitmapCoordinateSpace((scope) => {
          source._drawAll(scope);
        });
      },
    };
    this._paneViews = [{ zOrder: () => 'top', renderer: () => renderer }];

    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onKeyDown = this._handleKeyDown.bind(this);
  }

  _ensureStoreSubscription() {
    if (this._unsubStore) return;
    this._unsubStore = this.store.subscribe((ev) => {
      if (this._onChange && ev.type !== 'select' && ev.type !== 'timeframe') this._onChange(ev);
      if (this._onSelect && ev.type === 'select') this._onSelect(ev.selectedId);
      if (this._requestUpdate) this._requestUpdate();
    });
  }

  // --- Lightweight Charts ISeriesPrimitive interface ---
  attached({ chart, series, requestUpdate }) {
    this._ensureStoreSubscription();
    this._chart = chart;
    this._series = series;
    this._requestUpdate = requestUpdate;
    this._bindEvents();
  }

  detached() {
    this._restoreChartInteraction();
    this._unbindEvents();
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
  }

  updateAllViews() {}

  paneViews() {
    return this._paneViews;
  }

  // --- Public controls ---
  setActiveTool(toolType) {
    this._activeTool = toolType || null;
    this._draft = null;
    if (toolType !== 'ruler') this._ruler = null;
    if (this._dragState) {
      this._dragState = null;
      this.store.cancelTransaction();
    }
    this._restoreChartInteraction();
    if (this._requestUpdate) this._requestUpdate();
  }

  getActiveTool() {
    return this._activeTool;
  }

  setMagnetMode(mode) {
    this._magnetMode = mode === 'weak' || mode === 'strong' ? mode : 'off';
  }

  getMagnetMode() {
    return this._magnetMode;
  }

  setTimeframe(timeframe) {
    this.store.setActiveTimeframe(timeframe);
  }

  setVolumeSource(volumeSource) {
    this._volumeSource = volumeSource ?? null;
    if (this._requestUpdate) this._requestUpdate();
  }

  registerTool(toolDef) {
    this._registry.register(toolDef);
  }

  undo() { return this.store.undo(); }

  redo() { return this.store.redo(); }

  toJSON() { return this.store.toJSON(); }

  fromJSON(payload) { return this.store.fromJSON(payload); }

  destroy() {
    if (this._unsubStore) {
      this._unsubStore();
      this._unsubStore = null;
    }
    this.detached();
  }

  // --- Internal drawing ---
  _projector(width = 0) {
    if (!this._chart || !this._series) return null;
    const proj = createCoordinateProjector(this._chart.timeScale(), this._series);
    proj.width = width;
    return proj;
  }

  _drawAll(scope) {
    const cssWidth = scope.bitmapSize.width / (scope.horizontalPixelRatio || 1);
    const proj = this._projector(cssWidth);
    if (!proj) return;

    const selectedId = this.store.getSelectedId();
    const list = this.store.visibleList();
    for (let i = 0; i < list.length; i += 1) {
      const drawing = list[i];
      const def = this._registry.get(drawing.type);
      if (!def) continue;
      def.draw(drawing, scope, proj, {
        selected: drawing.id === selectedId,
        hovered: drawing.id === this._hoveredId,
        showHandles: !drawing.locked && (drawing.id === selectedId || drawing.id === this._hoveredId),
        volumeSource: this._volumeSource,
      });
    }
    if (this._draft) {
      const def = this._registry.get(this._draft.type);
      if (def) def.draw(this._draft, scope, proj, { selected: true, hovered: false, showHandles: true, volumeSource: this._volumeSource });
    }
    if (this._ruler) {
      const def = this._registry.get('ruler');
      if (def) def.draw(this._ruler, scope, proj, { selected: false, hovered: false, showHandles: false, volumeSource: this._volumeSource });
    }
  }

  // --- Pointer / Touch / Keyboard binding ---
  _bindEvents() {
    const el = this._externalElement || (this._chart && typeof this._chart.chartElement === 'function' ? this._chart.chartElement() : null);
    if (!el || typeof el.addEventListener !== 'function') return;
    this._element = el;
    el.addEventListener('pointerdown', this._onPointerDown);
    el.addEventListener('pointermove', this._onPointerMove);
    el.addEventListener('pointerup', this._onPointerUp);
    el.addEventListener('pointercancel', this._onPointerUp);
    el.addEventListener('keydown', this._onKeyDown);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pointerup', this._onPointerUp);
      window.addEventListener('pointercancel', this._onPointerUp);
      window.addEventListener('keydown', this._onKeyDown);
    }
  }

  _unbindEvents() {
    const el = this._element;
    if (!el) return;
    el.removeEventListener('pointerdown', this._onPointerDown);
    el.removeEventListener('pointermove', this._onPointerMove);
    el.removeEventListener('pointerup', this._onPointerUp);
    el.removeEventListener('pointercancel', this._onPointerUp);
    el.removeEventListener('keydown', this._onKeyDown);
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pointerup', this._onPointerUp);
      window.removeEventListener('pointercancel', this._onPointerUp);
      window.removeEventListener('keydown', this._onKeyDown);
    }
    this._element = null;
  }

  _lockChartInteraction() {
    if (!this._chart || this._savedChartOpts) return;
    const cloneOption = (val, fallback) => (
      val && typeof val === 'object' ? JSON.parse(JSON.stringify(val)) : (val ?? fallback)
    );
    if (typeof this._chart.options === 'function') {
      const opts = this._chart.options();
      this._savedChartOpts = {
        handleScroll: cloneOption(opts?.handleScroll, true),
        handleScale: cloneOption(opts?.handleScale, true),
      };
    } else {
      this._savedChartOpts = { handleScroll: true, handleScale: true };
    }
    if (typeof this._chart.applyOptions === 'function') {
      this._chart.applyOptions({ handleScroll: false, handleScale: false });
    }
  }

  _restoreChartInteraction() {
    if (!this._chart || !this._savedChartOpts) return;
    const prev = this._savedChartOpts;
    this._savedChartOpts = null;
    if (typeof this._chart.applyOptions === 'function') {
      this._chart.applyOptions(prev);
    }
  }

  _pointerCoords(event) {
    const el = this._element;
    const rect = el && typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : { left: 0, top: 0 };
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const proj = this._projector(rect.width || 0);
    if (!proj) return null;
    const time = proj.xToTime(x);
    const price = proj.yToPrice(y);
    if (time == null || price == null) return null;
    return { x, y, time, price, proj };
  }

  _resolveAnchor(coords, event, anchorForShift = null) {
    let pt = { x: coords.x, y: coords.y, time: coords.time, price: coords.price };
    if (event.shiftKey && anchorForShift) {
      const ax = coords.proj.timeToX(anchorForShift.time);
      const ay = coords.proj.priceToY(anchorForShift.price);
      if (ax != null && ay != null) {
        const constrained = constrainAngle({ x: ax, y: ay }, { x: pt.x, y: pt.y });
        const ct = coords.proj.xToTime(constrained.x);
        const cp = coords.proj.yToPrice(constrained.y);
        if (ct != null && cp != null) pt = { x: constrained.x, y: constrained.y, time: ct, price: cp };
      }
    }
    const invert = Boolean(event.ctrlKey || event.metaKey);
    const snapped = snapPoint(pt, coords.proj, { mode: this._magnetMode, invert });
    return { time: snapped.time, price: snapped.price };
  }

  _hitRadius(event) {
    return event.pointerType === 'touch' ? TOUCH_HIT_RADIUS_PX : MOUSE_HIT_RADIUS_PX;
  }

  _findHit(coords, radiusPx) {
    const list = this.store.visibleList();
    // Reverse order checks topmost drawing first
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const drawing = list[i];
      const def = this._registry.get(drawing.type);
      if (!def) continue;
      if (!drawing.locked && typeof def.getHandles === 'function') {
        const handles = def.getHandles(drawing, coords.proj) || [];
        for (let h = 0; h < handles.length; h += 1) {
          if (Math.hypot(coords.x - handles[h].x, coords.y - handles[h].y) <= radiusPx + HANDLE_HIT_BONUS_PX) {
            return { drawing, def, handleIndex: handles[h].index };
          }
        }
      }
      if (typeof def.hitTest === 'function' && def.hitTest(drawing, coords, coords.proj, radiusPx)) {
        return { drawing, def, handleIndex: null };
      }
    }
    return null;
  }

  _handlePointerDown(event) {
    const coords = this._pointerCoords(event);
    if (!coords) return;

    // Shift + drag when no active tool -> transient Measure Ruler
    if (!this._activeTool && event.shiftKey) {
      const anchor = this._resolveAnchor(coords, { ...event, shiftKey: false });
      this._ruler = { id: '__ruler__', type: 'ruler', points: [anchor, anchor], style: {}, options: {} };
      this._lockChartInteraction();
      if (typeof event.target?.setPointerCapture === 'function') {
        try { event.target.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
      }
      if (this._requestUpdate) this._requestUpdate();
      return;
    }

    // Active tool placement mode
    if (this._activeTool) {
      const def = this._registry.get(this._activeTool);
      if (!def) return;
      const shiftAnchor = this._draft?.points?.[0] || null;
      const anchor = this._resolveAnchor(coords, event, shiftAnchor);
      if (this._activeTool === 'ruler') {
        this._ruler = { id: '__ruler__', type: 'ruler', points: [anchor, anchor], style: {}, options: {} };
        this._lockChartInteraction();
        if (this._requestUpdate) this._requestUpdate();
        return;
      }
      const req = Math.max(1, def.requiredPoints || 2);
      if (!this._draft) {
        let seedPoints;
        if (req === 1) {
          seedPoints = [anchor];
        } else if (this._activeTool === 'long_position' || this._activeTool === 'short_position') {
          // Size default Risk/Reward box to ~40px risk / ~80px reward in current viewport scale
          // so all 4 handles stay visible and draggable on any timeframe (30s..1D).
          const entryY = coords.proj.priceToY(anchor.price);
          let riskDelta = Math.abs(anchor.price) * 0.002 || 1;
          if (entryY != null) {
            const pAbove = coords.proj.yToPrice(entryY - 40);
            const pBelow = coords.proj.yToPrice(entryY + 40);
            const pxDelta = pAbove != null && pBelow != null
              ? Math.abs(pAbove - pBelow) * 0.5
              : (pAbove != null ? Math.abs(pAbove - anchor.price) : 0);
            if (Number.isFinite(pxDelta) && pxDelta > 0) riskDelta = pxDelta;
          }
          const rewardDelta = riskDelta * 2;
          const endTime = anchor.time + coords.proj.stepSec * 10;
          seedPoints = this._activeTool === 'long_position'
            ? [anchor, { time: endTime, price: anchor.price + rewardDelta }, { time: endTime, price: anchor.price - riskDelta }]
            : [anchor, { time: endTime, price: anchor.price - rewardDelta }, { time: endTime, price: anchor.price + riskDelta }];
        } else {
          seedPoints = [anchor, anchor];
        }
        if (req === 1 || this._activeTool === 'long_position' || this._activeTool === 'short_position') {
          const added = this.store.add({ type: this._activeTool, points: seedPoints, style: { ...this._defaultStyle } });
          if (added) this.store.select(added.id);
          this._draft = null;
          this._restoreChartInteraction();
          if (this._onToolComplete) this._onToolComplete(added);
          return;
        }
        this._draft = { id: '__draft__', type: this._activeTool, points: seedPoints, style: { ...this._defaultStyle }, options: {} };
        this._lockChartInteraction();
      } else {
        const pts = this._draft.points.slice(0, -1).concat([anchor]);
        if (pts.length >= req) {
          const added = this.store.add({ type: this._activeTool, points: pts, style: { ...this._defaultStyle } });
          if (added) this.store.select(added.id);
          this._draft = null;
          this._restoreChartInteraction();
          if (this._onToolComplete) this._onToolComplete(added);
        } else {
          this._draft = { ...this._draft, points: [...pts, anchor] };
        }
      }
      if (this._requestUpdate) this._requestUpdate();
      return;
    }

    // Selection / drag / resize existing drawing
    const hit = this._findHit(coords, this._hitRadius(event));
    if (!hit) {
      this.store.select(null);
      this._ruler = null;
      if (this._requestUpdate) this._requestUpdate();
      return;
    }
    this.store.select(hit.drawing.id);
    if (hit.drawing.locked) return;

    this.store.beginTransaction();
    this._lockChartInteraction();
    this._dragState = {
      id: hit.drawing.id,
      def: hit.def,
      handleIndex: hit.handleIndex,
      startTime: coords.time,
      startPrice: coords.price,
      originDrawing: hit.drawing,
    };
    if (typeof event.target?.setPointerCapture === 'function') {
      try { event.target.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
    }
  }

  _handlePointerMove(event) {
    const coords = this._pointerCoords(event);
    if (!coords) return;

    if (this._ruler) {
      const anchor = this._resolveAnchor(coords, { ...event, shiftKey: false });
      this._ruler = { ...this._ruler, points: [this._ruler.points[0], anchor] };
      if (this._requestUpdate) this._requestUpdate();
      return;
    }

    if (this._draft) {
      const anchor = this._resolveAnchor(coords, event, this._draft.points[0]);
      const pts = this._draft.points.slice(0, -1).concat([anchor]);
      this._draft = { ...this._draft, points: pts };
      if (this._requestUpdate) this._requestUpdate();
      return;
    }

    if (this._dragState) {
      const { id, def, handleIndex, startTime, startPrice, originDrawing } = this._dragState;
      if (handleIndex !== null && typeof def.applyHandleDrag === 'function') {
        const anchor = this._resolveAnchor(coords, event, originDrawing.points[handleIndex === 0 ? 1 : 0] || null);
        const updated = def.applyHandleDrag(originDrawing, handleIndex, anchor, { proj: coords.proj });
        this.store.update(id, { points: updated.points }, { recordHistory: false });
      } else if (typeof def.move === 'function') {
        const dt = coords.time - startTime;
        const dp = coords.price - startPrice;
        const moved = def.move(originDrawing, dt, dp);
        this.store.update(id, { points: moved.points }, { recordHistory: false });
      }
      return;
    }

    const hit = this._findHit(coords, this._hitRadius(event));
    const nextHover = hit ? hit.drawing.id : null;
    if (nextHover !== this._hoveredId) {
      this._hoveredId = nextHover;
      if (this._requestUpdate) this._requestUpdate();
    }
  }

  _handlePointerUp(event) {
    if (this._ruler && event?.type === 'pointercancel') {
      this._ruler = null;
      this._restoreChartInteraction();
      if (this._requestUpdate) this._requestUpdate();
      return;
    }
    if (this._ruler) {
      this._restoreChartInteraction();
      return;
    }
    if (this._dragState) {
      this._dragState = null;
      this.store.commitTransaction();
      this._restoreChartInteraction();
      if (this._requestUpdate) this._requestUpdate();
    }
  }

  _handleKeyDown(event) {
    if (!this._keyboardShortcuts) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
    const key = String(event.key || '').toLowerCase();

    if (key === 'escape') {
      this._draft = null;
      this._ruler = null;
      this._activeTool = null;
      this.store.select(null);
      this._restoreChartInteraction();
      if (this._requestUpdate) this._requestUpdate();
      return;
    }
    if ((key === 'delete' || key === 'backspace') && this.store.getSelectedId()) {
      event.preventDefault();
      this.store.remove(this.store.getSelectedId());
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.store.redo();
      else this.store.undo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === 'y') {
      event.preventDefault();
      this.store.redo();
    }
  }
}
