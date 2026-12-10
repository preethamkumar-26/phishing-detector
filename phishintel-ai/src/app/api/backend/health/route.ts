import { NextResponse } from "next/server";
import { resolveLocalBackendOrigin } from "@/lib/server/localBackend";

export const dynamic = "force-dynamic";

export async function GET() {
  const origin = resolveLocalBackendOrigin();
  try {
    const upstream = await fetch(`${origin}/api/v1/health`, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(3500),
    });

    const bodyText = await upstream.text();
    let payload: unknown;
    try {
      payload = bodyText ? JSON.parse(bodyText) : {};
    } catch {
      payload = { detail: bodyText || `HTTP ${upstream.status}` };
    }

    return NextResponse.json(payload, { status: upstream.status });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Backend unreachable";
    return NextResponse.json(
      { status: "unreachable", model_loaded: false, detail: `Unable to reach ${origin}: ${message}` },
      { status: 503 }
    );
  }
}
