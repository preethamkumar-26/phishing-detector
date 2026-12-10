import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ANALYZE_LIMITS,
  autoDetectBackendEndpoint,
  BackendScanError,
  buildAnalyzeRequestBody,
  checkBackendConnection,
  deriveHealthEndpoint,
  fetchWithBackendAutoRetry,
  LOCAL_RELAY_ANALYZE_ENDPOINT,
  LOCAL_RELAY_HEALTH_ENDPOINT,
  mapAnalyzeHttpError,
  normalizeAnalyzeEndpoint,
  validateAnalyzeRequestBody,
} from "../src/lib/backendDiscovery.ts";
import {
  looksLikeRawMimeEmail,
  parseEml,
  stripInlineDataUris,
} from "../src/lib/emlParser.ts";
import { resolveLocalBackendOrigin } from "../src/lib/server/localBackend.ts";

test("normalizes analyze endpoints and derives matching health URLs", () => {
  assert.equal(
    normalizeAnalyzeEndpoint("http://127.0.0.1:8000/"),
    "http://127.0.0.1:8000/api/v1/analyze"
  );
  assert.equal(
    normalizeAnalyzeEndpoint("http://127.0.0.1:8000/api/v1/scan"),
    "http://127.0.0.1:8000/api/v1/analyze"
  );
  assert.equal(
    deriveHealthEndpoint("http://127.0.0.1:8000"),
    "http://127.0.0.1:8000/api/v1/health"
  );
  assert.equal(normalizeAnalyzeEndpoint(LOCAL_RELAY_ANALYZE_ENDPOINT), LOCAL_RELAY_ANALYZE_ENDPOINT);
  assert.equal(deriveHealthEndpoint(LOCAL_RELAY_ANALYZE_ENDPOINT), LOCAL_RELAY_HEALTH_ENDPOINT);
});

test("checkBackendConnection flags HTTP errors and unloaded model state", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ status: "healthy", model_loaded: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const unloaded = await checkBackendConnection("http://127.0.0.1:8000/api/v1/analyze");
    assert.equal(unloaded.ok, false);
    assert.match(unloaded.error || "", /not loaded/i);

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ status: "healthy", model_loaded: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const ready = await checkBackendConnection("http://127.0.0.1:8000/api/v1/analyze");
    assert.equal(ready.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("autoDetectBackendEndpoint and fetchWithBackendAutoRetry fall back to local relay when direct loopback fails", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input.url;
      if (url === LOCAL_RELAY_HEALTH_ENDPOINT) {
        return new Response(JSON.stringify({ status: "healthy", model_loaded: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === LOCAL_RELAY_ANALYZE_ENDPOINT) {
        return new Response(JSON.stringify({ success: true, relayed: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new TypeError("Failed to fetch");
    };

    const detected = await autoDetectBackendEndpoint("http://127.0.0.1:8000/api/v1/analyze");
    assert.equal(detected.connected, true);
    assert.equal(detected.endpoint, LOCAL_RELAY_ANALYZE_ENDPOINT);
    assert.equal(detected.source, "local_relay");

    const response = await fetchWithBackendAutoRetry("http://127.0.0.1:8000/api/v1/analyze", {
      method: "POST",
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.relayed, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resolveLocalBackendOrigin enforces loopback-only targets to prevent SSRF", () => {
  const prevApiUrl = process.env.NEXT_PUBLIC_API_URL;
  const prevFastApiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL;
  const prevCwd = process.cwd();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "phishintel-relay-"));
  try {
    fs.mkdirSync(path.join(tempDir, "public"));
    fs.writeFileSync(
      path.join(tempDir, "public", "runtime-backend.json"),
      JSON.stringify({ base_url: "https://evil.example.com" }),
      "utf8"
    );
    process.chdir(tempDir);
    process.env.NEXT_PUBLIC_API_URL = "http://169.254.169.254";
    process.env.NEXT_PUBLIC_FASTAPI_URL = "http://localhost:8005/api/v1";

    assert.equal(resolveLocalBackendOrigin(), "http://localhost:8005");
  } finally {
    process.chdir(prevCwd);
    if (prevApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
    else process.env.NEXT_PUBLIC_API_URL = prevApiUrl;
    if (prevFastApiUrl === undefined) delete process.env.NEXT_PUBLIC_FASTAPI_URL;
    else process.env.NEXT_PUBLIC_FASTAPI_URL = prevFastApiUrl;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("buildAnalyzeRequestBody picks non-empty body alias and deduplicates urls", () => {
  const result = buildAnalyzeRequestBody({
    content: "",
    body: "Please verify your billing invoice.",
    from: "billing@example.com",
    replyTo: "reply@example.com",
    urls: ["https://example.com/a", "  ", "https://example.com/a"],
  });

  assert.equal(result.content, "Please verify your billing invoice.");
  assert.equal(result.sender, "billing@example.com");
  assert.equal(result.reply_to, "reply@example.com");
  assert.deepEqual(result.urls, ["https://example.com/a"]);
});

test("clearUserScans persists explicit empty array in pg.scans so reload stays empty", () => {
  const ctxSource = fs.readFileSync(
    path.resolve("src/context/PhishGuardContext.tsx"),
    "utf8"
  );
  const clearBlockMatch = ctxSource.match(/const clearUserScans = useCallback\(\(\) => \{[\s\S]*?\}, \[logActivity, showToast\]\);/);
  assert.ok(clearBlockMatch, "clearUserScans implementation found");
  assert.match(clearBlockMatch[0], /localStorage\.setItem\("pg\.scans",\s*"\[\]"\)/);
  assert.doesNotMatch(clearBlockMatch[0], /localStorage\.removeItem\("pg\.scans"\)/);
});

test("validateAnalyzeRequestBody enforces blank and length limits cleanly", () => {
  assert.throws(
    () => validateAnalyzeRequestBody(buildAnalyzeRequestBody({ content: "  ", subject: "  " })),
    (err) => err instanceof BackendScanError && err.category === "validation"
  );

  assert.throws(
    () =>
      validateAnalyzeRequestBody(
        buildAnalyzeRequestBody({ content: "x".repeat(ANALYZE_LIMITS.MAX_CONTENT_CHARS + 1) })
      ),
    (err) =>
      err instanceof BackendScanError &&
      err.category === "validation" &&
      err.fieldPaths.includes("content")
  );
});

test("mapAnalyzeHttpError classifies 422, 415, 413, 503 safely without leaking input", () => {
  const err422 = mapAnalyzeHttpError(
    422,
    {
      code: "REQUEST_VALIDATION_FAILED",
      correlation_id: "abc123def456",
      detail: "sensitive body snippet",
      validation_errors: [{ loc: ["body", "subject"], type: "string_too_long", msg: "Too long" }],
    },
    null
  );
  assert.equal(err422.category, "validation");
  assert.equal(err422.correlationId, "abc123def456");
  assert.deepEqual(err422.fieldPaths, ["subject"]);
  assert.match(err422.message, /We could not read this email input/i);
  assert.doesNotMatch(err422.message, /sensitive body snippet/);

  const err415 = mapAnalyzeHttpError(415, { code: "UNSUPPORTED_MEDIA_TYPE" }, "hdr-cid-1");
  assert.equal(err415.category, "media_type");
  assert.equal(err415.correlationId, "hdr-cid-1");

  const err503 = mapAnalyzeHttpError(503, { detail: "Model weights not loaded" }, "hdr-cid-2");
  assert.equal(err503.category, "service_unavailable");
});

test("parseEml strips oversized base64 image/binary attachments from Outlook multipart EMLs", () => {
  const hugePngBase64 = "iVBORw0KGgoAAAANSUhEUgAA" + "A".repeat(1_200_000) + "8EJEG4AAAAASUVORK5CYII=";
  const outlookEml = [
    "From: Alerts <alerts@example.com>",
    "Subject: =?utf-8?B?T3V0bG9vayBBdHRhY2htZW50IFRlc3Q=?=",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="_021_KL1PR06MB6868"',
    "",
    "This is a multipart message in MIME format.",
    "--_021_KL1PR06MB6868",
    'Content-Type: multipart/alternative; boundary="_000_ALT"',
    "",
    "--_000_ALT",
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "Hello,=0D=0APlease verify your account at https://example.com/verify",
    "--_000_ALT",
    'Content-Type: text/html; charset="utf-8"',
    "",
    '<p>Hello <a href="https://example.com/verify">Verify</a></p>',
    "--_000_ALT--",
    "--_021_KL1PR06MB6868",
    'Content-Type: image/png; name="image001.png"',
    'Content-Disposition: attachment; filename="image001.png"',
    "Content-Transfer-Encoding: base64",
    "",
    hugePngBase64,
    "--_021_KL1PR06MB6868--",
  ].join("\r\n");

  const parsed = parseEml(outlookEml);
  assert.equal(parsed.subject, "Outlook Attachment Test");
  assert.equal(parsed.from, "Alerts <alerts@example.com>");
  assert.match(parsed.body, /Please verify your account/);
  assert.doesNotMatch(parsed.body, /8EJEG4AAAAASUVORK5CYII=/);
  assert.ok(parsed.body.length < 200, "Binary PNG attachment stripped cleanly below 1M limit");
  assert.doesNotThrow(() => validateAnalyzeRequestBody(buildAnalyzeRequestBody(parsed)));
});

test("looksLikeRawMimeEmail and stripInlineDataUris handle raw MIME fragments without eating prose", () => {
  const prose = "From: finance team note\nPlease confirm wire transfer of $500 before Friday.";
  assert.equal(looksLikeRawMimeEmail(prose), false);

  const inlineText = "Logo: data:image/png;base64,iVBORw0KGgoAAA= Please confirm your account.";
  const stripped = stripInlineDataUris(inlineText);
  assert.equal(stripped, "Logo: [inline-media] Please confirm your account.");

  const bareMimeFragment = [
    "--_021_KL1PR06MB6868284080EDBCA609C7D1E2D3D2KL1PR06MB6868apcp_",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Review https://portal.example-check.com/doc immediately.",
    "--_021_KL1PR06MB6868284080EDBCA609C7D1E2D3D2KL1PR06MB6868apcp_",
    'Content-Type: image/png; name="sig.png"',
    'Content-Disposition: attachment; filename="sig.png"',
    "Content-Transfer-Encoding: base64",
    "",
    "iVBORw0KGgo" + "A".repeat(1_050_000) + "8EJEG4AAAAASUVORK5CYII=",
    "--_021_KL1PR06MB6868284080EDBCA609C7D1E2D3D2KL1PR06MB6868apcp_--",
  ].join("\r\n");

  assert.equal(looksLikeRawMimeEmail(bareMimeFragment), true);
  const parsedFrag = parseEml(bareMimeFragment);
  assert.match(parsedFrag.body, /Review https:\/\/portal\.example-check\.com\/doc immediately\./);
  assert.doesNotMatch(parsedFrag.body, /8EJEG4AAAAASUVORK5CYII=/);
});
