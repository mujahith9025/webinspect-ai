import { pinnedFetch } from "@/features/crawler/guard";
import { CRAWLER_USER_AGENT, type GuardOptions } from "@/features/crawler/types";

export interface LlmsTxtProbeResult {
  checkedAt: string;
  llmsTxt: {
    present: boolean;
    statusCode: number | null;
    title: string | null;
    summaryQuote: string | null;
    linkCount: number;
    validMarkdownStructure: boolean;
    preview: string | null;
  };
  llmsFullTxt: {
    present: boolean;
    statusCode: number | null;
    byteLength: number | null;
  };
}

const PROBE_TIMEOUT_MS = 5_000;
const PROBE_MAX_BYTES = 128 * 1024;

/**
 * Safely probes experimental `/llms.txt` and `/llms-full.txt` files through the SSRF-pinned fetch client.
 * Experimental only: never causes crawl failure or score penalties if absent or 404.
 */
export async function probeLlmsTxtFiles(
  origin: string,
  guardOptions?: GuardOptions
): Promise<LlmsTxtProbeResult> {
  const checkedAt = new Date().toISOString();

  let parsedOrigin: string;
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return emptyProbeResult(checkedAt);
    }
    parsedOrigin = url.origin;
  } catch {
    return emptyProbeResult(checkedAt);
  }

  const [llmsRes, llmsFullRes] = await Promise.all([
    pinnedFetch({
      url: `${parsedOrigin}/llms.txt`,
      method: "GET",
      headers: {
        "user-agent": CRAWLER_USER_AGENT,
        accept: "text/plain,text/markdown,*/*;q=0.5",
      },
      timeoutMs: PROBE_TIMEOUT_MS,
      maxBytes: PROBE_MAX_BYTES,
      guardOptions,
    }).catch(() => null),
    pinnedFetch({
      url: `${parsedOrigin}/llms-full.txt`,
      method: "HEAD",
      headers: {
        "user-agent": CRAWLER_USER_AGENT,
        accept: "text/plain,text/markdown,*/*;q=0.5",
      },
      timeoutMs: PROBE_TIMEOUT_MS,
      maxBytes: 32 * 1024,
      guardOptions,
    }).catch(() => null),
  ]);

  let llmsPresent = false;
  let llmsStatus: number | null = null;
  let title: string | null = null;
  let summaryQuote: string | null = null;
  let linkCount = 0;
  let validMarkdownStructure = false;
  let preview: string | null = null;

  if (llmsRes && llmsRes.ok && llmsRes.status >= 200 && llmsRes.status < 300) {
    const contentType = (llmsRes.headers["content-type"] ?? "").toLowerCase();
    const looksLikeHtmlError =
      contentType.includes("text/html") || /^\s*<!doctype\s+html/i.test(llmsRes.body);
    llmsStatus = llmsRes.status;

    if (!looksLikeHtmlError && llmsRes.body.trim().length > 0) {
      llmsPresent = true;
      const body = llmsRes.body.trim();
      preview = body.slice(0, 600);

      const lines = body.split(/\r?\n/);
      const firstH1 = lines.find((line) => /^#\s+\S+/.test(line.trim()));
      if (firstH1) {
        title = firstH1.trim().replace(/^#\s+/, "").slice(0, 140);
      }
      const quoteLine = lines.find((line) => /^>\s+\S+/.test(line.trim()));
      if (quoteLine) {
        summaryQuote = quoteLine.trim().replace(/^>\s+/, "").slice(0, 280);
      }
      const linkMatches = body.match(
        /\[[^\]]+\]\(https?:\/\/[^)]+\)|\[[^\]]+\]\(\/[^)]*\)/g
      );
      linkCount = linkMatches ? linkMatches.length : 0;
      validMarkdownStructure = Boolean(firstH1 && (quoteLine || linkCount > 0));
    }
  } else if (llmsRes && llmsRes.ok) {
    llmsStatus = llmsRes.status;
  } else if (llmsRes && !llmsRes.ok) {
    llmsStatus = llmsRes.status ?? null;
  }

  let llmsFullPresent = false;
  let llmsFullStatus: number | null = null;
  let llmsFullBytes: number | null = null;

  if (llmsFullRes && llmsFullRes.ok) {
    llmsFullStatus = llmsFullRes.status;
    if (llmsFullRes.status >= 200 && llmsFullRes.status < 300) {
      const ct = (llmsFullRes.headers["content-type"] ?? "").toLowerCase();
      if (!ct.includes("text/html")) {
        llmsFullPresent = true;
        const lenHeader = llmsFullRes.headers["content-length"];
        const parsedLen = lenHeader ? Number.parseInt(lenHeader, 10) : NaN;
        llmsFullBytes = Number.isFinite(parsedLen) ? parsedLen : llmsFullRes.byteLength;
      }
    }
  } else if (llmsFullRes && !llmsFullRes.ok) {
    llmsFullStatus = llmsFullRes.status ?? null;
  }

  return {
    checkedAt,
    llmsTxt: {
      present: llmsPresent,
      statusCode: llmsStatus,
      title,
      summaryQuote,
      linkCount,
      validMarkdownStructure,
      preview,
    },
    llmsFullTxt: {
      present: llmsFullPresent,
      statusCode: llmsFullStatus,
      byteLength: llmsFullBytes,
    },
  };
}

function emptyProbeResult(checkedAt: string): LlmsTxtProbeResult {
  return {
    checkedAt,
    llmsTxt: {
      present: false,
      statusCode: null,
      title: null,
      summaryQuote: null,
      linkCount: 0,
      validMarkdownStructure: false,
      preview: null,
    },
    llmsFullTxt: {
      present: false,
      statusCode: null,
      byteLength: null,
    },
  };
}
