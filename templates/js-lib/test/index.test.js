import { describe, expect, it } from 'vitest';
import * as api from '../src/index.js';

describe('__PKG_NAME__', () => {
  it('exports what the type file promises', () => {
    expect(Object.keys(api).sort()).toEqual(['hello']);
  });

  it('says hello', () => {
    expect(api.hello('chart')).toBe('Hello, chart');
  });
});
