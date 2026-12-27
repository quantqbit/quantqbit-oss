/**
 * Pure in-memory drawing lifecycle store with undo/redo transactions, locking,
 * visibility, cross-timeframe filtering, and JSON serialization.
 *
 * Performs ZERO network or storage I/O — host applications own persistence.
 */

export const DRAWINGS_FORMAT = 'quantqbit-drawings/1';

const clone = (value) => {
  if (value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(clone);
  const out = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    out[keys[i]] = clone(value[keys[i]]);
  }
  return out;
};

let seq = 0;
const nextId = () => {
  seq += 1;
  return `drw_${Date.now().toString(36)}_${seq}`;
};

export function sanitizeDrawing(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.type !== 'string' || !raw.type.trim()) return null;
  if (!Array.isArray(raw.points) || raw.points.length === 0) return null;

  const points = [];
  for (let i = 0; i < raw.points.length; i += 1) {
    const pt = raw.points[i];
    if (!pt || !Number.isFinite(Number(pt.time)) || !Number.isFinite(Number(pt.price))) return null;
    points.push({ time: Number(pt.time), price: Number(pt.price) });
  }

  const visibleTimeframes = Array.isArray(raw.visibleTimeframes)
    ? raw.visibleTimeframes.filter((tf) => typeof tf === 'string' && tf.trim() !== '').map(String)
    : null;

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : nextId(),
    type: raw.type.trim(),
    points,
    style: raw.style && typeof raw.style === 'object' ? clone(raw.style) : {},
    text: typeof raw.text === 'string' ? raw.text : undefined,
    locked: Boolean(raw.locked),
    visible: raw.visible !== false,
    visibleTimeframes,
    options: raw.options && typeof raw.options === 'object' ? clone(raw.options) : {},
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now(),
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now(),
  };
}

export class DrawingStore {
  constructor(initialDrawings = [], options = {}) {
    this._maxHistory = Math.max(10, Number(options.maxHistory) || 100);
    this._drawings = [];
    this._selectedId = null;
    this._activeTimeframe = options.timeframe ?? null;
    this._undoStack = [];
    this._redoStack = [];
    this._txSnapshot = null;
    this._listeners = new Set();
    this.id = options.id || nextId();

    if (Array.isArray(initialDrawings)) {
      for (let i = 0; i < initialDrawings.length; i += 1) {
        const clean = sanitizeDrawing(initialDrawings[i]);
        if (clean) this._drawings.push(clean);
      }
    }
  }

  _snapshot() {
    return this._drawings.map(clone);
  }

  _pushUndo(snapshot) {
    this._undoStack.push(snapshot);
    if (this._undoStack.length > this._maxHistory) this._undoStack.shift();
    this._redoStack = [];
  }

  _emit(change, origin = this.id) {
    const payload = {
      type: change.type,
      origin,
      drawings: this.list(),
      selectedId: this._selectedId,
      item: change.item ? clone(change.item) : null,
    };
    this._listeners.forEach((fn) => fn(payload));
  }

  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    this._listeners.add(listener);
    return () => { this._listeners.delete(listener); };
  }

  list() {
    return this._drawings.map(clone);
  }

  visibleList(timeframe = this._activeTimeframe) {
    return this._drawings
      .filter((d) => {
        if (!d.visible) return false;
        if (timeframe && Array.isArray(d.visibleTimeframes) && d.visibleTimeframes.length > 0) {
          return d.visibleTimeframes.includes(timeframe);
        }
        return true;
      })
      .map(clone);
  }

  get(id) {
    const found = this._drawings.find((d) => d.id === id);
    return found ? clone(found) : null;
  }

  getSelectedId() {
    return this._selectedId;
  }

  select(id) {
    const next = id && this._drawings.some((d) => d.id === id) ? id : null;
    if (next === this._selectedId) return;
    this._selectedId = next;
    this._emit({ type: 'select' });
  }

  setActiveTimeframe(timeframe) {
    this._activeTimeframe = timeframe || null;
    this._emit({ type: 'timeframe' });
  }

  beginTransaction() {
    if (this._txSnapshot === null) {
      this._txSnapshot = this._snapshot();
    }
  }

  commitTransaction() {
    if (this._txSnapshot === null) return;
    this._pushUndo(this._txSnapshot);
    this._txSnapshot = null;
  }

  cancelTransaction() {
    if (this._txSnapshot === null) return;
    this._drawings = this._txSnapshot;
    this._txSnapshot = null;
    this._emit({ type: 'cancel_tx' });
  }

  add(raw, { origin = this.id, recordHistory = true } = {}) {
    const clean = sanitizeDrawing(raw);
    if (!clean) return null;
    if (recordHistory && this._txSnapshot === null) this._pushUndo(this._snapshot());
    this._drawings.push(clean);
    this._emit({ type: 'add', item: clean }, origin);
    return clone(clean);
  }

  update(id, patch, { origin = this.id, force = false, recordHistory = true } = {}) {
    const idx = this._drawings.findIndex((d) => d.id === id);
    if (idx === -1) return null;
    const current = this._drawings[idx];
    if (current.locked && !force && !Object.prototype.hasOwnProperty.call(patch, 'locked')) {
      return clone(current);
    }
    const merged = sanitizeDrawing({ ...current, ...patch, id: current.id, updatedAt: Date.now() });
    if (!merged) return null;
    if (recordHistory && this._txSnapshot === null) this._pushUndo(this._snapshot());
    this._drawings[idx] = merged;
    this._emit({ type: 'update', item: merged }, origin);
    return clone(merged);
  }

  remove(id, { origin = this.id, force = false, recordHistory = true } = {}) {
    const idx = this._drawings.findIndex((d) => d.id === id);
    if (idx === -1) return false;
    if (this._drawings[idx].locked && !force) return false;
    if (recordHistory && this._txSnapshot === null) this._pushUndo(this._snapshot());
    const [removed] = this._drawings.splice(idx, 1);
    if (this._selectedId === id) this._selectedId = null;
    this._emit({ type: 'remove', item: removed }, origin);
    return true;
  }

  lock(id, locked = true, options = {}) {
    return this.update(id, { locked: Boolean(locked) }, { ...options, force: true });
  }

  setVisible(id, visible = true, options = {}) {
    return this.update(id, { visible: Boolean(visible) }, { ...options, force: true });
  }

  clear({ origin = this.id, includeLocked = false } = {}) {
    const before = this._snapshot();
    const next = includeLocked ? [] : this._drawings.filter((d) => d.locked);
    if (next.length === this._drawings.length) return;
    this._pushUndo(before);
    this._drawings = next;
    if (!this._drawings.some((d) => d.id === this._selectedId)) this._selectedId = null;
    this._emit({ type: 'clear' }, origin);
  }

  canUndo() {
    return this._undoStack.length > 0;
  }

  canRedo() {
    return this._redoStack.length > 0;
  }

  undo() {
    if (this._undoStack.length === 0) return false;
    this._redoStack.push(this._snapshot());
    this._drawings = this._undoStack.pop();
    if (!this._drawings.some((d) => d.id === this._selectedId)) this._selectedId = null;
    this._emit({ type: 'undo' });
    return true;
  }

  redo() {
    if (this._redoStack.length === 0) return false;
    this._undoStack.push(this._snapshot());
    this._drawings = this._redoStack.pop();
    if (!this._drawings.some((d) => d.id === this._selectedId)) this._selectedId = null;
    this._emit({ type: 'redo' });
    return true;
  }

  replaceAll(drawings, { origin = this.id, recordHistory = false } = {}) {
    const cleanList = [];
    if (Array.isArray(drawings)) {
      for (let i = 0; i < drawings.length; i += 1) {
        const clean = sanitizeDrawing(drawings[i]);
        if (clean) cleanList.push(clean);
      }
    }
    if (recordHistory) this._pushUndo(this._snapshot());
    this._drawings = cleanList;
    if (!this._drawings.some((d) => d.id === this._selectedId)) this._selectedId = null;
    this._emit({ type: 'replace' }, origin);
  }

  toJSON() {
    return {
      format: DRAWINGS_FORMAT,
      drawings: this.list(),
    };
  }

  fromJSON(input, { recordHistory = true } = {}) {
    const parsed = typeof input === 'string' ? JSON.parse(input) : input;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid drawings payload');
    }
    if (parsed.format && parsed.format !== DRAWINGS_FORMAT) {
      throw new Error(`Unsupported drawings format: ${parsed.format}`);
    }
    const list = Array.isArray(parsed.drawings) ? parsed.drawings : [];
    this.replaceAll(list, { recordHistory });
    return this.list();
  }
}

