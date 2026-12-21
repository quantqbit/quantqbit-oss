import { useRef } from 'react';

/**
 * Keeps a prop's identity stable while its contents are unchanged.
 *
 * The chart keys heavy work (building the chart, building series) off object props. A caller
 * that writes `chartOptions={{ ... }}` inline hands over a new object on every render, so that
 * work would rerun although nothing changed. Passing such props through here keeps the previous
 * reference when the new value is deep-equal.
 */

export const deepEqual = (a, b) => {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;

  const aIsArray = Array.isArray(a);
  if (aIsArray !== Array.isArray(b)) return false;

  if (aIsArray) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }

  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;

  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!deepEqual(a[key], b[key])) return false;
  }
  return true;
};

/** Returns `value`, or the previously returned value when the two are deep-equal. */
export const useStableDeepValue = (value) => {
  const ref = useRef(value);
  if (!deepEqual(ref.current, value)) {
    ref.current = value;
  }
  return ref.current;
};

const sameItems = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
};

/** Like useStableDeepValue, for arrays of objects that must be compared by identity (class instances). */
export const useStableList = (list) => {
  const ref = useRef(list);
  if (!sameItems(ref.current, list)) {
    ref.current = list;
  }
  return ref.current;
};
