import { afterEach, describe, expect, it } from 'vitest';
import {
  beginReconfiguring,
  BusyError,
  endReconfiguring,
  isBusy,
  isReconfiguring,
  markBusy,
  unmarkBusy,
  whileBusy,
  whileReconfiguring,
} from './activity';

/** The state is module-wide: a test that fails half-way must not leave a mark for the next one. */
afterEach(() => {
  while (isBusy()) unmarkBusy();
  if (isReconfiguring()) endReconfiguring();
});

describe('busy count', () => {
  it('stays busy until the last run ends', () => {
    markBusy();
    markBusy();
    unmarkBusy();
    expect(isBusy()).toBe(true);
    unmarkBusy();
    expect(isBusy()).toBe(false);
  });

  it('throws on an unbalanced unmark or end', () => {
    expect(() => unmarkBusy()).toThrow('Nothing is marked busy');
    expect(() => endReconfiguring()).toThrow('Nothing is reconfiguring');
  });
});

describe('reconfiguring and busy exclude each other', () => {
  it('refuses a run while reconfiguring', () => {
    beginReconfiguring();

    expect(() => markBusy()).toThrow(BusyError);
    expect(isBusy()).toBe(false);
    endReconfiguring();
    markBusy();
    expect(isBusy()).toBe(true);
  });

  it('refuses reconfiguring while a run is in progress, and a second reconfiguration', () => {
    markBusy();
    expect(() => beginReconfiguring()).toThrow(BusyError);
    expect(isReconfiguring()).toBe(false);
    unmarkBusy();

    beginReconfiguring();
    expect(() => beginReconfiguring()).toThrow(BusyError);
    expect(isReconfiguring()).toBe(true);
  });

  it('lets exactly one of two reconfigurations started at once through', async () => {
    const results = await Promise.allSettled([
      whileReconfiguring(async (): Promise<string> => 'first'),
      whileReconfiguring(async (): Promise<string> => 'second'),
    ]);

    expect(results).toEqual([
      { status: 'fulfilled', value: 'first' },
      { status: 'rejected', reason: expect.any(BusyError) },
    ]);
    expect(isReconfiguring()).toBe(false);
  });

  it('clears the marks when the work fails', async () => {
    await expect(
      whileBusy(async () => {
        throw new Error('run failed');
      }),
    ).rejects.toThrow('run failed');
    await expect(
      whileReconfiguring(async () => {
        expect(() => markBusy()).toThrow(BusyError);
        throw new Error('save failed');
      }),
    ).rejects.toThrow('save failed');

    expect(isBusy()).toBe(false);
    expect(isReconfiguring()).toBe(false);
  });
});
