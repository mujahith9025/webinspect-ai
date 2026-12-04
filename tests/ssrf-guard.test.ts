import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  assertUrlSafeForBrowserSubrequest,
  guardTargetUrl,
  normalizeAndValidateUrlSyntax,
  pinnedFetch,
} from "@/features/crawler/guard";
import { isBlockedIp, isLoopbackIp } from "@/features/crawler/ip-ranges";
import type { GuardLookupAddress } from "@/features/crawler/types";

const PUBLIC_IPV4_LOOKUP = async (): Promise<GuardLookupAddress[]> => [
  { address: "93.184.216.34", family: 4 },
];

const PUBLIC_IPV6_LOOKUP = async (): Promise<GuardLookupAddress[]> => [
  { address: "2606:4700:4700::1111", family: 6 },
];

describe("IP Range Classification (ip-ranges.ts)", () => {
  it("detects loopback across IPv4, IPv6, and unwrapped IPv4-in-IPv6 notations", () => {
    const loopbacks = [
      "127.0.0.1",
      "127.255.255.254",
      "127.1",
      "0177.0.0.1",
      "2130706433",
      "0x7f000001",
      "::1",
      "[::1]",
      "::ffff:127.0.0.1",
      "::ffff:7f00:0001",
      "::127.0.0.1",
    ];

    for (const ip of loopbacks) {
      expect(isLoopbackIp(ip), `expected loopback for ${ip}`).toBe(true);
      const blocked = isBlockedIp(ip);
      expect(blocked.blocked, `expected blocked for ${ip}`).toBe(true);
      expect(blocked.category).toBe("loopback");
    }

    expect(isLoopbackIp("93.184.216.34")).toBe(false);
    expect(isLoopbackIp("2606:4700:4700::1111")).toBe(false);
  });

  it("blocks private RFC1918, CGNAT, link-local, metadata, current-network, benchmarking, multicast, broadcast, and reserved IPv4", () => {
    const blockedCases: Array<[string, string]> = [
      ["10.0.0.1", "private_rfc1918"],
      ["172.16.5.4", "private_rfc1918"],
      ["172.31.255.254", "private_rfc1918"],
      ["192.168.1.1", "private_rfc1918"],
      ["100.64.0.1", "cgnat"],
      ["100.127.255.254", "cgnat"],
      ["169.254.169.254", "link_local"],
      ["0.0.0.0", "current_network"],
      ["198.18.0.1", "benchmarking"],
      ["224.0.0.1", "multicast"],
      ["240.0.0.1", "reserved"],
      ["255.255.255.255", "broadcast"],
      ["::ffff:a9fe:a9fe", "link_local"],
      ["::ffff:10.0.0.1", "private_rfc1918"],
    ];

    for (const [ip, category] of blockedCases) {
      const res = isBlockedIp(ip);
      expect(res.blocked, `expected ${ip} to be blocked`).toBe(true);
      expect(res.category, `category mismatch for ${ip}`).toBe(category);
    }
  });

  it("blocks IPv6 ULA, link-local, metadata, unspecified, multicast, Teredo, 6to4, and NAT64", () => {
    const ipv6Blocked: Array<[string, string]> = [
      ["::", "unspecified"],
      ["fc00::1", "unique_local"],
      ["fd12:3456:789a::1", "unique_local"],
      ["fd00:ec2::254", "cloud_metadata"],
      ["fe80::1", "link_local"],
      ["fe80::1%eth0", "link_local"],
      ["ff02::1", "multicast"],
      ["2001::1", "teredo"],
      ["2002:7f00:1::1", "6to4"],
      ["64:ff9b::127.0.0.1", "nat64"],
    ];

    for (const [ip, category] of ipv6Blocked) {
      const res = isBlockedIp(ip);
      expect(res.blocked, `expected ${ip} to be blocked`).toBe(true);
      expect(res.category, `category mismatch for ${ip}`).toBe(category);
    }
  });

  it("allows genuinely public IPv4 and IPv6 addresses and fails closed on invalid IPs", () => {
    expect(isBlockedIp("93.184.216.34")).toEqual({
      blocked: false,
      canonicalIp: "93.184.216.34",
    });
    expect(isBlockedIp("172.15.255.255").blocked).toBe(false);
    expect(isBlockedIp("172.32.0.1").blocked).toBe(false);
    expect(isBlockedIp("100.63.255.254").blocked).toBe(false);
    expect(isBlockedIp("100.128.0.1").blocked).toBe(false);
    expect(isBlockedIp("2606:4700:4700::1111")).toEqual({
      blocked: false,
      canonicalIp: "2606:4700:4700::1111",
    });
    expect(isBlockedIp("not-an-ip")).toEqual({
      blocked: true,
      category: "invalid_ip",
      canonicalIp: "not-an-ip",
    });
  });
});

describe("URL Syntax Normalization & Guard Validation (guard.ts)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("normalizes scheme/host case, strips fragments and default ports, and preserves path & query", () => {
    const res = normalizeAndValidateUrlSyntax(
      "  HTTPS://Example.COM.:443/Audit/Page?foo=bar&x=1#section-2  "
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.normalizedUrl).toBe("https://example.com/Audit/Page?foo=bar&x=1");
      expect(res.hostname).toBe("example.com");
      expect(res.port).toBe(443);
      expect(res.protocol).toBe("https:");
      expect(res.hostHeader).toBe("example.com");
    }
  });

  it("rejects empty, malformed, control-character, and unsupported-scheme URLs", async () => {
    const syntaxCases: Array<[string, string]> = [
      ["", "URL_REQUIRED"],
      ["   ", "URL_REQUIRED"],
      ["not a url", "INVALID_URL_SYNTAX"],
      ["http:example.com", "INVALID_URL_SYNTAX"],
      ["http://example.com/\tfoo", "INVALID_URL_SYNTAX"],
    ];

    for (const [input, expectedCode] of syntaxCases) {
      const res = normalizeAndValidateUrlSyntax(input);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe(expectedCode);
      }
    }

    for (const badScheme of [
      "ftp://example.com/file",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "about:blank",
      "gopher://127.0.0.1:6379/_INFO",
    ]) {
      const res = await guardTargetUrl(badScheme);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("UNSUPPORTED_SCHEME");
      }
    }
  });

  it("blocks embedded credentials and @ authority confusion attacks", async () => {
    const credUrls = [
      "https://user:pass@example.com",
      "https://example.com@127.0.0.1",
      "https://@example.com/path",
      "https://:@127.0.0.1/",
    ];
    for (const url of credUrls) {
      const res = await guardTargetUrl(url, { lookup: PUBLIC_IPV4_LOOKUP });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("CREDENTIALS_NOT_ALLOWED");
      }
    }

    const backslashRes = await guardTargetUrl("https://example.com\\@127.0.0.1");
    expect(backslashRes.ok).toBe(false);
    if (!backslashRes.ok) {
      expect(backslashRes.code).toBe("INVALID_URL_SYNTAX");
    }
  });

  it("blocks disallowed ports and cross-scheme standard ports", async () => {
    const blockedPortUrls = [
      "http://example.com:8080",
      "https://example.com:8443",
      "http://example.com:22",
      "http://example.com:443",
      "https://example.com:80",
      "http://example.com:0",
    ];
    for (const url of blockedPortUrls) {
      const res = await guardTargetUrl(url, { lookup: PUBLIC_IPV4_LOOKUP });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("DISALLOWED_PORT");
      }
    }
  });

  it("blocks all loopback, private, CGNAT, metadata, ULA, and internal hostname targets", async () => {
    const ssrfUrls = [
      "http://127.0.0.1/",
      "http://127.1/",
      "http://0177.0.0.1/",
      "http://2130706433/",
      "http://0x7f000001/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:7f00:1]/",
      "http://[::127.0.0.1]/",
      "http://10.0.0.1/",
      "http://172.16.5.4/",
      "http://192.168.1.1/",
      "http://100.64.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::ffff:169.254.169.254]/latest/meta-data/",
      "http://[::ffff:a9fe:a9fe]/",
      "http://[fd00:ec2::254]/latest/meta-data/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://metadata.google.internal./computeMetadata/v1/",
      "http://localhost/admin",
      "http://sub.localhost/admin",
      "http://printer.local/status",
      "http://vault.internal/v1/secret",
      "http://[fc00::1]/",
      "http://[fe80::1]/",
    ];

    for (const url of ssrfUrls) {
      const res = await guardTargetUrl(url, { lookup: PUBLIC_IPV4_LOOKUP });
      expect(res.ok, `expected ${url} to be blocked`).toBe(false);
      if (!res.ok) {
        expect(res.code, `expected TARGET_BLOCKED_SSRF for ${url}`).toBe(
          "TARGET_BLOCKED_SSRF"
        );
      }
    }
  });

  it("blocks mixed DNS answers when ANY returned A/AAAA record is private or loopback", async () => {
    const mixedV4 = await guardTargetUrl("https://dual-stack.example/path", {
      lookup: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "10.0.0.1", family: 4 },
      ],
    });
    expect(mixedV4.ok).toBe(false);
    if (!mixedV4.ok) {
      expect(mixedV4.code).toBe("TARGET_BLOCKED_SSRF");
      expect(mixedV4.blockedIp).toBe("10.0.0.1");
    }

    const mixedV6 = await guardTargetUrl("https://dual-stack.example/path", {
      lookup: async () => [
        { address: "2606:4700:4700::1111", family: 6 },
        { address: "::1", family: 6 },
      ],
    });
    expect(mixedV6.ok).toBe(false);
    if (!mixedV6.ok) {
      expect(mixedV6.code).toBe("TARGET_BLOCKED_SSRF");
      expect(mixedV6.blockedIp).toBe("::1");
    }
  });

  it("handles DNS resolution failures cleanly", async () => {
    const failed = await guardTargetUrl("https://nonexistent.example", {
      lookup: async () => {
        throw new Error("ENOTFOUND");
      },
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.code).toBe("DNS_RESOLUTION_FAILED");
    }

    const empty = await guardTargetUrl("https://empty.example", {
      lookup: async () => [],
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.code).toBe("DNS_RESOLUTION_FAILED");
    }
  });

  it("ignores allowLoopbackForTestOnly and allowedTestPorts whenever NODE_ENV === 'production'", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const blockedLoopback = await guardTargetUrl("http://127.0.0.1:4321/", {
      allowLoopbackForTestOnly: true,
      allowedTestPorts: [4321],
    });
    expect(blockedLoopback.ok).toBe(false);
    if (!blockedLoopback.ok) {
      expect(blockedLoopback.code).toBe("DISALLOWED_PORT");
    }

    const blockedStdPort = await guardTargetUrl("http://127.0.0.1/", {
      allowLoopbackForTestOnly: true,
    });
    expect(blockedStdPort.ok).toBe(false);
    if (!blockedStdPort.ok) {
      expect(blockedStdPort.code).toBe("TARGET_BLOCKED_SSRF");
    }
  });

  it("returns unbracketed hostname and bracketed hostHeader for valid public IPv6", async () => {
    const literalV6 = await guardTargetUrl("https://[2606:4700:4700::1111]/cdn");
    expect(literalV6.ok).toBe(true);
    if (literalV6.ok) {
      expect(literalV6.target.hostname).toBe("2606:4700:4700::1111");
      expect(literalV6.target.hostHeader).toBe("[2606:4700:4700::1111]");
      expect(literalV6.target.resolvedIp).toBe("2606:4700:4700::1111");
      expect(literalV6.target.family).toBe(6);
    }

    const domainV6 = await guardTargetUrl("https://ipv6.example/test", {
      lookup: PUBLIC_IPV6_LOOKUP,
    });
    expect(domainV6.ok).toBe(true);
    if (domainV6.ok) {
      expect(domainV6.target.resolvedIp).toBe("2606:4700:4700::1111");
      expect(domainV6.target.family).toBe(6);
    }
  });

  it("validates browser subrequests strictly via assertUrlSafeForBrowserSubrequest", async () => {
    const bad = await assertUrlSafeForBrowserSubrequest("http://169.254.169.254/");
    expect(bad.ok).toBe(false);
    const nonHttp = await assertUrlSafeForBrowserSubrequest("about:blank");
    expect(nonHttp.ok).toBe(false);
    const ok = await assertUrlSafeForBrowserSubrequest("https://cdn.example/app.js", {
      lookup: PUBLIC_IPV4_LOOKUP,
    });
    expect(ok.ok).toBe(true);
  });
});

describe("pinnedFetch & Live Redirect-to-Metadata SSRF Protection", () => {
  let server: http.Server;
  let port = 0;
  let receivedPaths: string[] = [];
  let receivedHostHeaders: Array<string | undefined> = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const reqUrl = req.url ?? "/";
      receivedPaths.push(reqUrl);
      receivedHostHeaders.push(req.headers.host);

      if (reqUrl === "/ok") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("hello-webinspect");
        return;
      }

      if (reqUrl === "/redirect-ok") {
        res.writeHead(302, { Location: "/ok" });
        res.end();
        return;
      }

      if (reqUrl === "/redirect-metadata") {
        res.writeHead(302, {
          Location: "http://169.254.169.254/latest/meta-data/",
        });
        res.end();
        return;
      }

      if (reqUrl === "/redirect-disallowed-port") {
        res.writeHead(301, {
          Location: "http://127.0.0.1:9999/secret",
        });
        res.end();
        return;
      }

      if (reqUrl === "/redirect-loop") {
        res.writeHead(302, { Location: "/redirect-loop" });
        res.end();
        return;
      }

      if (reqUrl === "/too-large") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("A".repeat(4096));
        return;
      }

      if (reqUrl === "/slow") {
        setTimeout(() => {
          if (!res.destroyed) {
            res.writeHead(200, { "Content-Type": "text/plain" });
            res.end("too-late");
          }
        }, 400);
        return;
      }

      res.writeHead(404);
      res.end("not-found");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        port = (server.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  afterEach(() => {
    receivedPaths = [];
    receivedHostHeaders = [];
  });

  it("blocks redirect to cloud metadata (169.254.169.254) BEFORE any connection is made", async () => {
    const result = await pinnedFetch({
      url: `http://127.0.0.1:${port}/redirect-metadata`,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("TARGET_BLOCKED_SSRF");
      expect(result.redirectChain).toEqual([
        {
          fromUrl: `http://127.0.0.1:${port}/redirect-metadata`,
          toUrl: "http://169.254.169.254/latest/meta-data/",
          status: 302,
          resolvedIp: "127.0.0.1",
        },
      ]);
    }
    expect(receivedPaths).toEqual(["/redirect-metadata"]);
  });

  it("blocks redirect to disallowed port before connecting", async () => {
    const result = await pinnedFetch({
      url: `http://127.0.0.1:${port}/redirect-disallowed-port`,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("DISALLOWED_PORT");
      expect(result.redirectChain).toHaveLength(1);
    }
  });

  it("pins the resolved IP on connect (single DNS lookup per hop, immune to DNS rebinding)", async () => {
    let lookupCalls = 0;
    const rebindingLookup = async (): Promise<GuardLookupAddress[]> => {
      lookupCalls++;
      if (lookupCalls === 1) {
        return [{ address: "127.0.0.1", family: 4 }];
      }
      // If socket connect re-resolved DNS instead of using the pinned IP, this would break or hijack!
      return [{ address: "169.254.169.254", family: 4 }];
    };

    const result = await pinnedFetch({
      url: `http://localhost:${port}/ok`,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
        lookup: rebindingLookup,
      },
    });

    expect(lookupCalls).toBe(1);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe(200);
      expect(result.body).toBe("hello-webinspect");
      expect(result.resolvedIp).toBe("127.0.0.1");
    }
    expect(receivedHostHeaders).toEqual([`localhost:${port}`]);
  });

  it("blocks DNS rebinding target to private IP before making any network request", async () => {
    const result = await pinnedFetch({
      url: `http://rebind.example:${port}/ok`,
      guardOptions: {
        lookup: async () => [{ address: "10.0.0.5", family: 4 }],
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("DISALLOWED_PORT");
    }
    expect(receivedPaths).toEqual([]);

    const stdPortRebind = await pinnedFetch({
      url: "http://rebind.example/ok",
      guardOptions: {
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      },
    });
    expect(stdPortRebind.ok).toBe(false);
    if (!stdPortRebind.ok) {
      expect(stdPortRebind.code).toBe("TARGET_BLOCKED_SSRF");
    }
    expect(receivedPaths).toEqual([]);
  });

  it("follows safe relative redirects, records redirectChain, and preserves Host", async () => {
    const result = await pinnedFetch({
      url: `http://127.0.0.1:${port}/redirect-ok`,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.finalUrl).toBe(`http://127.0.0.1:${port}/ok`);
      expect(result.status).toBe(200);
      expect(result.body).toBe("hello-webinspect");
      expect(result.redirectChain).toEqual([
        {
          fromUrl: `http://127.0.0.1:${port}/redirect-ok`,
          toUrl: `http://127.0.0.1:${port}/ok`,
          status: 302,
          resolvedIp: "127.0.0.1",
        },
      ]);
    }
  });

  it("enforces maxRedirects, maxBytes, and timeoutMs", async () => {
    const tooMany = await pinnedFetch({
      url: `http://127.0.0.1:${port}/redirect-loop`,
      maxRedirects: 3,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) {
      expect(tooMany.code).toBe("TOO_MANY_REDIRECTS");
      expect(tooMany.redirectChain).toHaveLength(3);
    }

    const tooLarge = await pinnedFetch({
      url: `http://127.0.0.1:${port}/too-large`,
      maxBytes: 1024,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      expect(tooLarge.code).toBe("RESPONSE_TOO_LARGE");
    }

    const timedOut = await pinnedFetch({
      url: `http://127.0.0.1:${port}/slow`,
      timeoutMs: 80,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });
    expect(timedOut.ok).toBe(false);
    if (!timedOut.ok) {
      expect(timedOut.code).toBe("TIMEOUT");
    }
  });
});
