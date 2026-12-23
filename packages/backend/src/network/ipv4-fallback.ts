import dns from 'node:dns';
import type { LookupAddress, LookupAllOptions, LookupOneOptions } from 'node:dns';
import { getLogger } from '../logging/logger';

/**
 * Some banks' name servers answer the IPv6 question for their FinTS host with an invalid empty
 * reply (Consorsbank, seen 2026-12-23). A validating resolver turns that into SERVFAIL, and musl
 * (the Alpine image) then fails the whole lookup with `EAI_AGAIN` although the IPv4 address is
 * known. `fetch` offers no lookup option without another dependency, so `dns.lookup` is wrapped.
 */

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address?: string | LookupAddress[],
  family?: number,
) => void;
type LookupOptions = LookupOneOptions | LookupAllOptions;
export type Lookup = (hostname: string, options: LookupOptions, callback: LookupCallback) => void;

const TEMPORARY_FAILURE = 'EAI_AGAIN';

function asksForAnyFamily(options: LookupOptions): boolean {
  return options.family === undefined || options.family === 0;
}

/** Repeats a lookup that failed temporarily for IPv4 only; the host then stays on IPv4. */
export function withIpv4Fallback(lookup: Lookup): Lookup {
  // The failing lookup takes 5 seconds, so it is not repeated for every connection.
  const ipv4Hosts: Set<string> = new Set<string>();
  const lookupIpv4: Lookup = (hostname, options, callback): void =>
    lookup(hostname, { ...options, family: 4 }, callback);

  return (hostname, options, callback): void => {
    if (!asksForAnyFamily(options)) {
      lookup(hostname, options, callback);
      return;
    }
    if (ipv4Hosts.has(hostname)) {
      lookupIpv4(hostname, options, (error, address, family): void => {
        if (error !== null) ipv4Hosts.delete(hostname);
        callback(error, address, family);
      });
      return;
    }
    lookup(hostname, options, (error, address, family): void => {
      if (error?.code !== TEMPORARY_FAILURE) {
        callback(error, address, family);
        return;
      }
      lookupIpv4(hostname, options, (ipv4Error, ipv4Address, ipv4Family): void => {
        if (ipv4Error !== null) {
          callback(error);
          return;
        }
        ipv4Hosts.add(hostname);
        getLogger().info({ hostname }, 'Host resolved over IPv4 only, its IPv6 lookup failed');
        callback(null, ipv4Address, ipv4Family);
      });
    });
  };
}

/** Wraps the process's `dns.lookup`, which `fetch` uses for every new connection. */
export function installIpv4Fallback(): void {
  const wrapped: Lookup = withIpv4Fallback(dns.lookup as unknown as Lookup);
  const replacement = (
    hostname: string,
    options: LookupOptions | number | LookupCallback,
    callback?: LookupCallback,
  ): void => {
    if (typeof options === 'function') wrapped(hostname, {}, options);
    else if (callback === undefined) throw new TypeError('dns.lookup needs a callback');
    else wrapped(hostname, typeof options === 'number' ? { family: options } : options, callback);
  };
  dns.lookup = Object.assign(replacement, {
    __promisify__: dns.lookup.__promisify__,
  }) as unknown as typeof dns.lookup;
}
