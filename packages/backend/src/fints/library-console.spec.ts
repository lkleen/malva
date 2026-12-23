/* eslint-disable no-console -- stands in for the library's own console output */
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { runLibraryCall } from './library-console';
import type { LibraryOutcome } from './library-console';

const warn: Mock = vi.fn();
const error: Mock = vi.fn();
// Before the first call: the wrapper keeps the methods it finds then.
console.warn = warn;
console.error = error;

function later(): Promise<void> {
  return new Promise<void>((resolve: () => void) => setTimeout(resolve, 5));
}

describe('runLibraryCall', () => {
  it('reports a complaint without printing it', async () => {
    const outcome: LibraryOutcome<string> = await runLibraryCall(async (): Promise<string> => {
      await later();
      console.warn('CAMT parsing failed:', 'canary');
      return 'empty';
    });

    expect(outcome).toEqual({ status: 'returned', value: 'empty', complained: true });
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps concurrent calls and other output apart', async () => {
    const [loud, quiet]: LibraryOutcome<void>[] = await Promise.all([
      runLibraryCall(async (): Promise<void> => {
        console.error('canary');
        await later();
      }),
      runLibraryCall(later),
    ]);
    warn.mockClear();
    console.warn('from elsewhere');

    expect(loud?.complained).toBe(true);
    expect(quiet?.complained).toBe(false);
    expect(warn).toHaveBeenCalledExactlyOnceWith('from elsewhere');
  });

  it("keeps the real library from printing a bank's undecodable answer", async () => {
    const { HttpClient, Message } = await import('lib-fints');
    vi.spyOn(Message, 'decode').mockImplementation((): never => {
      throw new Error('broken');
    });
    vi.stubGlobal('fetch', async () => new Response(btoa('HNHBK:1:3+canary')));
    const message: InstanceType<typeof Message> = {
      encode: (): string => '',
    } as unknown as InstanceType<typeof Message>;
    error.mockClear();

    const outcome: LibraryOutcome<unknown> = await runLibraryCall(() =>
      new HttpClient('https://bank.example').sendMessage(message as never),
    );

    expect(outcome).toMatchObject({ status: 'threw', complained: true });
    expect(error).not.toHaveBeenCalled();
  });
});
