export const MODEL_ENDPOINT_STORAGE_KEY = "phishintel_model_endpoint";
export const USE_MODEL_SERVICE_STORAGE_KEY = "phishintel_use_model_service";
export const LOCAL_RELAY_ANALYZE_ENDPOINT = "/api/backend/analyze";
export const LOCAL_RELAY_HEALTH_ENDPOINT = "/api/backend/health";

const DEFAULT_ANALYZE_ENDPOINT =
  (
    process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") ||
    process.env.NEXT_PUBLIC_FASTAPI_URL?.replace(/\/+$/, "") ||
    "http://127.0.0.1:8000"
  ) +
  "/api/v1/analyze";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export interface RuntimeBackendConfig {
  base_url: string;
  analyze_endpoint: string;
  health_endpoint: string;
  updated_at?: string;
}

export interface AutoDetectBackendResult {
  endpoint: string;
  connected: boolean;
  source: "preferred" | "runtime_file" | "saved" | "default" | "local_relay";
  error?: string;
}

export interface ScanRequestAliasPayload {
  content?: string;
  body?: string;
  text?: string;
  emailText?: string;
  subject?: string;
  sender?: string;
  from?: string;
  reply_to?: string;
  replyTo?: string;
  urls?: string[] | string;
  headers?: Record<string, string> | string;
}

export function buildAnalyzeRequestBody(payload: ScanRequestAliasPayload) {
  const content =
    [payload.content, payload.body, payload.text, payload.emailText].find(
      (candidate): candidate is string =>
        typeof candidate === "string" && candidate.trim().length > 0
    ) ?? "";
  const subject = typeof payload.subject === "string" ? payload.subject : "";
  const sender =
    [payload.sender, payload.from].find(
      (candidate): candidate is string =>
        typeof candidate === "string" && candidate.trim().length > 0
    ) ?? "";
  const replyTo =
    [payload.reply_to, payload.replyTo].find(
      (candidate): candidate is string =>
        typeof candidate === "string" && candidate.trim().length > 0
    ) ?? "";
  const rawUrls = Array.isArray(payload.urls)
    ? payload.urls
    : typeof payload.urls === "string"
      ? payload.urls.split(/\s+/)
      : [];
  const urls = Array.from(
    new Set(rawUrls.map((u) => (typeof u === "string" ? u.trim() : "")).filter(Boolean))
  ).slice(0, 500);

  return {
    content,
    subject,
    sender,
    reply_to: replyTo,
    urls,
    headers: payload.headers ?? {},
  };
}

export const ANALYZE_LIMITS = {
  MAX_CONTENT_CHARS: 1_000_000,
  MAX_SUBJECT_CHARS: 2048,
  MAX_SENDER_CHARS: 2048,
  MAX_REPLY_TO_CHARS: 2048,
  MAX_HEADERS_CHARS: 100_000,
  MAX_URLS: 500,
  MAX_URL_LENGTH: 8192,
} as const;

export type AnalyzeErrorCategory =
  | "validation"
  | "media_type"
  | "payload_too_large"
  | "auth"
  | "service_unavailable"
  | "network"
  | "server";

export class BackendScanError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly correlationId?: string;
  readonly fieldPaths: string[];
  readonly category: AnalyzeErrorCategory;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      correlationId?: string;
      fieldPaths?: string[];
      category: AnalyzeErrorCategory;
    }
  ) {
    super(message);
    this.name = "BackendScanError";
    this.status = options.status;
    this.code = options.code;
    this.correlationId = options.correlationId;
    this.fieldPaths = options.fieldPaths ?? [];
    this.category = options.category;
  }
}

export function validateAnalyzeRequestBody(
  body: ReturnType<typeof buildAnalyzeRequestBody>
): void {
  if (!body.content.trim() && !body.subject.trim()) {
    throw new BackendScanError("Add an email subject or body before scanning.", {
      status: 422,
      code: "CLIENT_VALIDATION_FAILED",
      fieldPaths: ["subject", "content"],
      category: "validation",
    });
  }
  if (body.content.length > ANALYZE_LIMITS.MAX_CONTENT_CHARS) {
    throw new BackendScanError(
      `Email body exceeds the ${ANALYZE_LIMITS.MAX_CONTENT_CHARS.toLocaleString()} character limit.`,
      {
        status: 422,
        code: "CLIENT_VALIDATION_FAILED",
        fieldPaths: ["content"],
        category: "validation",
      }
    );
  }
  if (body.subject.length > ANALYZE_LIMITS.MAX_SUBJECT_CHARS) {
    throw new BackendScanError(
      `Subject exceeds the ${ANALYZE_LIMITS.MAX_SUBJECT_CHARS.toLocaleString()} character limit.`,
      {
        status: 422,
        code: "CLIENT_VALIDATION_FAILED",
        fieldPaths: ["subject"],
        category: "validation",
      }
    );
  }
  if (body.sender.length > ANALYZE_LIMITS.MAX_SENDER_CHARS) {
    throw new BackendScanError(
      `Sender exceeds the ${ANALYZE_LIMITS.MAX_SENDER_CHARS.toLocaleString()} character limit.`,
      {
        status: 422,
        code: "CLIENT_VALIDATION_FAILED",
        fieldPaths: ["sender"],
        category: "validation",
      }
    );
  }
  if (body.reply_to.length > ANALYZE_LIMITS.MAX_REPLY_TO_CHARS) {
    throw new BackendScanError(
      `Reply-To exceeds the ${ANALYZE_LIMITS.MAX_REPLY_TO_CHARS.toLocaleString()} character limit.`,
      {
        status: 422,
        code: "CLIENT_VALIDATION_FAILED",
        fieldPaths: ["reply_to"],
        category: "validation",
      }
    );
  }

  const headerLength =
    typeof body.headers === "string"
      ? body.headers.length
      : JSON.stringify(body.headers || {}).length;
  if (headerLength > ANALYZE_LIMITS.MAX_HEADERS_CHARS) {
    throw new BackendScanError(
      `Headers exceed the ${ANALYZE_LIMITS.MAX_HEADERS_CHARS.toLocaleString()} character limit.`,
      {
        status: 422,
        code: "CLIENT_VALIDATION_FAILED",
        fieldPaths: ["headers"],
        category: "validation",
      }
    );
  }
  if (body.urls.length > ANALYZE_LIMITS.MAX_URLS) {
    throw new BackendScanError(
      `Too many URLs (${body.urls.length}); at most ${ANALYZE_LIMITS.MAX_URLS} are supported.`,
      {
        status: 422,
        code: "CLIENT_VALIDATION_FAILED",
        fieldPaths: ["urls"],
        category: "validation",
      }
    );
  }
  if (body.urls.some((u) => u.length > ANALYZE_LIMITS.MAX_URL_LENGTH)) {
    throw new BackendScanError(
      `One or more URLs exceed ${ANALYZE_LIMITS.MAX_URL_LENGTH.toLocaleString()} characters.`,
      {
        status: 422,
        code: "CLIENT_VALIDATION_FAILED",
        fieldPaths: ["urls"],
        category: "validation",
      }
    );
  }
}

const SAFE_FIELD_LABELS = new Map<string, string>([
  ["content", "body"],
  ["body", "body"],
  ["subject", "subject"],
  ["sender", "sender"],
  ["reply_to", "reply-to"],
  ["urls", "urls"],
  ["headers", "headers"],
]);

export function mapAnalyzeHttpError(
  status: number,
  data: unknown,
  headerCorrelationId?: string | null
): BackendScanError {
  const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const correlationId =
    (typeof obj.correlation_id === "string" && obj.correlation_id.trim()) ||
    (headerCorrelationId && headerCorrelationId.trim()) ||
    undefined;
  const code = typeof obj.code === "string" ? obj.code : undefined;

  const fieldPaths: string[] = [];
  if (Array.isArray(obj.validation_errors)) {
    for (const item of obj.validation_errors) {
      if (!item || typeof item !== "object") continue;
      const loc = (item as { loc?: unknown }).loc;
      if (!Array.isArray(loc)) continue;
      // FastAPI prefixes JSON body field errors with "body" (e.g. ["body", "subject"]);
      // skip that transport prefix when a more specific field segment follows.
      const relevantSegments =
        loc[0] === "body" && loc.length > 1 ? loc.slice(1) : loc;
      for (const seg of relevantSegments) {
        if (typeof seg === "string" && SAFE_FIELD_LABELS.has(seg)) {
          const label = SAFE_FIELD_LABELS.get(seg)!;
          if (!fieldPaths.includes(label)) fieldPaths.push(label);
        }
      }
    }
  }

  if (status === 422) {
    return new BackendScanError(
      "We could not read this email input. Check the required fields and try again.",
      { status, code, correlationId, fieldPaths, category: "validation" }
    );
  }
  if (status === 415) {
    return new BackendScanError(
      "Unsupported request format. Please submit standard JSON email fields.",
      { status, code, correlationId, category: "media_type" }
    );
  }
  if (status === 413) {
    return new BackendScanError(
      "This message exceeds the 5 MB analysis payload limit. Shorten the input and try again.",
      { status, code, correlationId, fieldPaths: ["body"], category: "payload_too_large" }
    );
  }
  if (status === 401 || status === 403) {
    return new BackendScanError(
      "Your authentication session expired or could not be verified. Sign in again and retry.",
      { status, code, correlationId, category: "auth" }
    );
  }
  if (status === 503) {
    return new BackendScanError(
      "Analysis service temporarily unavailable. Please retry in a moment.",
      { status, code, correlationId, category: "service_unavailable" }
    );
  }
  return new BackendScanError(
    `Analysis service error (HTTP ${status}). Your draft was preserved—please try again.`,
    { status, code, correlationId, category: "server" }
  );
}

export function isLocalRelayEndpoint(raw: string): boolean {
  const trimmed = raw.trim().replace(/\/+$/, "");
  return trimmed === LOCAL_RELAY_ANALYZE_ENDPOINT || trimmed === LOCAL_RELAY_HEALTH_ENDPOINT;
}

export function isLoopbackAnalyzeEndpoint(raw: string): boolean {
  const normalized = normalizeAnalyzeEndpoint(raw);
  if (isLocalRelayEndpoint(normalized)) return true;
  try {
    const parsed = new URL(normalized);
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function normalizeAnalyzeEndpoint(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_ANALYZE_ENDPOINT;
  if (isLocalRelayEndpoint(trimmed)) return LOCAL_RELAY_ANALYZE_ENDPOINT;
  if (trimmed.endsWith("/api/v1/analyze")) return trimmed;
  if (trimmed.endsWith("/api/v1/scan")) {
    return trimmed.replace(/\/api\/v1\/scan$/, "/api/v1/analyze");
  }
  if (trimmed.endsWith("/api/v1/health")) {
    return trimmed.replace(/\/api\/v1\/health$/, "/api/v1/analyze");
  }
  if (trimmed.endsWith("/health")) {
    return trimmed.replace(/\/health$/, "/api/v1/analyze");
  }
  return `${trimmed}/api/v1/analyze`;
}

export function deriveHealthEndpoint(analyzeEndpoint: string): string {
  const normalized = normalizeAnalyzeEndpoint(analyzeEndpoint);
  if (isLocalRelayEndpoint(normalized)) return LOCAL_RELAY_HEALTH_ENDPOINT;
  return normalized.replace(/\/api\/v1\/analyze$/, "/api/v1/health");
}

function buildLoopbackAliases(analyzeEndpoint: string): string[] {
  const normalized = normalizeAnalyzeEndpoint(analyzeEndpoint);
  if (isLocalRelayEndpoint(normalized)) return [normalized];
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    if (host === "127.0.0.1") {
      const alt = new URL(parsed.toString());
      alt.hostname = "localhost";
      return [normalized, alt.toString()];
    }
    if (host === "localhost") {
      const alt = new URL(parsed.toString());
      alt.hostname = "127.0.0.1";
      return [normalized, alt.toString()];
    }
  } catch {
    // Fall back to single normalized URL
  }
  return [normalized];
}

export async function getActiveAnalyzeEndpoint(): Promise<string> {
  const saved =
    typeof window !== "undefined" ? localStorage.getItem(MODEL_ENDPOINT_STORAGE_KEY) : null;
  if (saved) return normalizeAnalyzeEndpoint(saved);

  const detected = await autoDetectBackendEndpoint();
  return detected.endpoint;
}

export async function fetchWithBackendAutoRetry(
  analyzeEndpoint: string,
  init?: RequestInit
): Promise<Response> {
  const endpoint = normalizeAnalyzeEndpoint(analyzeEndpoint);

  try {
    return await fetch(endpoint, init);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;

    const detected = await autoDetectBackendEndpoint(endpoint);
    const retryEndpoint = normalizeAnalyzeEndpoint(detected.endpoint);

    if (detected.connected && retryEndpoint !== endpoint) {
      try {
        return await fetch(retryEndpoint, init);
      } catch (retryError) {
        if (retryError instanceof Error && retryError.name === "AbortError") throw retryError;
      }
    }

    // If direct cross-origin loopback POST failed (e.g., Brave Shields / browser PNA policy),
    // try the same-origin Next.js local loopback relay as last resort.
    if (!isLocalRelayEndpoint(endpoint) && isLoopbackAnalyzeEndpoint(endpoint)) {
      const relayProbe = await checkBackendConnection(LOCAL_RELAY_ANALYZE_ENDPOINT);
      if (relayProbe.ok) {
        return await fetch(LOCAL_RELAY_ANALYZE_ENDPOINT, init);
      }
    }

    throw new Error(
      `Unable to reach the PhishIntel backend at ${endpoint}${
        error instanceof Error ? ` (${error.message})` : ""
      }.`
    );
  }
}

/**
 * Checks if a backend endpoint is live, reachable, and has finished loading its model.
 */
export async function checkBackendConnection(
  analyzeEndpoint: string,
  timeoutMs = 3500
): Promise<{ ok: boolean; endpoint: string; error?: string }> {
  const normalized = normalizeAnalyzeEndpoint(analyzeEndpoint);
  const healthUrl = deriveHealthEndpoint(normalized);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(healthUrl, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timer);

    let data: { model_loaded?: boolean; detail?: unknown } | null = null;
    try {
      data = (await res.json()) as { model_loaded?: boolean; detail?: unknown };
    } catch {
      data = null;
    }

    if (!res.ok) {
      const detail = typeof data?.detail === "string" ? data.detail : undefined;
      return {
        ok: false,
        endpoint: normalized,
        error: detail ? `HTTP ${res.status} — ${detail}` : `HTTP ${res.status} from ${healthUrl}`,
      };
    }

    if (data && data.model_loaded === false) {
      return {
        ok: false,
        endpoint: normalized,
        error: "Backend is online, but PAHF-Net model weights are not loaded.",
      };
    }

    return { ok: true, endpoint: normalized };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      endpoint: normalized,
      error: err instanceof Error ? err.message : "Backend unreachable",
    };
  }
}

/**
 * Automatically detects the live FastAPI endpoint:
 * 1. Tries preferred endpoint if supplied
 * 2. Reads /runtime-backend.json written by FastAPI on startup
 * 3. Falls back to saved localStorage value or NEXT_PUBLIC_API_URL / NEXT_PUBLIC_FASTAPI_URL
 * 4. Checks loopback aliases (127.0.0.1 <-> localhost) and same-origin local relay fallback
 */
export async function autoDetectBackendEndpoint(
  preferredEndpoint?: string
): Promise<AutoDetectBackendResult> {
  const candidates: Array<{
    endpoint: string;
    source: AutoDetectBackendResult["source"];
  }> = [];
  const seen = new Set<string>();

  const pushCandidate = (
    raw: string | null | undefined,
    source: AutoDetectBackendResult["source"],
    includeAliases = true
  ) => {
    if (!raw || !raw.trim()) return;
    const list = includeAliases ? buildLoopbackAliases(raw) : [normalizeAnalyzeEndpoint(raw)];
    for (const candidate of list) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        candidates.push({ endpoint: candidate, source });
      }
    }
  };

  if (preferredEndpoint && preferredEndpoint.trim()) {
    pushCandidate(preferredEndpoint, "preferred");
  }

  // Try runtime-backend.json written automatically by FastAPI
  if (typeof window !== "undefined") {
    try {
      const res = await fetch(`/runtime-backend.json?t=${Date.now()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as Partial<RuntimeBackendConfig>;
        if (data.analyze_endpoint) {
          pushCandidate(data.analyze_endpoint, "runtime_file");
        }
      }
    } catch {
      // Ignore and fall back
    }
  }

  const saved =
    typeof window !== "undefined" ? localStorage.getItem(MODEL_ENDPOINT_STORAGE_KEY) : null;
  if (saved) {
    pushCandidate(saved, "saved");
  }

  pushCandidate(DEFAULT_ANALYZE_ENDPOINT, "default");

  const allowRelayFallback =
    !preferredEndpoint || !preferredEndpoint.trim() || isLoopbackAnalyzeEndpoint(preferredEndpoint);
  if (allowRelayFallback) {
    pushCandidate(LOCAL_RELAY_ANALYZE_ENDPOINT, "local_relay", false);
  }

  let lastError: string | undefined;
  for (const item of candidates) {
    const probe = await checkBackendConnection(item.endpoint);
    if (probe.ok) {
      if (typeof window !== "undefined" && !isLocalRelayEndpoint(probe.endpoint)) {
        try {
          localStorage.setItem(MODEL_ENDPOINT_STORAGE_KEY, probe.endpoint);
        } catch {}
      }
      return {
        endpoint: probe.endpoint,
        connected: true,
        source: item.source,
      };
    }
    if (!lastError && probe.error) {
      lastError = probe.error;
    }
  }

  const fallback =
    preferredEndpoint && preferredEndpoint.trim()
      ? normalizeAnalyzeEndpoint(preferredEndpoint)
      : normalizeAnalyzeEndpoint(saved || DEFAULT_ANALYZE_ENDPOINT);
  return {
    endpoint: fallback,
    connected: false,
    source: saved ? "saved" : "default",
    error: lastError || `Unable to reach ${fallback}`,
  };
}
