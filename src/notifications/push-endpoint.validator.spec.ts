import { type Agent, request as httpsRequest } from 'node:https';
import { Duplex } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PushEndpointError,
  PushEndpointValidator,
  isDisallowedIpAddress,
  validatePushEndpoint,
} from './push-endpoint.validator.js';

describe('validatePushEndpoint', () => {
  describe('valid browser push endpoints', () => {
    it.each([
      [
        'FCM (Chrome / Edge / Opera / Brave / Samsung)',
        'https://fcm.googleapis.com/fcm/send/d61c5u920dw:APA91bEmnw8utjDYCqSRplFMVCzQMg9e5XxpYajvh37mv2QIlISdasBFLbFca9ZZ4',
        'https://fcm.googleapis.com/fcm/send/d61c5u920dw:APA91bEmnw8utjDYCqSRplFMVCzQMg9e5XxpYajvh37mv2QIlISdasBFLbFca9ZZ4',
      ],
      [
        'FCM Web Push endpoint',
        'https://fcm.googleapis.com/wp/d61c5u920dw:APA91bTestToken',
        'https://fcm.googleapis.com/wp/d61c5u920dw:APA91bTestToken',
      ],
      [
        'Mozilla Autopush (Firefox)',
        'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABlTestToken_123',
        'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABlTestToken_123',
      ],
      [
        'Apple Web Push (Safari)',
        'https://web.push.apple.com/QBT1234567890abcdef',
        'https://web.push.apple.com/QBT1234567890abcdef',
      ],
      [
        'Apple Web Push regional subdomain',
        'https://us-east.push.apple.com/QBT1234567890abcdef',
        'https://us-east.push.apple.com/QBT1234567890abcdef',
      ],
      [
        'Windows Push Notification Services (WNS)',
        'https://wns2-bn2p.notify.windows.com/w/?token=BQYAAABtest123',
        'https://wns2-bn2p.notify.windows.com/w/?token=BQYAAABtest123',
      ],
      [
        'Windows WNS cloud subdomain',
        'https://cloud.notify.windows.com/w/?token=abc123',
        'https://cloud.notify.windows.com/w/?token=abc123',
      ],
      [
        'Legacy Chrome GCM',
        'https://android.googleapis.com/gcm/send/APA91bLegacyToken',
        'https://android.googleapis.com/gcm/send/APA91bLegacyToken',
      ],
      [
        'Explicit standard HTTPS port 443 is canonicalised',
        'https://FCM.GOOGLEAPIS.COM:443/fcm/send/token-123',
        'https://fcm.googleapis.com/fcm/send/token-123',
      ],
    ])('accepts %s', (_label, input, expectedCanonical) => {
      const result = validatePushEndpoint(input);
      expect(result.endpoint).toBe(expectedCanonical);
    });
  });

  describe('invalid endpoints', () => {
    it.each([
      ['HTTP scheme', 'http://fcm.googleapis.com/fcm/send/token-123'],
      ['FTP scheme', 'ftp://fcm.googleapis.com/fcm/send/token-123'],
      ['WebSocket scheme', 'ws://fcm.googleapis.com/fcm/send/token-123'],
      ['File scheme', 'file:///etc/passwd'],
      ['JavaScript scheme', 'javascript:alert(1)'],
      ['localhost', 'https://localhost/push/1'],
      ['localhost.localdomain', 'https://localhost.localdomain/push/1'],
      ['subdomain of .localhost', 'https://evil.localhost/push/1'],
      ['.internal hostname', 'https://metadata.google.internal/computeMetadata/v1/'],
      ['.local hostname', 'https://printer.local/push'],
      ['127.0.0.1 loopback', 'https://127.0.0.1/push/1'],
      ['127.0.0.1 with port 443', 'https://127.0.0.1:443/push/1'],
      ['IPv6 loopback [::1]', 'https://[::1]/push/1'],
      ['IPv4 private 10.0.0.0/8', 'https://10.0.0.1/push/1'],
      ['IPv4 private 172.16.0.0/12', 'https://172.16.5.4/push/1'],
      ['IPv4 private 192.168.0.0/16', 'https://192.168.1.10/push/1'],
      ['IPv4 CGNAT 100.64.0.0/10', 'https://100.64.0.1/push/1'],
      ['IPv4 link-local / cloud metadata', 'https://169.254.169.254/latest/meta-data/'],
      ['IPv6 link-local', 'https://[fe80::1]/push/1'],
      ['IPv6 link-local with zone id', 'https://[fe80::1%25eth0]/push/1'],
      ['IPv4 decimal literal', 'https://2130706433/push/1'],
      ['IPv4 hex literal', 'https://0x7f000001/push/1'],
      ['IPv4 octal literal', 'https://0177.0.0.1/push/1'],
      ['IPv4 shorthand literal', 'https://127.1/push/1'],
      ['Public IPv4 literal', 'https://8.8.8.8/push/1'],
      ['Public IPv6 literal', 'https://[2001:4860:4860::8888]/push/1'],
      ['IPv4-mapped IPv6 literal', 'https://[::ffff:127.0.0.1]/push/1'],
      ['URL with username and password', 'https://user:pass@fcm.googleapis.com/fcm/send/1'],
      ['URL with username only', 'https://user@fcm.googleapis.com/fcm/send/1'],
      ['URL with empty credentials @', 'https://@fcm.googleapis.com/fcm/send/1'],
      ['URL with empty colon credentials :@', 'https://:@fcm.googleapis.com/fcm/send/1'],
      ['Unexpected port 8443', 'https://fcm.googleapis.com:8443/fcm/send/1'],
      ['Unexpected port 80', 'https://fcm.googleapis.com:80/fcm/send/1'],
      ['Unexpected port 6379', 'https://fcm.googleapis.com:6379/fcm/send/1'],
      ['Empty string', ''],
      ['Whitespace only', '   '],
      ['Malformed URL', 'not-a-url'],
      ['URL with embedded newline', 'https://fcm.googleapis.com\n/fcm/send/1'],
      ['URL with embedded tab', 'https://fcm.googleapis.com\t/fcm/send/1'],
      ['URL with fragment', 'https://fcm.googleapis.com/fcm/send/1#frag'],
      ['Empty root path', 'https://fcm.googleapis.com/'],
      ['Trailing dot hostname', 'https://fcm.googleapis.com./fcm/send/1'],
      ['Oversized URL > 2048 chars', `https://fcm.googleapis.com/fcm/send/${'a'.repeat(2048)}`],
      ['Unapproved public HTTPS domain', 'https://example.com/push/1'],
      ['Parent domain googleapis.com', 'https://googleapis.com/fcm/send/1'],
      ['Apex push.apple.com', 'https://push.apple.com/QBT123'],
      ['Apex notify.windows.com', 'https://notify.windows.com/w/?token=1'],
      ['Suffix spoofing on FCM', 'https://fcm.googleapis.com.evil.com/fcm/send/1'],
      ['Prefix spoofing on FCM', 'https://evilfcm.googleapis.com/fcm/send/1'],
      ['Subdomain spoofing on FCM', 'https://sub.fcm.googleapis.com/fcm/send/1'],
      ['Suffix spoofing on Mozilla', 'https://updates.push.services.mozilla.com.attacker.test/wpush/v2/1'],
      ['Prefix spoofing on Apple zone', 'https://evilpush.apple.com/QBT123'],
      ['Suffix spoofing on Apple zone', 'https://web.push.apple.com.evil.com/QBT123'],
      ['Prefix spoofing on Windows zone', 'https://evilnotify.windows.com/w/?token=1'],
      ['Suffix spoofing on Windows zone', 'https://wns2.notify.windows.com.evil.com/w/?token=1'],
      ['Userinfo spoofing with approved host', 'https://fcm.googleapis.com@evil.com/fcm/send/1'],
    ])('rejects %s without leaking details', (_label, input) => {
      let caught: unknown;
      try {
        validatePushEndpoint(input);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(PushEndpointError);
      expect((caught as Error).message).toBe(
        'Push subscription endpoint failed security validation',
      );
    });
  });
});

describe('isDisallowedIpAddress', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:0:127.0.0.1',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'fe80::1%eth0',
    'fec0::1',
    'ff02::1',
    'not-an-ip',
  ])('blocks non-public address %s', (address) => {
    expect(isDisallowedIpAddress(address)).toBe(true);
  });

  it.each([
    '142.250.190.78',
    '34.120.0.1',
    '17.57.144.1',
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
  ])('allows public unicast address %s', (address) => {
    expect(isDisallowedIpAddress(address)).toBe(false);
  });
});

describe('PushEndpointValidator DNS and safe agent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows resolution when all returned addresses are public', async () => {
    const resolver = vi.fn().mockResolvedValue([
      { address: '142.250.190.78', family: 4 },
      { address: '2607:f8b0:4005:80b::200a', family: 6 },
    ]);
    const validator = new PushEndpointValidator(resolver);

    await expect(
      validator.assertPublicResolution('fcm.googleapis.com'),
    ).resolves.toBeUndefined();
    expect(resolver).toHaveBeenCalledWith('fcm.googleapis.com');
  });

  it('rejects if any resolved address is private or reserved', async () => {
    const resolver = vi.fn().mockResolvedValue([
      { address: '142.250.190.78', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);
    const validator = new PushEndpointValidator(resolver);

    await expect(
      validator.assertPublicResolution('fcm.googleapis.com'),
    ).rejects.toMatchObject({ code: 'DNS_PRIVATE_ADDRESS' });
  });

  it('rejects empty DNS answer sets', async () => {
    const resolver = vi.fn().mockResolvedValue([]);
    const validator = new PushEndpointValidator(resolver);

    await expect(
      validator.assertPublicResolution('fcm.googleapis.com'),
    ).rejects.toMatchObject({ code: 'DNS_NO_ADDRESSES' });
  });

  it('safeAgent lookup blocks private IPs and unapproved hosts at connection time', async () => {
    const resolver = vi.fn().mockResolvedValue([
      { address: '169.254.169.254', family: 4 },
    ]);
    const validator = new PushEndpointValidator(resolver);
    const agent = validator.createSafeAgent();

    const lookup = agent.options.lookup as (
      hostname: string,
      options: { all?: boolean },
      cb: (err: Error | null, addr: unknown, family?: number) => void,
    ) => void;

    const privateErr = await new Promise<Error | null>((resolve) => {
      lookup('fcm.googleapis.com', { all: true }, (err) => resolve(err));
    });
    expect(privateErr).toBeInstanceOf(PushEndpointError);
    expect((privateErr as PushEndpointError).code).toBe('DNS_PRIVATE_ADDRESS');

    const unapprovedErr = await new Promise<Error | null>((resolve) => {
      lookup('evil.example.com', { all: true }, (err) => resolve(err));
    });
    expect(unapprovedErr).toBeInstanceOf(PushEndpointError);
    expect((unapprovedErr as PushEndpointError).code).toBe('UNAPPROVED_HOST');
    agent.destroy();
  });

  it('safeAgent lookup passes validated public addresses through', async () => {
    const resolver = vi.fn().mockResolvedValue([
      { address: '142.250.190.78', family: 4 },
    ]);
    const validator = new PushEndpointValidator(resolver);
    const agent = validator.createSafeAgent();

    const lookup = agent.options.lookup as (
      hostname: string,
      options: { all?: boolean },
      cb: (err: Error | null, addr: unknown, family?: number) => void,
    ) => void;

    const single = await new Promise<{ err: Error | null; addr: unknown; family?: number }>(
      (resolve) => {
        lookup('fcm.googleapis.com', { all: false }, (err, addr, family) =>
          resolve({ err, addr, family }),
        );
      },
    );
    expect(single).toEqual({ err: null, addr: '142.250.190.78', family: 4 });

    const all = await new Promise<{ err: Error | null; addr: unknown }>(
      (resolve) => {
        lookup('fcm.googleapis.com', { all: true }, (err, addr) =>
          resolve({ err, addr }),
        );
      },
    );
    expect(all).toEqual({
      err: null,
      addr: [{ address: '142.250.190.78', family: 4 }],
    });
    agent.destroy();
  });

  it('https.request using safeAgent aborts before connecting when DNS rebinds to private IP', async () => {
    const resolver = vi.fn().mockResolvedValue([
      { address: '127.0.0.1', family: 4 },
    ]);
    const validator = new PushEndpointValidator(resolver);
    const agent = validator.createSafeAgent();

    const err = await new Promise<Error>((resolve, reject) => {
      const req = httpsRequest(
        {
          hostname: 'fcm.googleapis.com',
          port: 443,
          path: '/fcm/send/test',
          method: 'POST',
          agent,
        },
        () => reject(new Error('Should never receive a response')),
      );
      req.on('error', resolve);
      req.end();
    });

    expect(err).toBeInstanceOf(PushEndpointError);
    expect((err as PushEndpointError).code).toBe('DNS_PRIVATE_ADDRESS');
    expect(resolver).toHaveBeenCalledTimes(1);
    agent.destroy();
  });

  it('disables keepAlive and TLS session caching on createSafeAgent()', () => {
    const validator = new PushEndpointValidator(vi.fn());
    const agent = validator.createSafeAgent();

    expect(agent.keepAlive).toBe(false);
    expect(agent.maxCachedSessions).toBe(0);
    agent.destroy();
  });

  describe('per-connection DNS validation across repeated requests', () => {
    const attachInMemoryHttp200Transport = (agent: Agent) => {
      let connectionsAttempted = 0;

      // Replace only the low-level stream creation so Node's real https.Agent
      // pooling/freeSockets/lookup lifecycle runs end-to-end without touching
      // the external network, while still invoking `options.lookup` (`safeLookup`).
      (
        agent as unknown as {
          createConnection: (
            options: {
              hostname: string;
              lookup: (
                hostname: string,
                opts: { all?: boolean },
                cb: (err: Error | null, addrs: unknown) => void,
              ) => void;
            },
          ) => Duplex;
        }
      ).createConnection = (options) => {
        const socket = new Duplex({
          read() {},
          write(_chunk, _encoding, callback) {
            callback();
            socket.push(
              'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok',
            );
          },
        }) as Duplex & {
          setTimeout: () => void;
          setKeepAlive: () => void;
          setNoDelay: () => void;
          unref: () => void;
          ref: () => void;
        };
        socket.setTimeout = () => {};
        socket.setKeepAlive = () => {};
        socket.setNoDelay = () => {};
        socket.unref = () => {};
        socket.ref = () => {};

        options.lookup(options.hostname, { all: true }, (err) => {
          if (err) {
            process.nextTick(() => socket.destroy(err));
            return;
          }
          connectionsAttempted += 1;
          process.nextTick(() => socket.emit('connect'));
        });

        return socket;
      };

      return { getConnectionsAttempted: () => connectionsAttempted };
    };

    const sendHttpsPost = (agent: Agent, path: string) =>
      new Promise<{ statusCode: number | undefined; body: string }>(
        (resolve, reject) => {
          const req = httpsRequest(
            {
              hostname: 'fcm.googleapis.com',
              port: 443,
              path,
              method: 'POST',
              agent,
            },
            (res) => {
              let body = '';
              res.on('data', (chunk) => {
                body += chunk;
              });
              res.on('end', () => {
                resolve({ statusCode: res.statusCode, body });
              });
            },
          );
          req.on('error', reject);
          req.end('payload');
        },
      );

    it('invokes safeLookup on every repeated request using the same Agent', async () => {
      const resolver = vi.fn().mockResolvedValue([
        { address: '142.250.190.78', family: 4 },
      ]);
      const validator = new PushEndpointValidator(resolver);
      const agent = validator.createSafeAgent();
      const transport = attachInMemoryHttp200Transport(agent);

      const res1 = await sendHttpsPost(agent, '/fcm/send/1');
      expect(res1).toEqual({ statusCode: 200, body: 'ok' });
      expect(Object.keys(agent.freeSockets)).toHaveLength(0);

      const res2 = await sendHttpsPost(agent, '/fcm/send/2');
      expect(res2).toEqual({ statusCode: 200, body: 'ok' });
      expect(Object.keys(agent.freeSockets)).toHaveLength(0);

      expect(resolver).toHaveBeenCalledTimes(2);
      expect(transport.getConnectionsAttempted()).toBe(2);
      agent.destroy();
    });

    it('rejects second request when DNS changes from public IP to private IP on the same Agent', async () => {
      const resolver = vi
        .fn()
        .mockResolvedValueOnce([{ address: '142.250.190.78', family: 4 }])
        .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }]);

      const validator = new PushEndpointValidator(resolver);
      const agent = validator.createSafeAgent();
      const transport = attachInMemoryHttp200Transport(agent);

      const res1 = await sendHttpsPost(agent, '/fcm/send/1');
      expect(res1).toEqual({ statusCode: 200, body: 'ok' });
      expect(transport.getConnectionsAttempted()).toBe(1);

      let err: unknown;
      try {
        await sendHttpsPost(agent, '/fcm/send/2');
      } catch (caught) {
        err = caught;
      }

      expect(err).toBeInstanceOf(PushEndpointError);
      expect((err as PushEndpointError).code).toBe('DNS_PRIVATE_ADDRESS');
      expect(resolver).toHaveBeenCalledTimes(2);
      expect(transport.getConnectionsAttempted()).toBe(1);
      agent.destroy();
    });
  });
});
