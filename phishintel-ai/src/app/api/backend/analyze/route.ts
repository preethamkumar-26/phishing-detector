import { NextResponse } from "next/server";
import { resolveLocalBackendOrigin } from "@/lib/server/localBackend";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const origin = resolveLocalBackendOrigin();
  const contentType = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (contentType && contentType !== "application/json" && !contentType.endsWith("+json")) {
    return NextResponse.json(
      {
        success: false,
        error: "UnsupportedMediaType",
        code: "UNSUPPORTED_MEDIA_TYPE",
        detail: "Unsupported media type. Expected application/json.",
      },
      { status: 415 }
    );
  }

  const authorization = req.headers.get("authorization");
  if (!authorization) {
    return NextResponse.json(
      { detail: "Authentication required. Please sign in before scanning an email." },
      { status: 401 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ detail: "Invalid request payload." }, { status: 400 });
  }

  const forwardHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    Authorization: authorization,
  };
  const incomingCorrelationId = req.headers.get("x-correlation-id");
  if (incomingCorrelationId) {
    forwardHeaders["X-Correlation-ID"] = incomingCorrelationId;
  }

  try {
    const upstream = await fetch(`${origin}/api/v1/analyze`, {
      method: "POST",
      headers: forwardHeaders,
      body: rawBody,
      cache: "no-store",
      signal: AbortSignal.timeout(28000),
    });

    const responseText = await upstream.text();
    const headers = new Headers();
    for (const headerName of [
      "x-process-time-ms",
      "x-correlation-id",
      "x-model-engine",
      "x-model-version",
    ]) {
      const value = upstream.headers.get(headerName);
      if (value) headers.set(headerName, value);
    }

    try {
      const json = responseText ? JSON.parse(responseText) : {};
      return NextResponse.json(json, { status: upstream.status, headers });
    } catch {
      return NextResponse.json(
        { detail: responseText || `Upstream error HTTP ${upstream.status}` },
        { status: upstream.status, headers }
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Backend unreachable";
    return NextResponse.json(
      { detail: `Unable to reach PhishIntel backend at ${origin}: ${message}` },
      { status: 503 }
    );
  }
}
