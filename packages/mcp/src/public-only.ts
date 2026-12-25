import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const NOT_PUBLIC = new BlockList();
for (const [network, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  NOT_PUBLIC.addSubnet(network, bits, "ipv4");
}
for (const [network, bits] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  NOT_PUBLIC.addSubnet(network, bits, "ipv6");
}

/** IPv4 addresses written inside an IPv6 one. A block list would also match every plain IPv4 address against these. */
const embedsIpv4 = (address: string) => /^(::ffff:|64:ff9b::)/i.test(address);

type Lookup = (host: string) => Promise<{ address: string }[]>;

const resolve: Lookup = (host) => dnsLookup(host, { all: true });

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

async function requirePublic(url: URL, lookup: Lookup): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const kind = isIP(host);
  const addresses = kind
    ? [{ address: host }]
    : await lookup(host).catch(() => {
        throw new Error(`Cannot find the website ${host}.`);
      });
  for (const { address } of addresses) {
    const v6 = isIP(address) === 6;
    if (
      NOT_PUBLIC.check(address, v6 ? "ipv6" : "ipv4") ||
      (v6 && embedsIpv4(address))
    ) {
      throw new Error(
        `${host} is on a private or local network. oath_fetch only reaches public websites.`,
      );
    }
  }
}

/**
 * `fetch` that refuses private, local and cloud-metadata addresses, on the
 * first request and on every redirect. A name is looked up once to check it
 * and again to connect, so a website that answers the two differently could
 * still get through.
 */
export function publicOnly(
  inner: typeof fetch,
  lookup: Lookup = resolve,
): typeof fetch {
  return async (input, init) => {
    let request = new Request(input, init);
    for (let hops = 0; ; hops++) {
      await requirePublic(new URL(request.url), lookup);
      const response = await inner(request.clone(), { redirect: "manual" });
      const location = response.headers.get("location");
      if (!REDIRECTS.has(response.status) || !location) {
        Object.defineProperty(response, "url", { value: request.url });
        return response;
      }
      if (hops === MAX_REDIRECTS) {
        throw new Error(
          `${request.url} redirected more than ${MAX_REDIRECTS} times.`,
        );
      }
      request = new Request(new URL(location, request.url), {
        headers: request.headers,
        signal: request.signal,
      });
    }
  };
}
