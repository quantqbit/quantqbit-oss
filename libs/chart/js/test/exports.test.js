// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';

vi.mock('lightweight-charts', async () => import('./fakeCharts.js'));

import * as api from '../src/index.js';

describe('the type file', () => {
  test('declares exactly what the package exports', () => {
    const dts = readFileSync(new URL('../src/index.d.ts', import.meta.url), 'utf8');
    const declared = new Set();
    for (const m of dts.matchAll(/^export declare (?:function|const|class) (\w+)/gm)) declared.add(m[1]);
    if (/^export default \w+;/m.test(dts)) declared.add('default');
    const real = new Set(Object.keys(api));
    expect([...real].filter((name) => !declared.has(name))).toEqual([]);
    expect([...declared].filter((name) => !real.has(name))).toEqual([]);
  });
});
