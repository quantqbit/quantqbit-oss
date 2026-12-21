// Small DOM builders for the tooltip and the price legend.
//
// Everything is written with textContent, never innerHTML, so a title or a label that comes
// from outside (a symbol name, a server message) can never run as markup in the page.

export const clearNode = (node) => {
  while (node.firstChild) node.removeChild(node.firstChild);
};

const span = (text, style) => {
  const node = document.createElement('span');
  node.textContent = text;
  if (style) Object.assign(node.style, style);
  return node;
};

/** Creates the floating tooltip box inside the chart container. */
export function createTooltip(container) {
  const node = document.createElement('div');
  node.setAttribute('data-qq-chart-tooltip', '');
  Object.assign(node.style, {
    width: '200px',
    height: 'auto',
    position: 'absolute',
    display: 'none',
    padding: '8px',
    boxSizing: 'border-box',
    fontSize: '12px',
    textAlign: 'left',
    zIndex: '1000',
    top: '12px',
    left: '12px',
    pointerEvents: 'none',
    borderRadius: '4px',
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
  });
  container.appendChild(node);
  return node;
}

export function styleTooltip(node, theme) {
  Object.assign(node.style, {
    background: theme.panelBackground,
    color: theme.text,
    border: `1px solid ${theme.panelBorder}`,
  });
}

/**
 * Fills the tooltip.
 * @param {HTMLElement} node
 * @param {Array<{ text: string, color?: string, note?: string | number | Node | null }>} rows
 */
export function renderTooltip(node, rows) {
  clearNode(node);
  rows.forEach(({ text, color, note }) => {
    const row = document.createElement('div');
    if (color) row.style.color = color;
    row.textContent = text;
    if (note != null && note !== '' && note !== false) {
      row.appendChild(document.createTextNode(' ('));
      if (typeof Node !== 'undefined' && note instanceof Node) row.appendChild(note);
      else row.appendChild(document.createTextNode(String(note)));
      row.appendChild(document.createTextNode(')'));
    }
    node.appendChild(row);
  });
}

/** Keeps the tooltip inside the chart container, beside the pointer. */
export function placeTooltip(node, container, point) {
  const rect = container.getBoundingClientRect();
  const width = 200;
  const height = node.offsetHeight || 100;
  let left = point.x + 10;
  let top = point.y - 50;
  if (left + width > rect.width) left = point.x - width - 10;
  if (top < 0) top = 10;
  if (top + height > rect.height) top = rect.height - height - 10;
  node.style.left = `${Math.max(0, left)}px`;
  node.style.top = `${Math.max(0, top)}px`;
}

/**
 * Fills the open / high / low / close legend at the top-left of the chart.
 * Pass a null candle to hide it.
 */
export function renderLegend(node, candle, { theme, format, prefix }) {
  if (!node) return;
  if (!candle) {
    node.style.display = 'none';
    return;
  }
  node.style.display = 'flex';
  clearNode(node);
  const muted = { color: theme.mutedText };
  const strong = { color: theme.text, fontWeight: '500' };
  if (prefix) node.appendChild(span(prefix, muted));
  [['O', candle.open], ['H', candle.high], ['L', candle.low], ['C', candle.close]].forEach(([name, value]) => {
    const item = span(`${name} `, muted);
    item.appendChild(span(format(value), strong));
    node.appendChild(item);
  });
  const diff = (candle.close || 0) - (candle.open || 0);
  const pct = candle.open ? ((diff / candle.open) * 100).toFixed(2) : '0.00';
  const sign = diff >= 0 ? '+' : '';
  node.appendChild(span(`${sign}${format(diff)} (${sign}${pct}%)`, { color: diff >= 0 ? theme.up : theme.down }));
}
