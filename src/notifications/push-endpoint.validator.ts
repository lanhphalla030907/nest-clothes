import { Inject, Injectable, Optional } from '@nestjs/common';
import { lookup as dnsLookup } from 'node:dns/promises';
import { Agent } from 'node:https';
import { BlockList, isIP } from 'node:net';

/**
 * SSRF protection for Web Push subscription endpoints.
 *
 * A browser-generated push endpoint is an opaque URL hosted by the browser
 * vendor's push service. Treating it as an arbitrary outbound URL lets an
 * authenticated user turn the delivery worker into a blind SSRF primitive, so
 * this module:
 *
 *  1. Allows only HTTPS URLs on the standard HTTPS port.
 *  2. Rejects credentials, fragments, IP literals, private/local hostnames,
 *     and malformed URLs.
 *  3. Allows only the verified hostnames used by browser push services.
 *  4. Canonicalises the URL with WHATWG `URL` and returns that canonical form,
 *     so the legacy parser inside `web-push` cannot disagree with validation.
 *  5. Re-checks DNS at delivery time and, through a validating `https.Agent`
 *     lookup hook, at connection time.
 *
 * Error messages never include the endpoint or a resolved address.
 */

export const PUSH_DNS_RESOLVER = 'PUSH_DNS_RESOLVER';

export interface PushDnsAddress {
  address: string;
  family: number;
}

export type PushDnsResolver = (
  hostname: string,
  options?: { family?: number; hints?: number },
) => Promise<PushDnsAddress[]>;

export const defaultPushDnsResolver: PushDnsResolver = async (
  hostname,
  options,
) => {
  const addresses = await dnsLookup(hostname, { ...options, all: true });
  return addresses as PushDnsAddress[];
};

export type PushEndpointErrorCode =
  | 'INVALID_URL'
  | 'UNSUPPORTED_SCHEME'
  | 'UNEXPECTED_PORT'
  | 'URL_CREDENTIALS'
  | 'URL_FRAGMENT'
  | 'EMPTY_PATH'
  | 'IP_LITERAL'
  | 'MALFORMED_HOSTNAME'
  | 'TRAILING_DOT'
  | 'DISALLOWED_HOSTNAME'
  | 'UNAPPROVED_HOST'
  | 'DNS_RESOLUTION_FAILED'
  | 'DNS_NO_ADDRESSES'
  | 'DNS_PRIVATE_ADDRESS';

/**
 * Validation failure. `code` is for internal classification only; API callers
 * receive a generic 400 and delivery jobs store a generic error message.
 */
export class PushEndpointError extends Error {
  constructor(readonly code: PushEndpointErrorCode) {
    super('Push subscription endpoint failed security validation');
    this.name = 'PushEndpointError';
  }
}

export interface ValidatedPushEndpoint {
  /** Canonical WHATWG URL, safe to hand to the push library. */
  endpoint: string;
  hostname: string;
}

/**
 * Exact hostnames used by browser push services.
 *
 * Verified against the installed `web-push` README and provider behaviour:
 *  - `fcm.googleapis.com` — Chrome, Edge (Chromium), Opera, Brave, Samsung.
 *  - `updates.push.services.mozilla.com` — Firefox / Mozilla Autopush.
 *  - `android.googleapis.com` — legacy Chrome GCM subscriptions.
 */
export const APPROVED_PUSH_HOSTS: readonly string[] = Object.freeze([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'android.googleapis.com',
]);

/**
 * Provider-owned zones whose subdomains are legitimate push endpoints.
 *
 *  - `push.apple.com` — Apple asks servers to accept subdomains of
 *    `push.apple.com`; browser endpoints use e.g. `web.push.apple.com`.
 *  - `notify.windows.com` — Microsoft documents the channel URI domain as
 *    `notify.windows.com` and states the subdomain may change, e.g.
 *    `wns2-xxxx.notify.windows.com` or `cloud.notify.windows.com`.
 *
 * Matching is a dot-boundary suffix check, never a substring check, and the
 * apex is not accepted because browser endpoints are subdomains.
 */
export const APPROVED_PUSH_SUBDOMAIN_ZONES: readonly string[] = Object.freeze([
  'push.apple.com',
  'notify.windows.com',
]);

const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/;

const DISALLOWED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain']);

const DISALLOWED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.lan',
];

/**
 * Address ranges that must never be reached by the push worker.
 *
 * Separate IPv4 and IPv6 `BlockList` instances are required because Node's
 * `BlockList.check(ipv4, 'ipv4')` maps IPv4 addresses to `::ffff:0:0/96` when
 * checking a list that contains IPv6 rules, which would block all public IPv4
 * destinations if `::ffff:0:0/96` lived in the same list.
 *
 * Covers loopback, private, link-local, carrier-grade NAT, documentation,
 * benchmarking, multicast, reserved, and transition/tunnel IPv6 ranges.
 */
const createDisallowedIpv4List = (): BlockList => {
  const blockList = new BlockList();

  blockList.addSubnet('0.0.0.0', 8, 'ipv4');
  blockList.addSubnet('10.0.0.0', 8, 'ipv4');
  blockList.addSubnet('100.64.0.0', 10, 'ipv4');
  blockList.addSubnet('127.0.0.0', 8, 'ipv4');
  blockList.addSubnet('169.254.0.0', 16, 'ipv4');
  blockList.addSubnet('172.16.0.0', 12, 'ipv4');
  blockList.addSubnet('192.0.0.0', 24, 'ipv4');
  blockList.addSubnet('192.0.2.0', 24, 'ipv4');
  blockList.addSubnet('192.88.99.0', 24, 'ipv4');
  blockList.addSubnet('192.168.0.0', 16, 'ipv4');
  blockList.addSubnet('198.18.0.0', 15, 'ipv4');
  blockList.addSubnet('198.51.100.0', 24, 'ipv4');
  blockList.addSubnet('203.0.113.0', 24, 'ipv4');
  blockList.addSubnet('224.0.0.0', 4, 'ipv4');
  blockList.addSubnet('240.0.0.0', 4, 'ipv4');

  return blockList;
};

const createDisallowedIpv6List = (): BlockList => {
  const blockList = new BlockList();

  blockList.addSubnet('::', 96, 'ipv6'); // unspecified + IPv4-compatible
  blockList.addSubnet('::ffff:0:0', 96, 'ipv6'); // IPv4-mapped
  blockList.addSubnet('::ffff:0:0:0', 96, 'ipv6'); // IPv4-translated (RFC 2765)
  blockList.addSubnet('64:ff9b::', 96, 'ipv6'); // NAT64
  blockList.addSubnet('64:ff9b:1::', 48, 'ipv6'); // local-use NAT64
  blockList.addSubnet('100::', 64, 'ipv6'); // discard-only
  blockList.addSubnet('2001::', 32, 'ipv6'); // Teredo
  blockList.addSubnet('2001:2::', 48, 'ipv6'); // benchmarking
  blockList.addSubnet('2001:10::', 28, 'ipv6'); // ORCHID
  blockList.addSubnet('2001:20::', 28, 'ipv6'); // ORCHIDv2
  blockList.addSubnet('2001:db8::', 32, 'ipv6'); // documentation
  blockList.addSubnet('2002::', 16, 'ipv6'); // 6to4
  blockList.addSubnet('3fff::', 20, 'ipv6'); // documentation (RFC 9637)
  blockList.addSubnet('fc00::', 7, 'ipv6'); // unique local
  blockList.addSubnet('fe80::', 10, 'ipv6'); // link-local
  blockList.addSubnet('fec0::', 10, 'ipv6'); // deprecated site-local
  blockList.addSubnet('ff00::', 8, 'ipv6'); // multicast

  return blockList;
};

const DISALLOWED_IPV4_ADDRESSES = createDisallowedIpv4List();
const DISALLOWED_IPV6_ADDRESSES = createDisallowedIpv6List();

/**
 * Returns true when an address is not a public unicast destination. Unknown
 * input is treated as disallowed so a parser surprise cannot become a bypass.
 */
export const isDisallowedIpAddress = (address: string): boolean => {
  if (address.includes('%')) return true;

  const family = isIP(address);
  if (family === 4) return DISALLOWED_IPV4_ADDRESSES.check(address, 'ipv4');
  if (family === 6) return DISALLOWED_IPV6_ADDRESSES.check(address, 'ipv6');
  return true;
};

const stripIpv6Brackets = (hostname: string): string =>
  hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;

const isDisallowedHostname = (hostname: string): boolean => {
  if (DISALLOWED_HOSTNAMES.has(hostname)) return true;
  return DISALLOWED_HOST_SUFFIXES.some((suffix) =>
    hostname.endsWith(suffix),
  );
};

const isApprovedPushHostname = (hostname: string): boolean => {
  if (APPROVED_PUSH_HOSTS.includes(hostname)) return true;

  return APPROVED_PUSH_SUBDOMAIN_ZONES.some(
    (zone) =>
      hostname.endsWith(`.${zone}`) && hostname.length > zone.length + 1,
  );
};

const hasControlCharacter = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

/**
 * Validates a browser push endpoint and returns its canonical form.
 *
 * Throws `PushEndpointError` with a generic message; callers must not expose
 * the validation code or the endpoint to API clients.
 */
export const validatePushEndpoint = (
  rawEndpoint: string,
): ValidatedPushEndpoint => {
  if (typeof rawEndpoint !== 'string') {
    throw new PushEndpointError('INVALID_URL');
  }

  // Reject ASCII control characters before WHATWG URL can silently strip tabs/newlines.
  if (hasControlCharacter(rawEndpoint)) {
    throw new PushEndpointError('INVALID_URL');
  }

  const trimmed = rawEndpoint.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) {
    throw new PushEndpointError('INVALID_URL');
  }

  // Reject any `@` inside the authority even when username/password are empty
  // (e.g. `https://@host/...`), before WHATWG URL strips the empty userinfo.
  const schemeSep = trimmed.indexOf('://');
  if (schemeSep !== -1) {
    const afterScheme = trimmed.slice(schemeSep + 3);
    const authorityEnd = afterScheme.search(/[/?#\\]/);
    const authority =
      authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
    if (authority.includes('@')) {
      throw new PushEndpointError('URL_CREDENTIALS');
    }
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new PushEndpointError('INVALID_URL');
  }

  if (url.protocol !== 'https:') {
    throw new PushEndpointError('UNSUPPORTED_SCHEME');
  }
  if (url.username !== '' || url.password !== '') {
    throw new PushEndpointError('URL_CREDENTIALS');
  }
  if (url.port !== '' && url.port !== '443') {
    throw new PushEndpointError('UNEXPECTED_PORT');
  }
  if (url.hash !== '') {
    throw new PushEndpointError('URL_FRAGMENT');
  }

  const hostname = url.hostname;
  if (hostname.length === 0) {
    throw new PushEndpointError('INVALID_URL');
  }
  if (hostname.endsWith('.')) {
    throw new PushEndpointError('TRAILING_DOT');
  }

  if (isIP(stripIpv6Brackets(hostname)) !== 0) {
    throw new PushEndpointError('IP_LITERAL');
  }
  if (hostname.includes(':') || !HOSTNAME_PATTERN.test(hostname)) {
    throw new PushEndpointError('MALFORMED_HOSTNAME');
  }
  if (isDisallowedHostname(hostname)) {
    throw new PushEndpointError('DISALLOWED_HOSTNAME');
  }
  if (!isApprovedPushHostname(hostname)) {
    throw new PushEndpointError('UNAPPROVED_HOST');
  }
  if (url.pathname === '/' && url.search === '') {
    throw new PushEndpointError('EMPTY_PATH');
  }

  // Canonicalise so the legacy `url.parse` inside web-push sees the same
  // origin/path that was validated here.
  const endpoint = url.toString();
  if (endpoint.length > 2048) {
    throw new PushEndpointError('INVALID_URL');
  }

  return { endpoint, hostname };
};

/**
 * Injectable validator used by registration and delivery.
 *
 * The DNS resolver is injectable for tests; production uses the Node resolver
 * and checks every returned address before any connection is attempted.
 */
@Injectable()
export class PushEndpointValidator {
  constructor(
    @Optional()
    @Inject(PUSH_DNS_RESOLVER)
    private readonly resolveAll: PushDnsResolver = defaultPushDnsResolver,
  ) {}

  validate(endpoint: string): ValidatedPushEndpoint {
    return validatePushEndpoint(endpoint);
  }

  /**
   * Resolves `hostname` and rejects the endpoint if any answer is non-public.
   * DNS failures are surfaced as retryable validation errors.
   */
  async assertPublicResolution(hostname: string): Promise<void> {
    let addresses: PushDnsAddress[];
    try {
      addresses = await this.resolveAll(hostname);
    } catch {
      throw new PushEndpointError('DNS_RESOLUTION_FAILED');
    }

    if (addresses.length === 0) {
      throw new PushEndpointError('DNS_NO_ADDRESSES');
    }

    for (const { address } of addresses) {
      if (isDisallowedIpAddress(address)) {
        throw new PushEndpointError('DNS_PRIVATE_ADDRESS');
      }
    }
  }

  /**
   * Creates an HTTPS agent whose `lookup` hook validates the address that the
   * socket will actually connect to. Disabling `keepAlive` and TLS session
   * caching guarantees every outbound request establishes a fresh connection
   * through `safeLookup`, preventing pooled-socket reuse across DNS changes.
   */
  createSafeAgent(): Agent {
    return new Agent({
      keepAlive: false,
      maxCachedSessions: 0,
      lookup: (hostname, options, callback) => {
        void this.safeLookup(hostname, options, callback);
      },
    });
  }

  private async safeLookup(
    hostname: string,
    options: {
      family?: number | 'IPv4' | 'IPv6';
      hints?: number;
      all?: boolean;
    },
    callback: (
      error: NodeJS.ErrnoException | null,
      address: string | PushDnsAddress[],
      family?: number,
    ) => void,
  ): Promise<void> {
    const normalizedHost = stripIpv6Brackets(hostname).toLowerCase();
    if (isIP(normalizedHost) !== 0) {
      callback(new PushEndpointError('IP_LITERAL'), '', 0);
      return;
    }
    if (
      isDisallowedHostname(normalizedHost) ||
      !isApprovedPushHostname(normalizedHost)
    ) {
      callback(new PushEndpointError('UNAPPROVED_HOST'), '', 0);
      return;
    }

    let addresses: PushDnsAddress[];
    try {
      addresses = await this.resolveAll(normalizedHost, {
        family: typeof options.family === 'number' ? options.family : undefined,
        hints: options.hints,
      });
    } catch {
      callback(new PushEndpointError('DNS_RESOLUTION_FAILED'), '', 0);
      return;
    }

    if (addresses.length === 0) {
      callback(new PushEndpointError('DNS_NO_ADDRESSES'), '', 0);
      return;
    }

    for (const { address } of addresses) {
      if (isDisallowedIpAddress(address)) {
        callback(new PushEndpointError('DNS_PRIVATE_ADDRESS'), '', 0);
        return;
      }
    }

    if (options.all === true) {
      callback(null, addresses);
      return;
    }

    callback(null, addresses[0].address, addresses[0].family);
  }
}
