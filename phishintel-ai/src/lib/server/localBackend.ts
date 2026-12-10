import fs from "node:fs";
import path from "node:path";

const DEFAULT_LOCAL_BACKEND_ORIGIN = "http://127.0.0.1:8000";
const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function validateLoopbackOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the local FastAPI origin strictly from server environment or runtime-backend.json,
 * restricted to loopback hosts to eliminate SSRF exposure.
 */
export function resolveLocalBackendOrigin(): string {
  try {
    const runtimePath = path.join(process.cwd(), "public", "runtime-backend.json");
    if (fs.existsSync(runtimePath)) {
      const parsed = JSON.parse(fs.readFileSync(runtimePath, "utf8")) as {
        base_url?: string;
        analyze_endpoint?: string;
      };
      const candidate =
        validateLoopbackOrigin(parsed.base_url) ||
        validateLoopbackOrigin(parsed.analyze_endpoint);
      if (candidate) return candidate;
    }
  } catch {
    // Ignore malformed runtime config and fall through to env/default
  }

  return (
    validateLoopbackOrigin(process.env.NEXT_PUBLIC_API_URL) ||
    validateLoopbackOrigin(process.env.NEXT_PUBLIC_FASTAPI_URL) ||
    DEFAULT_LOCAL_BACKEND_ORIGIN
  );
}
