import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { withIpv4Fallback } from './ipv4-fallback';
import type { Lookup } from './ipv4-fallback';

const HOST = 'fints.bank.example';
const ADDRESS = '192.0.2.1';

function failure(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

/** A resolver that fails with `anyFamily` unless asked for IPv4, which fails with `ipv4`. */
function resolver(anyFamily: string | null, ipv4: string | null = null): Mock<Lookup> {
  return vi.fn<Lookup>((_hostname, options, callback): void => {
    const code: string | null = options.family === 4 ? ipv4 : anyFamily;
    if (code === null) callback(null, ADDRESS, 4);
    else callback(failure(code));
  });
}

function resolve(lookup: Lookup, family?: number): Promise<unknown> {
  return new Promise<unknown>((done: (value: unknown) => void) => {
    lookup(HOST, family === undefined ? {} : { family }, (error, address): void =>
      done(error?.code ?? address),
    );
  });
}

describe('withIpv4Fallback', () => {
  it('uses IPv4 when the lookup fails temporarily, and keeps doing so', async () => {
    const inner: Mock<Lookup> = resolver('EAI_AGAIN');
    const lookup: Lookup = withIpv4Fallback(inner);

    expect(await resolve(lookup)).toBe(ADDRESS);
    expect(await resolve(lookup)).toBe(ADDRESS);
    expect(inner.mock.calls.map(([, options]) => options.family)).toEqual([undefined, 4, 4]);
  });

  it('reports the original failure when IPv4 fails too, and starts over next time', async () => {
    const inner: Mock<Lookup> = resolver('EAI_AGAIN', 'ENOTFOUND');
    const lookup: Lookup = withIpv4Fallback(inner);

    expect(await resolve(lookup)).toBe('EAI_AGAIN');
    await resolve(lookup);
    expect(inner).toHaveBeenCalledTimes(4);
  });

  it('leaves successes, other failures and an explicit family alone', async () => {
    const working: Mock<Lookup> = resolver(null);
    const unknownHost: Mock<Lookup> = resolver('ENOTFOUND');
    const ipv6Only: Mock<Lookup> = resolver('EAI_AGAIN');

    expect(await resolve(withIpv4Fallback(working))).toBe(ADDRESS);
    expect(await resolve(withIpv4Fallback(unknownHost))).toBe('ENOTFOUND');
    expect(await resolve(withIpv4Fallback(ipv6Only), 6)).toBe('EAI_AGAIN');
    for (const inner of [working, unknownHost, ipv6Only]) expect(inner).toHaveBeenCalledOnce();
  });
});
