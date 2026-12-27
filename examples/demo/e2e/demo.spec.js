import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Opens the demo in a real browser and checks that each feature really draws.
// Drawing happens on a canvas, so the checks compare pictures: a feature "draws" when the
// chart looks different with it on than with it off.

const SHOTS = 'test-results/screenshots';
mkdirSync(SHOTS, { recursive: true });

const SAMPLE_KINDS = [
  ['channel', 'channel'],
  ['pivots', 'pivots'],
  ['harmonic', 'harmonic'],
  ['diamond', 'diamond'],
  ['cup_handle', 'cup_handle'],
  ['curve', 'curve'],
  ['island', 'island'],
];

const chartBox = (page) => page.getByTestId('chart');
const snap = async (page) => {
  // Two animation frames, so the chart has painted the latest change
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForTimeout(150);
  return chartBox(page).screenshot();
};
const demo = (page) => page.evaluate(() => {
  const { chart: _chart, ...plain } = window.__qqDemo;
  return plain;
});

/** Share of sampled pixels in the chart's canvases that differ from the background. */
const inkShare = (page) => page.evaluate(() => {
  const canvases = [...document.querySelectorAll('[data-qq-chart-canvas] canvas')];
  let inked = 0;
  let total = 0;
  canvases.forEach((canvas) => {
    if (canvas.width < 200 || canvas.height < 200) return;
    const ctx = canvas.getContext('2d');
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    // The top-left pixel is plain background (or see-through on the upper canvas)
    const [r, g, b, a] = data;
    for (let i = 0; i < data.length; i += 4 * 97) {
      total += 1;
      if (data[i] !== r || data[i + 1] !== g || data[i + 2] !== b || data[i + 3] !== a) inked += 1;
    }
  });
  return total ? inked / total : 0;
});

test.beforeEach(async ({ page }) => {
  const problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.problems = problems;
  await page.goto('/');
  await expect(page.locator('[data-qq-chart-canvas] canvas').first()).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect(page.problems, 'no errors in the browser console').toEqual([]);
  const state = await demo(page);
  expect(state.errors, 'no errors reported by the chart').toEqual([]);
});

test('the chart draws candles and credits TradingView', async ({ page }) => {
  await expect.poll(() => inkShare(page)).toBeGreaterThan(0.01);
  // The Lightweight Charts licence asks for this link to stay visible
  await expect(page.locator('#tv-attr-logo')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/page.png`, fullPage: true });
});

for (const [sample, kind] of SAMPLE_KINDS) {
  test(`the "${kind}" pattern shape is drawn (sample ${sample})`, async ({ page }) => {
    await page.locator(`[data-sample="${sample}"]`).click();
    await expect.poll(async () => (await demo(page)).sample).toBe(sample);
    const state = await demo(page);
    expect(state.expectedKind).toBe(kind);
    expect(state.shapeKinds).toContain(kind);

    const withPatterns = await snap(page);
    await chartBox(page).screenshot({ path: `${SHOTS}/pattern-${sample}.png` });
    await page.locator('#t-patterns').uncheck();
    await expect.poll(async () => (await demo(page)).shapes).toBe(0);
    const withoutPatterns = await snap(page);
    expect(withPatterns.equals(withoutPatterns)).toBe(false);
  });
}

test('the long random series draws many patterns without errors', async ({ page }) => {
  await page.locator('[data-sample="random-walk"]').click();
  await expect.poll(async () => (await demo(page)).bars).toBe(400);
  expect((await demo(page)).shapes).toBeGreaterThan(2);
  await snap(page);
  await chartBox(page).screenshot({ path: `${SHOTS}/random-walk.png` });
});

for (const [id, name] of [
  ['#t-levels', 'price levels'],
  ['#t-volume', 'volume bars'],
  ['#t-ema', 'moving average'],
  ['#t-fib', 'Fibonacci levels'],
  ['#t-vp', 'volume profile'],
  ['#t-candle', 'candle pattern marks'],
]) {
  test(`switching ${name} changes the picture`, async ({ page }) => {
    await page.locator('[data-sample="pivots"]').click();
    await expect.poll(async () => (await demo(page)).sample).toBe('pivots');
    const before = await snap(page);
    await page.locator(id).click();
    const after = await snap(page);
    expect(before.equals(after)).toBe(false);
    await chartBox(page).screenshot({ path: `${SHOTS}/toggle-${id.replace('#t-', '')}.png` });
  });
}

test('Heikin-Ashi, line and the light theme each draw differently', async ({ page }) => {
  const candles = await snap(page);
  await page.locator('[data-control="chartType"]').selectOption('heikin_ashi');
  const heikin = await snap(page);
  await page.locator('[data-control="chartType"]').selectOption('line');
  const line = await snap(page);
  await page.locator('[data-control="theme"]').selectOption('light');
  const light = await snap(page);
  await chartBox(page).screenshot({ path: `${SHOTS}/light-line.png` });
  expect(candles.equals(heikin)).toBe(false);
  expect(heikin.equals(line)).toBe(false);
  expect(line.equals(light)).toBe(false);
  expect(await inkShare(page)).toBeGreaterThan(0.005);
});

test('live prices add new candles', async ({ page }) => {
  const before = await page.evaluate(() => window.__qqDemo.chart().getBarsInfo());
  await page.locator('[data-control="live"]').click();
  await expect
    .poll(async () => page.evaluate(() => window.__qqDemo.chart().getBarsInfo().length), { timeout: 15_000 })
    .toBeGreaterThan(before.length + 1);
  await page.locator('[data-control="live"]').click();
  const after = await page.evaluate(() => window.__qqDemo.chart().getBarsInfo());
  expect(after.last).toBeGreaterThan(before.last);
});

test('the tooltip shows the candle under the pointer', async ({ page }) => {
  const box = await chartBox(page).boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  const tooltip = page.locator('[data-qq-chart-tooltip]');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText('C:');
  await expect(page.locator('[data-qq-chart-legend]')).toContainText('O ');
});

test('keyboard shortcuts work only while the chart has focus', async ({ page }) => {
  await page.locator('[data-sample="pivots"]').click();
  await expect.poll(async () => (await demo(page)).sample).toBe('pivots');
  // Focus is on the page, not the chart: F does nothing
  await page.locator('h1').click();
  const idle = await snap(page);
  await page.keyboard.press('f');
  expect((await snap(page)).equals(idle)).toBe(true);
  // Focus on the chart: F draws the Fibonacci levels
  await page.locator('[data-qq-chart]').focus();
  await page.keyboard.press('f');
  expect((await snap(page)).equals(idle)).toBe(false);
});

test('new chart styles (hollow, bars, area, baseline, renko) draw without errors', async ({ page }) => {
  const prev = await snap(page);
  for (const mode of ['hollow_candlestick', 'bars', 'area', 'baseline', 'renko']) {
    await page.locator('[data-control="chartType"]').selectOption(mode);
    const shot = await snap(page);
    expect(shot.equals(prev)).toBe(false);
  }
});

test('interactive drawings place an hline and undo/redo updates the canvas', async ({ page }) => {
  const before = await snap(page);
  await page.locator('[data-tool="hline"]').click();
  const box = await chartBox(page).boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect.poll(async () => (await demo(page)).drawings).toBe(1);
  const drawn = await snap(page);
  expect(drawn.equals(before)).toBe(false);

  await page.locator('[data-control="undo"]').click();
  await expect.poll(async () => (await demo(page)).drawings).toBe(0);
  await page.locator('[data-control="redo"]').click();
  await expect.poll(async () => (await demo(page)).drawings).toBe(1);
});
