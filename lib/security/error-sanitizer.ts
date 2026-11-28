import { AppError } from "@/lib/utils/errors";

const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /Bearer\s+[A-Za-z0-9._-]+/gi, replacement: "Bearer [REDACTED]" },
  { pattern: /AIza[0-9A-Za-z_-]{16,}/g, replacement: "[REDACTED_GOOGLE_KEY]" },
  { pattern: /sk-or-v1-[0-9A-Za-z_-]{12,}/g, replacement: "[REDACTED_OPENROUTER_KEY]" },
  { pattern: /sk-[0-9A-Za-z_-]{14,}/g, replacement: "[REDACTED_API_KEY]" },
  { pattern: /gsk_[0-9A-Za-z_-]{12,}/g, replacement: "[REDACTED_GROQ_KEY]" },
  { pattern: /sb_(?:secret|publishable)_[0-9A-Za-z_-]+/g, replacement: "[REDACTED_SUPABASE_KEY]" },
  { pattern: /([?&](?:api_?key|key|token|secret)=)[^&\s]+/gi, replacement: "$1[REDACTED]" },
  { pattern: /postgres(?:ql)?:\/\/[^\s"'`]+/gi, replacement: "[REDACTED_DB_URL]" },
];

const SENSITIVE_FIELD_NAMES = new Set([
  "apiKey",
  "secret",
  "password",
  "token",
  "accessToken",
  "refreshToken",
  "costCents",
  "unitCostCents",
  "estimatedReplacementCostCents",
  "projectedMarginCents",
  "projectedMarginBps",
  "authorization",
]);

/**
 * Redacts credentials, URL tokens, connection strings, and stack trace paths
 * from external AI provider / SDK error messages before storing or returning.
 */
export function sanitizeExternalErrorMessage(
  err: unknown,
  fallback = "External provider request failed."
): string {
  const anyErr = err as { statusCode?: unknown; name?: unknown; message?: unknown } | null;
  let raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : fallback;

  if (!raw || raw.trim().length === 0) {
    raw = fallback;
  }

  let cleaned = raw.split(/\r?\n/)[0]?.trim() || fallback;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    cleaned = cleaned.replace(pattern, replacement);
  }

  if (/<html|<!doctype/i.test(cleaned)) {
    cleaned = "Upstream gateway returned an unexpected HTML error response.";
  }

  const statusPrefix =
    anyErr && typeof anyErr.statusCode === "number"
      ? `[HTTP ${anyErr.statusCode}] `
      : "";

  const combined = cleaned.startsWith("[HTTP ")
    ? cleaned
    : `${statusPrefix}${cleaned}`;

  return combined.slice(0, 240);
}

/**
 * Recursively strips secret patterns and sensitive internal cost/auth keys
 * from telemetry JSON objects before persisting to `ai_sessions` / `ai_tool_events`.
 */
export function redactSensitiveValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    let cleaned = value;
    for (const { pattern, replacement } of SECRET_PATTERNS) {
      cleaned = cleaned.replace(pattern, replacement);
    }
    return cleaned.slice(0, 500);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSensitiveValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_FIELD_NAMES.has(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSensitiveValue(val, depth + 1);
      }
    }
    return out;
  }
  return String(value).slice(0, 120);
}

export function redactSensitiveRecord(
  obj: Record<string, unknown>
): Record<string, unknown> {
  return redactSensitiveValue(obj, 0) as Record<string, unknown>;
}

/**
 * Preserves intentional validation/domain `AppError` messages while masking
 * raw SQL or third-party internals from Server Action responses.
 */
export function sanitizePublicActionError(
  err: unknown,
  fallback: string
): string {
  if (err instanceof AppError) {
    return err.message;
  }
  console.error("[RetainOS Action Error]", sanitizeExternalErrorMessage(err, fallback));
  return fallback;
}
