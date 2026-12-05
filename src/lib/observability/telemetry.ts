import { SpanStatusCode, trace } from "@opentelemetry/api";
import { metric } from "@vercel/functions";

const SENSITIVE_KEY_PATTERN =
  /(secret|token|cookie|authorization|password|api_?key|email|raw_?ip|bearer)/i;

function scrubStringValue(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]")
    .replace(
      /(sb_secret_|sk-|eyJ[A-Za-z0-9_-]{10,})[A-Za-z0-9._-]*/g,
      "[REDACTED_KEY]"
    );
}

/**
 * Scrubs secrets, tokens, emails, cookies, and auth headers before logs or spans persist.
 */
export function redactSensitiveLogData<T>(input: T, depth = 0): T {
  if (depth > 4 || input === null || input === undefined) {
    return input;
  }

  if (typeof input === "string") {
    return scrubStringValue(input) as unknown as T;
  }

  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveLogData(item, depth + 1)) as unknown as T;
  }

  if (typeof input === "object") {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        clean[key] = "[REDACTED]";
      } else {
        clean[key] = redactSensitiveLogData(val, depth + 1);
      }
    }
    return clean as T;
  }

  return input;
}

export function emitProductionMetric(
  name: string,
  value: number,
  tags?: Record<string, string>
): void {
  try {
    metric(name, value, tags);
  } catch {
    // Active only inside Vercel Runtime / Functions; safely ignored locally.
  }
}

export async function withServerSpan<T>(
  spanName: string,
  attributes: Record<string, string | number | boolean>,
  fn: () => Promise<T>
): Promise<T> {
  const tracer = trace.getTracer("webinspect-ai");
  return tracer.startActiveSpan(spanName, async (span) => {
    try {
      for (const [k, v] of Object.entries(attributes)) {
        if (!SENSITIVE_KEY_PATTERN.test(k)) {
          span.setAttribute(k, typeof v === "string" ? scrubStringValue(v) : v);
        }
      }
      const res = await fn();
      span.setStatus({ code: SpanStatusCode.OK });
      return res;
    } catch (err) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: scrubStringValue(err instanceof Error ? err.message : "span error"),
      });
      throw err;
    } finally {
      span.end();
    }
  });
}

export function logOperationalEvent(
  level: "info" | "warn" | "error",
  event: string,
  details: Record<string, unknown>
): void {
  const safePayload = redactSensitiveLogData({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...details,
  });
  const serialized = JSON.stringify(safePayload);
  if (level === "error") {
    console.error(serialized);
  } else if (level === "warn") {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
}
