/**
 * Strict IPv4 and IPv6 classification for SSRF protection.
 *
 * Covers loopback, RFC1918 private, link-local / cloud metadata, CGNAT,
 * benchmarking, current network, multicast/reserved/broadcast, IPv6 ULA,
 * unspecified, Teredo/6to4/NAT64 special-purpose prefixes, and unwraps
 * IPv4-mapped / IPv4-compatible / IPv4-translated IPv6 notations so every
 * IPv4 rule applies consistently inside IPv6 literals.
 */

export interface IpBlockClassification {
  blocked: boolean;
  category?: string;
  canonicalIp: string;
}

export interface IsBlockedIpOptions {
  allowLoopback?: boolean;
}

function stripBracketsAndZone(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("[") && s.endsWith("]")) {
    s = s.slice(1, -1);
  }
  const zoneIdx = s.indexOf("%");
  if (zoneIdx !== -1) {
    s = s.slice(0, zoneIdx);
  }
  return s;
}

function parseIpv4NumberPart(part: string): number | null {
  if (part.length === 0) return null;

  let value: number;
  if (/^0[xX][0-9a-fA-F]+$/.test(part)) {
    value = Number.parseInt(part.slice(2), 16);
  } else if (/^0[0-7]+$/.test(part)) {
    value = Number.parseInt(part.slice(1), 8);
  } else if (/^(?:0|[1-9][0-9]*)$/.test(part)) {
    value = Number.parseInt(part, 10);
  } else {
    return null;
  }

  if (!Number.isFinite(value) || value < 0 || value > 0xffffffff) {
    return null;
  }
  return value;
}

/**
 * Parses standard dotted-decimal IPv4 as well as WHATWG shorthand/octal/hex/integer
 * IPv4 notations (e.g., `127.1`, `0177.0.0.1`, `2130706433`, `0x7f000001`).
 */
function parseIpv4ToUint32(input: string): number | null {
  if (!input || input.includes(":")) return null;

  const parts = input.split(".");
  if (parts.length > 1 && parts[parts.length - 1] === "") {
    parts.pop();
  }
  if (parts.length === 0 || parts.length > 4) {
    return null;
  }

  const nums: number[] = [];
  for (const part of parts) {
    const parsed = parseIpv4NumberPart(part);
    if (parsed === null) return null;
    nums.push(parsed);
  }

  for (let i = 0; i < nums.length - 1; i++) {
    if (nums[i] > 255) return null;
  }

  const last = nums[nums.length - 1];
  const lastLimit = 256 ** (5 - nums.length);
  if (last >= lastLimit) return null;

  let ipv4 = last;
  for (let i = 0; i < nums.length - 1; i++) {
    ipv4 += nums[i] * 256 ** (3 - i);
  }

  return ipv4 >>> 0;
}

function uint32ToIpv4(ip: number): string {
  return `${(ip >>> 24) & 0xff}.${(ip >>> 16) & 0xff}.${(ip >>> 8) & 0xff}.${ip & 0xff}`;
}

function parseStrictDottedDecimalIpv4(input: string): number | null {
  const parts = input.split(".");
  if (parts.length !== 4) return null;

  let value = 0;
  for (const part of parts) {
    if (!/^(?:0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const octet = Number.parseInt(part, 10);
    if (octet < 0 || octet > 255) return null;
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function parseIpv6Side(segments: string[]): number[] | null {
  const hextets: number[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.includes(".")) {
      // Embedded IPv4 is only valid as the final segment
      if (i !== segments.length - 1) return null;
      const ipv4 = parseStrictDottedDecimalIpv4(seg);
      if (ipv4 === null) return null;
      hextets.push((ipv4 >>> 16) & 0xffff);
      hextets.push(ipv4 & 0xffff);
    } else {
      if (!/^[0-9a-fA-F]{1,4}$/.test(seg)) return null;
      hextets.push(Number.parseInt(seg, 16));
    }
  }
  return hextets;
}

function parseIpv6ToHextets(input: string): number[] | null {
  if (!input.includes(":")) return null;

  const doubleColonParts = input.split("::");
  if (doubleColonParts.length > 2) return null;

  if (doubleColonParts.length === 1) {
    const rawSegments = doubleColonParts[0].split(":");
    const hextets = parseIpv6Side(rawSegments);
    if (!hextets || hextets.length !== 8) return null;
    return hextets;
  }

  const [leftRaw, rightRaw] = doubleColonParts;
  const leftSegments = leftRaw === "" ? [] : leftRaw.split(":");
  const rightSegments = rightRaw === "" ? [] : rightRaw.split(":");

  // Embedded IPv4 can only appear at the end of the address
  if (leftRaw.includes(".")) return null;

  const left = parseIpv6Side(leftSegments);
  const right = parseIpv6Side(rightSegments);
  if (!left || !right) return null;

  const missingZeros = 8 - (left.length + right.length);
  if (missingZeros < 1) return null;

  return [...left, ...new Array<number>(missingZeros).fill(0), ...right];
}

function formatCanonicalIpv6(h: number[]): string {
  // Find longest run of 0s (length >= 2) per RFC 5952
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;

  for (let i = 0; i < 8; i++) {
    if (h[i] === 0) {
      if (curStart === -1) {
        curStart = i;
        curLen = 1;
      } else {
        curLen++;
      }
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestLen < 2) {
    return h.map((w) => w.toString(16)).join(":");
  }

  const left = h
    .slice(0, bestStart)
    .map((w) => w.toString(16))
    .join(":");
  const right = h
    .slice(bestStart + bestLen)
    .map((w) => w.toString(16))
    .join(":");

  return `${left}::${right}`;
}

function classifyIpv4Uint32(ip: number): { blocked: boolean; category?: string } {
  const firstOctet = (ip >>> 24) & 0xff;
  const secondOctet = (ip >>> 16) & 0xff;

  // 127.0.0.0/8 - Loopback
  if (firstOctet === 127) {
    return { blocked: true, category: "loopback" };
  }

  // 0.0.0.0/8 - Current network
  if (firstOctet === 0) {
    return { blocked: true, category: "current_network" };
  }

  // 10.0.0.0/8 - RFC1918 private
  if (firstOctet === 10) {
    return { blocked: true, category: "private_rfc1918" };
  }

  // 172.16.0.0/12 - RFC1918 private
  if (firstOctet === 172 && secondOctet >= 16 && secondOctet <= 31) {
    return { blocked: true, category: "private_rfc1918" };
  }

  // 192.168.0.0/16 - RFC1918 private
  if (firstOctet === 192 && secondOctet === 168) {
    return { blocked: true, category: "private_rfc1918" };
  }

  // 169.254.0.0/16 - Link-local & cloud metadata (169.254.169.254)
  if (firstOctet === 169 && secondOctet === 254) {
    return { blocked: true, category: "link_local" };
  }

  // 100.64.0.0/10 - Shared Address Space / CGNAT (RFC 6598)
  if (firstOctet === 100 && secondOctet >= 64 && secondOctet <= 127) {
    return { blocked: true, category: "cgnat" };
  }

  // 198.18.0.0/15 - Benchmarking (RFC 2544)
  if (firstOctet === 198 && (secondOctet === 18 || secondOctet === 19)) {
    return { blocked: true, category: "benchmarking" };
  }

  // 224.0.0.0/4 - Multicast
  if (firstOctet >= 224 && firstOctet <= 239) {
    return { blocked: true, category: "multicast" };
  }

  // 255.255.255.255 - Limited broadcast
  if (ip === 0xffffffff) {
    return { blocked: true, category: "broadcast" };
  }

  // 240.0.0.0/4 - Reserved / Future use
  if (firstOctet >= 240) {
    return { blocked: true, category: "reserved" };
  }

  return { blocked: false };
}

function classifyIpv6Hextets(h: number[]): {
  blocked: boolean;
  category?: string;
  canonicalIp: string;
} {
  const top96AllZero =
    h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;

  // ::/128 - Unspecified
  if (top96AllZero && h[6] === 0 && h[7] === 0) {
    return { blocked: true, category: "unspecified", canonicalIp: "::" };
  }

  // ::1/128 - Loopback
  if (top96AllZero && h[6] === 0 && h[7] === 1) {
    return { blocked: true, category: "loopback", canonicalIp: "::1" };
  }

  // ::ffff:0:0/96 - IPv4-mapped IPv6
  const isIpv4Mapped =
    h[0] === 0 &&
    h[1] === 0 &&
    h[2] === 0 &&
    h[3] === 0 &&
    h[4] === 0 &&
    h[5] === 0xffff;

  // ::ffff:0:0:0/96 - IPv4-translated IPv6 (SIIT)
  const isIpv4Translated =
    h[0] === 0 &&
    h[1] === 0 &&
    h[2] === 0 &&
    h[3] === 0 &&
    h[4] === 0xffff &&
    h[5] === 0;

  // ::/96 (excluding :: and ::1) - IPv4-compatible IPv6
  const isIpv4Compatible = top96AllZero;

  if (isIpv4Mapped || isIpv4Translated || isIpv4Compatible) {
    const embeddedIpv4 = ((h[6] << 16) | h[7]) >>> 0;
    const ipv4Str = uint32ToIpv4(embeddedIpv4);
    const ipv4Class = classifyIpv4Uint32(embeddedIpv4);
    const canonicalIp = isIpv4Mapped
      ? `::ffff:${ipv4Str}`
      : isIpv4Translated
        ? `::ffff:0:${ipv4Str}`
        : `::${ipv4Str}`;
    return {
      blocked: ipv4Class.blocked,
      category: ipv4Class.category,
      canonicalIp,
    };
  }

  const canonicalIp = formatCanonicalIpv6(h);

  // fd00:ec2::254/128 - AWS EC2 IPv6 metadata endpoint
  if (
    h[0] === 0xfd00 &&
    h[1] === 0x0ec2 &&
    h[2] === 0 &&
    h[3] === 0 &&
    h[4] === 0 &&
    h[5] === 0 &&
    h[6] === 0 &&
    h[7] === 0x0254
  ) {
    return { blocked: true, category: "cloud_metadata", canonicalIp };
  }

  // fe80::/10 - Link-local unicast
  if ((h[0] & 0xffc0) === 0xfe80) {
    return { blocked: true, category: "link_local", canonicalIp };
  }

  // fec0::/10 - Deprecated site-local unicast
  if ((h[0] & 0xffc0) === 0xfec0) {
    return { blocked: true, category: "site_local_deprecated", canonicalIp };
  }

  // fc00::/7 - Unique Local Addresses (ULA)
  if ((h[0] & 0xfe00) === 0xfc00) {
    return { blocked: true, category: "unique_local", canonicalIp };
  }

  // ff00::/8 - Multicast
  if ((h[0] & 0xff00) === 0xff00) {
    return { blocked: true, category: "multicast", canonicalIp };
  }

  // 2001::/32 - Teredo tunneling
  if (h[0] === 0x2001 && h[1] === 0x0000) {
    return { blocked: true, category: "teredo", canonicalIp };
  }

  // 2002::/16 - 6to4 tunneling
  if (h[0] === 0x2002) {
    return { blocked: true, category: "6to4", canonicalIp };
  }

  // 64:ff9b::/96 - NAT64 well-known prefix
  if (
    h[0] === 0x0064 &&
    h[1] === 0xff9b &&
    h[2] === 0 &&
    h[3] === 0 &&
    h[4] === 0 &&
    h[5] === 0
  ) {
    return { blocked: true, category: "nat64", canonicalIp };
  }

  // 100::/64 - Discard-Only Address Block (RFC 6666)
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) {
    return { blocked: true, category: "discard_only", canonicalIp };
  }

  return { blocked: false, canonicalIp };
}

/**
 * Returns true if the IP (IPv4, IPv6, or unwrapped IPv4-in-IPv6) is a loopback address.
 */
export function isLoopbackIp(ip: string): boolean {
  const cleaned = stripBracketsAndZone(ip);
  if (!cleaned) return false;

  const ipv4 = parseIpv4ToUint32(cleaned);
  if (ipv4 !== null) {
    return classifyIpv4Uint32(ipv4).category === "loopback";
  }

  const ipv6 = parseIpv6ToHextets(cleaned);
  if (ipv6 !== null) {
    return classifyIpv6Hextets(ipv6).category === "loopback";
  }

  return false;
}

/**
 * Classifies an IPv4 or IPv6 literal against SSRF blocklists.
 * Fails closed (`blocked: true, category: "invalid_ip"`) if the input cannot be parsed.
 */
export function isBlockedIp(
  ip: string,
  options?: IsBlockedIpOptions
): IpBlockClassification {
  const cleaned = stripBracketsAndZone(ip);
  const allowLoopback = options?.allowLoopback === true;

  if (!cleaned) {
    return {
      blocked: true,
      category: "invalid_ip",
      canonicalIp: "",
    };
  }

  const ipv4 = parseIpv4ToUint32(cleaned);
  if (ipv4 !== null) {
    const canonicalIp = uint32ToIpv4(ipv4);
    const result = classifyIpv4Uint32(ipv4);
    if (result.blocked && result.category === "loopback" && allowLoopback) {
      return { blocked: false, category: "loopback", canonicalIp };
    }
    return {
      blocked: result.blocked,
      ...(result.category ? { category: result.category } : {}),
      canonicalIp,
    };
  }

  const ipv6 = parseIpv6ToHextets(cleaned);
  if (ipv6 !== null) {
    const result = classifyIpv6Hextets(ipv6);
    if (result.blocked && result.category === "loopback" && allowLoopback) {
      return {
        blocked: false,
        category: "loopback",
        canonicalIp: result.canonicalIp,
      };
    }
    return {
      blocked: result.blocked,
      ...(result.category ? { category: result.category } : {}),
      canonicalIp: result.canonicalIp,
    };
  }

  return {
    blocked: true,
    category: "invalid_ip",
    canonicalIp: cleaned,
  };
}
