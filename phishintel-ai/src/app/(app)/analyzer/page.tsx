"use client";

import React, { useState, useMemo, useRef, useEffect, useCallback, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  usePhishGuard,
  SAMPLE_EMAILS,
  ScanDecision,
  ScanItem,
  buildInitialScans,
} from "@/context/PhishGuardContext";
import {
  BackendScanError,
  buildAnalyzeRequestBody,
  validateAnalyzeRequestBody,
} from "@/lib/backendDiscovery";
import {
  looksLikeRawMimeEmail,
  parseEml as parseEmlDocument,
  stripInlineDataUris,
} from "@/lib/emlParser";

const ANALYZER_SAMPLES = {
  phish: 4, // "Your Meridian Bank account has been locked"
  bec: 7,   // "Immediate wire transfer needed — confidential"
  safe: 3,  // "Your November e-statement is ready"
};

const STEPS = [
  ["Parse & normalise", "MIME · Header extraction"],
  ["Multi-branch encoding", "DeBERTa-v3 (256d) + 3×32d"],
  ["Availability gating", "g_t, g_u, g_s, g_l estimation"],
  ["Hierarchical fusion", "h_fused = Σ g_i z_i · DANN"],
  ["Offline verification", "Tranco · Domain & header fusion"],
];

const DECISION_META: Record<
  ScanDecision,
  { label: string; className: string; color: string }
> = {
  PHISHING: {
    label: "Phishing",
    className: "dec phish",
    color: "#FF7A52",
  },
  SUSPICIOUS: {
    label: "Suspicious · verify sender",
    className: "dec",
    color: "#F5B041",
  },
  SAFE: {
    label: "Safe · legitimate",
    className: "dec safe",
    color: "#3FC891",
  },
};

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'\])]+/gi;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const fmtAbs = (ts: number) => {
  const d = new Date(ts);
  return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()} · ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default function AnalyzerPage() {
  return (
    <Suspense fallback={null}>
      <AnalyzerContent />
    </Suspense>
  );
}

function AnalyzerContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const loadId = searchParams.get("load");
  const appliedLoadRef = useRef<string | null>(null);

  const { runScan, settings, setSelectedScanId, showToast, formatP, scans } = usePhishGuard();

  const [subject, setSubject] = useState("");
  const [from, setFrom] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [body, setBody] = useState("");
  const [urls, setUrls] = useState("");
  const [headers, setHeaders] = useState("");

  const [activeSample, setActiveSample] = useState<string | null>(null);
  const [headersOpen, setHeadersOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [currentStep, setCurrentStep] = useState<number>(-1);
  const [scanResult, setScanResult] = useState<ScanItem | null>(null);
  const [loadedFromScanId, setLoadedFromScanId] = useState<string | null>(null);
  const [loadNotice, setLoadNotice] = useState<{ message: string; type: "info" | "warning" } | null>(null);
  const [analysisError, setAnalysisError] = useState<{
    message: string;
    fields?: string[];
    correlationId?: string;
    retryable?: boolean;
  } | null>(null);
  const [isLoadingScan, setIsLoadingScan] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const submitAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      submitAbortRef.current?.abort();
    };
  }, []);

  // Extracted URLs from subject and body
  const detectedUrls = useMemo(() => {
    const raw = (subject + "\n" + body).match(URL_RE) || [];
    const extra = urls.split(/\s+/).filter(Boolean);
    const combined = [...raw, ...extra].map((u) => u.replace(/[.,;:!?)\]]+$/, ""));
    return Array.from(new Set(combined));
  }, [subject, body, urls]);

  // Headers line count
  const headerLinesCount = useMemo(() => {
    return (headers.match(/^[A-Za-z-]+:/gm) || []).length;
  }, [headers]);

  // Handle handoff from Scan History (?load=<scanId>)
  useEffect(() => {
    if (!loadId) return;
    if (appliedLoadRef.current === loadId) return;
    appliedLoadRef.current = loadId;

    setIsLoadingScan(true);

    const resolveScan = async () => {
      // 1. Check loaded scans from context
      let target: ScanItem | undefined = scans.find((s) => s.id === loadId);

      // 2. Check localStorage if scans state has not populated yet
      if (!target) {
        try {
          const raw = localStorage.getItem("pg.scans");
          if (raw) {
            const parsed: ScanItem[] = JSON.parse(raw);
            target = parsed.find((s) => s.id === loadId);
          }
        } catch {}
      }

      // 3. Check reference sample scans
      if (!target) {
        const initial = buildInitialScans(settings.T);
        target = initial.find((s) => s.id === loadId);
      }

      // 4. Check backend API for user scans
      if (!target) {
        try {
          const res = await fetch(`/api/account/scan?scanId=${encodeURIComponent(loadId)}`);
          if (res.ok) {
            const data = await res.json();
            if (data?.scan) {
              target = data.scan;
            }
          }
        } catch {}
      }

      if (target) {
        const email = target.email;
        const hasBody = Boolean(email?.body && email.body.trim());

        setSubject(email?.subject || "");
        setFrom(email?.from || "");
        setReplyTo(email?.replyTo || "");
        setBody(email?.body || "");
        setUrls(Array.isArray(target.urls) ? target.urls.join(" ") : "");
        setHeaders(email?.headers || "");
        if (email?.headers) setHeadersOpen(true);
        setActiveSample(null);
        setScanResult(target);
        setLoadedFromScanId(target.id);

        if (!hasBody) {
          setLoadNotice({
            message: "Original message wasn't saved for this scan.",
            type: "warning",
          });
        } else {
          setLoadNotice(null);
          showToast(`Loaded scan ${target.id} into analyzer`);
        }
      } else {
        setLoadNotice({
          message: "That scan is no longer available",
          type: "warning",
        });
      }

      setIsLoadingScan(false);
      // Clean up query param without page reload
      router.replace("/analyzer");
    };

    resolveScan();
  }, [loadId, router, scans, settings.T, showToast]);

  // Fill form with sample
  const handleLoadSample = (sampleKey: "phish" | "bec" | "safe") => {
    setActiveSample(sampleKey);
    setLoadedFromScanId(null);
    setLoadNotice(null);
    setAnalysisError(null);
    const s = SAMPLE_EMAILS[ANALYZER_SAMPLES[sampleKey]];
    setSubject(s.subject || "");
    setFrom(s.from || "");
    setReplyTo(s.replyTo || "");
    setBody(s.body || "");
    setUrls("");
    setHeaders(s.headers || "");
    if (s.headers) setHeadersOpen(true);
  };

  // Clear form
  const handleClear = () => {
    setSubject("");
    setFrom("");
    setReplyTo("");
    setBody("");
    setUrls("");
    setHeaders("");
    setActiveSample(null);
    setScanResult(null);
    setLoadedFromScanId(null);
    setLoadNotice(null);
    setAnalysisError(null);
    appliedLoadRef.current = null;
    bodyTextareaRef.current?.focus();
  };

  // Eml parser (delegates to RFC-compliant recursive MIME parser, stripping binary attachments)
  const parseEml = (txt: string) => parseEmlDocument(txt);

  const applyParsedEml = (
    parsed: ReturnType<typeof parseEmlDocument>,
    preserveExistingFields = false
  ) => {
    setSubject((prev) => (preserveExistingFields ? prev || parsed.subject || "" : parsed.subject || ""));
    setFrom((prev) => (preserveExistingFields ? prev || parsed.from || "" : parsed.from || ""));
    setReplyTo((prev) => (preserveExistingFields ? prev || parsed.replyTo || "" : parsed.replyTo || ""));
    setBody(parsed.body || "");
    if (parsed.urls?.length) {
      setUrls((prev) => {
        if (!preserveExistingFields || !prev.trim()) {
          return parsed.urls!.join(" ");
        }
        const merged = Array.from(new Set([...prev.split(/\s+/).filter(Boolean), ...parsed.urls!]));
        return merged.join(" ");
      });
    } else if (!preserveExistingFields) {
      setUrls("");
    }
    setHeaders((prev) => {
      const nextHeaders = preserveExistingFields ? prev || parsed.headers || "" : parsed.headers || "";
      if (nextHeaders && (!preserveExistingFields || !prev)) {
        setHeadersOpen(true);
      }
      return nextHeaders;
    });
    setLoadedFromScanId(null);
    setLoadNotice(null);
    setAnalysisError(null);
  };

  const handleFile = (file?: File | null) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      showToast("File is larger than 5 MB. Paste the relevant part instead.", true);
      return;
    }
    const name = file.name.toLowerCase();
    if (!name.endsWith(".eml") && !name.endsWith(".txt")) {
      showToast("Only .eml and .txt email files are allowed.", true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      applyParsedEml(parseEml(String(reader.result)), false);
      showToast("Loaded " + file.name);
    };
    reader.readAsText(file);
  };

  const handleBodyPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData?.getData("text/plain");
    if (!pasted) return;
    if (looksLikeRawMimeEmail(pasted)) {
      e.preventDefault();
      applyParsedEml(parseEml(pasted), true);
      showToast("Extracted message text from pasted MIME / .eml source");
      return;
    }
    const cleaned = stripInlineDataUris(pasted);
    if (cleaned !== pasted) {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart ?? body.length;
      const end = target.selectionEnd ?? body.length;
      setBody(body.slice(0, start) + cleaned + body.slice(end));
      setAnalysisError(null);
      showToast("Stripped embedded base64 media URI from pasted text");
    }
  };

  // Run analysis execution
  const executeScan = useCallback(async () => {
    if (running) return;
    const normalizedBody = looksLikeRawMimeEmail(body)
      ? parseEmlDocument(body).body
      : stripInlineDataUris(body);
    try {
      const candidateBody = buildAnalyzeRequestBody({
        subject,
        sender: from,
        reply_to: replyTo,
        body: normalizedBody,
        urls: urls.split(/\s+/).filter(Boolean),
        headers,
      });
      validateAnalyzeRequestBody(candidateBody);
    } catch (validationErr) {
      const err =
        validationErr instanceof BackendScanError
          ? validationErr
          : new BackendScanError("Add an email subject or body before scanning.", {
              status: 422,
              fieldPaths: ["subject", "body"],
              category: "validation",
            });
      setAnalysisError({
        message: err.message,
        fields: err.fieldPaths.length ? err.fieldPaths : undefined,
        retryable: false,
      });
      showToast(err.message, true);
      bodyTextareaRef.current?.focus();
      return;
    }

    submitAbortRef.current?.abort();
    const controller = new AbortController();
    submitAbortRef.current = controller;

    setRunning(true);
    setScanResult(null);
    setLoadedFromScanId(null);
    setLoadNotice(null);
    setAnalysisError(null);
    setCurrentStep(0);

    const timeoutId = setTimeout(() => controller.abort(), 30_000);
    const progressId = setInterval(() => {
      setCurrentStep((step) => Math.min(step + 1, STEPS.length - 1));
    }, 900);

    try {
      const result = await runScan({
        subject,
        from,
        replyTo,
        body: normalizedBody,
        urls,
        headers,
      }, controller.signal);
      clearInterval(progressId);
      setCurrentStep(STEPS.length - 1);
      setScanResult(result);
      if (settings.jump) {
        setSelectedScanId(result.id);
        router.push("/explainability");
      }
    } catch (error: unknown) {
      clearInterval(progressId);
      if (error instanceof Error && error.name === "AbortError" && submitAbortRef.current !== controller) {
        return;
      }
      const message =
        error instanceof Error && error.name === "AbortError"
          ? "Request timed out. Model inference took longer than 30 seconds."
          : error instanceof Error
            ? error.message
            : "Analysis encountered an error.";

      if (error instanceof BackendScanError) {
        setAnalysisError({
          message: error.message,
          fields: error.fieldPaths.length ? error.fieldPaths : undefined,
          correlationId: error.correlationId,
          retryable:
            error.category === "network" ||
            error.category === "server" ||
            error.category === "service_unavailable",
        });
      } else {
        setAnalysisError({
          message,
          retryable: error instanceof Error && error.name === "AbortError",
        });
      }

      showToast(message, true);
      setCurrentStep(-1);
    } finally {
      if (submitAbortRef.current === controller) {
        submitAbortRef.current = null;
      }
      clearTimeout(timeoutId);
      clearInterval(progressId);
      setRunning(false);
      setCurrentStep(-1);
    }
  }, [body, from, headers, replyTo, router, runScan, running, setSelectedScanId, settings.jump, showToast, subject, urls]);

  // Keyboard shortcut Ctrl+Enter
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        executeScan();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [executeScan]);

  const topIndicatorsList = useMemo(() => {
    if (!scanResult) return [];
    return (scanResult.indicators || [])
      .filter((ind) => (ind.score_impact ?? 0) > 0)
      .sort((a, b) => (b.score_impact ?? 0) - (a.score_impact ?? 0))
      .slice(0, 6);
  }, [scanResult]);

  const positiveSignalsList = useMemo(() => {
    if (!scanResult) return [];
    return (scanResult.indicators || [])
      .filter((ind) => (ind.score_impact ?? 0) === 0 && ind.severity === "low")
      .slice(0, 4);
  }, [scanResult]);

  const decisionMeta = scanResult
    ? DECISION_META[scanResult.decision] ?? DECISION_META.SAFE
    : null;

  // Semi-circular gauge SVG calculation
  const gaugeSvg = useMemo(() => {
    if (!scanResult) return null;
    const P = scanResult.P;
    const T = scanResult.T;
    const cx = 90, cy = 86, r = 70;
    const pt = (p: number) => [
      cx - r * Math.cos(Math.PI * p),
      cy - r * Math.sin(Math.PI * p),
    ];
    const [x1, y1] = pt(Math.max(0.001, P));
    const [tx, ty] = pt(T);
    const [tx2, ty2] = [
      cx - (r + 9) * Math.cos(Math.PI * T),
      cy - (r + 9) * Math.sin(Math.PI * T),
    ];
    const col = (DECISION_META[scanResult.decision] ?? DECISION_META.SAFE).color;

    return (
      <svg width="180" height="104" viewBox="0 0 180 104" aria-hidden="true">
        <path d={`M${cx - r} ${cy} A${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke="rgba(236,238,229,.08)" strokeWidth="8" />
        <path d={`M${cx - r} ${cy} A${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`} fill="none" stroke={col} strokeWidth="8" />
        <line x1={tx} y1={ty} x2={tx2} y2={ty2} stroke="#ECEEE5" strokeWidth="1.5" />
        <text x={tx2} y={ty2 - 4} textAnchor="middle" fill="#8C9388" fontFamily="var(--font-jetbrains-mono), monospace" fontSize="9">
          T
        </text>
        <text x={cx} y={cy - 8} textAnchor="middle" fill="#ECEEE5" fontFamily="var(--font-outfit), Outfit, system-ui" fontWeight="300" fontSize="28">
          {formatP(P)}
        </text>
        <text x={cx} y={cy + 12} textAnchor="middle" fill="#8C9388" fontFamily="var(--font-outfit), Outfit, system-ui" fontSize="10.5">
          P_phish
        </text>
      </svg>
    );
  }, [formatP, scanResult]);

  // Copy summary
  const handleCopySummary = () => {
    if (!scanResult) return;
    const rawNote =
      typeof scanResult.rawModelProbability === "number"
        ? ` · raw PAHF ${scanResult.rawModelProbability.toFixed(3)}`
        : "";
    const txt = `${scanResult.id} · ${scanResult.decision} · P_phish ${scanResult.P.toFixed(3)} (T ${scanResult.T.toFixed(2)}${rawNote}) · ${scanResult.engine}\nSubject: ${scanResult.email.subject}\nFrom: ${scanResult.email.from}\nIndicators: ${topIndicatorsList.map((r) => r.id + " " + r.title).join("; ") || "none"}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(txt).then(
        () => showToast("Summary copied"),
        () => showToast("Clipboard not available", true)
      );
    }
  };

  const handleOpenExplanation = () => {
    if (!scanResult) return;
    setSelectedScanId(scanResult.id);
    router.push("/explainability");
  };

  return (
    <div>
      {/* Page Header */}
      <div className="ph">
        <div>
          <h1>Email analyzer</h1>
          <p>
            Submit an email. Subject, body, sender, reply-to, URLs and headers are parsed and evaluated across PAHF-Net modalities and offline domain verification.
          </p>
        </div>
        <div className="actions">
          <div className="seg" role="group" aria-label="Load example text">
            <button
              type="button"
              className={activeSample === "phish" ? "on" : ""}
              onClick={() => handleLoadSample("phish")}
              title="Load example phishing email text"
            >
              Example: Phishing
            </button>
            <button
              type="button"
              className={activeSample === "bec" ? "on" : ""}
              onClick={() => handleLoadSample("bec")}
              title="Load example BEC email text"
            >
              Example: BEC
            </button>
            <button
              type="button"
              className={activeSample === "safe" ? "on" : ""}
              onClick={() => handleLoadSample("safe")}
              title="Load example legitimate email text"
            >
              Example: Legitimate
            </button>
          </div>
        </div>
      </div>

      {/* Main Two-Column Analyzer Grid */}
      <div className="az">
        {/* Left Column: Input Form Card */}
        <div className={`card ${isLoadingScan ? "opacity-60 pointer-events-none" : ""}`} style={{ position: "relative" }}>
          {/* Notice Banner */}
          {loadNotice && (
            <div
              role="alert"
              className="load-notice"
              style={{
                padding: "10px 14px",
                borderRadius: 8,
                marginBottom: 16,
                background: loadNotice.type === "warning" ? "rgba(239, 68, 68, 0.12)" : "rgba(59, 130, 246, 0.12)",
                border: loadNotice.type === "warning" ? "1px solid rgba(239, 68, 68, 0.35)" : "1px solid rgba(59, 130, 246, 0.35)",
                color: loadNotice.type === "warning" ? "#fca5a5" : "#93c5fd",
                fontSize: "13px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <span>{loadNotice.message}</span>
              <button
                type="button"
                onClick={() => setLoadNotice(null)}
                style={{
                  background: "none",
                  border: "none",
                  color: "inherit",
                  cursor: "pointer",
                  padding: "0 4px",
                  fontSize: "18px",
                  lineHeight: 1,
                }}
                aria-label="Dismiss notice"
              >
                ×
              </button>
            </div>
          )}

          {analysisError && (
            <div
              role="alert"
              className="load-notice"
              style={{
                padding: "12px 14px",
                borderRadius: 8,
                marginBottom: 16,
                background: "rgba(216, 69, 43, 0.12)",
                border: "1px solid rgba(216, 69, 43, 0.38)",
                color: "var(--ink, #1C1F1A)",
                fontSize: "13px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{analysisError.message}</div>
                {(analysisError.fields?.length || analysisError.correlationId) && (
                  <div className="mono muted" style={{ fontSize: "11.5px", marginTop: 4 }}>
                    {analysisError.fields?.length
                      ? `Fields: ${analysisError.fields.join(", ")}`
                      : ""}
                    {analysisError.fields?.length && analysisError.correlationId ? " · " : ""}
                    {analysisError.correlationId ? `Ref: ${analysisError.correlationId}` : ""}
                  </div>
                )}
              </div>
              <div className="row" style={{ gap: 8 }}>
                {analysisError.retryable && (
                  <button
                    type="button"
                    className="btn btn-line btn-sm"
                    disabled={running}
                    onClick={executeScan}
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAnalysisError(null)}
                  style={{
                    background: "none",
                    border: "none",
                    color: "inherit",
                    cursor: "pointer",
                    padding: "0 4px",
                    fontSize: "18px",
                    lineHeight: 1,
                  }}
                  aria-label="Dismiss error"
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {/* File Dropzone */}
          <div
            className={`drop ${isDragOver ? "over" : ""}`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setIsDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              if (e.dataTransfer.files?.[0]) handleFile(e.dataTransfer.files[0]);
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            aria-label="Upload email file"
          >
            <span className="ico" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M12 16V4m0 0-4 4m4-4 4 4" />
                <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
              </svg>
            </span>
            <span>
              <b>Drop an .eml or .txt file</b> or browse
              <br />
              <span className="muted" style={{ fontSize: "12px" }}>
                Headers and body are read in this browser. Attachments are not scanned.
              </span>
            </span>
            <input
              type="file"
              ref={fileInputRef}
              accept=".eml,.txt,message/rfc822,text/plain"
              className="sr"
              onChange={(e) => {
                handleFile(e.target.files?.[0]);
                e.currentTarget.value = "";
              }}
            />
          </div>

          <div className="stack" style={{ marginTop: 16 }}>
            {/* Subject */}
            <div className="field">
              <label htmlFor="f-subject">Subject</label>
              <input
                className="input"
                id="f-subject"
                autoComplete="off"
                placeholder="e.g. Action required: confirm your account"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </div>

            {/* From & Reply-To */}
            <div className="grid g2">
              <div className="field">
                <label htmlFor="f-from">From</label>
                <input
                  className="input mono"
                  id="f-from"
                  autoComplete="off"
                  placeholder="Display Name <sender@domain.com>"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="f-reply">Reply-To</label>
                <input
                  className="input mono"
                  id="f-reply"
                  autoComplete="off"
                  placeholder="optional"
                  value={replyTo}
                  onChange={(e) => setReplyTo(e.target.value)}
                />
              </div>
            </div>

            {/* Body */}
            <div className="field">
              <div className="row between">
                <label htmlFor="f-body" className="lbl">
                  Body <span className="muted">· HTML or plain text</span>
                </label>
                <span className="mono muted" style={{ fontSize: "11px" }}>
                  {body.length.toLocaleString()} chars
                </span>
              </div>
              <textarea
                className="textarea"
                id="f-body"
                ref={bodyTextareaRef}
                rows={10}
                placeholder="Paste the message body. HTML is converted to text before analysis."
                value={body}
                onChange={(e) => setBody(e.target.value)}
                onPaste={handleBodyPaste}
              />
            </div>

            {/* URLs */}
            <div className="field">
              <span className="lbl">
                URLs <span className="muted">· extracted automatically, add more below</span>
              </span>
              <div className="url-chips">
                {detectedUrls.length ? (
                  detectedUrls.map((u, i) => (
                    <span key={i} className="tag" title={u}>
                      {u.length > 60 ? u.slice(0, 57) + "…" : u}
                    </span>
                  ))
                ) : (
                  <span className="muted" style={{ fontSize: "12px" }}>
                    No URLs detected yet.
                  </span>
                )}
              </div>
              <input
                className="input mono"
                id="f-urls"
                autoComplete="off"
                placeholder="Additional URLs, space-separated"
                value={urls}
                onChange={(e) => setUrls(e.target.value)}
              />
            </div>

            {/* Raw Headers collapsible */}
            <div>
              <button
                type="button"
                className="collapse-btn"
                aria-expanded={headersOpen}
                onClick={() => setHeadersOpen(!headersOpen)}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  style={{ transform: headersOpen ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}
                >
                  <path d="m9 6 6 6-6 6" />
                </svg>
                Raw headers <span className="mono">{headerLinesCount ? `· ${headerLinesCount} lines` : ""}</span>
              </button>
              {headersOpen && (
                <div style={{ marginTop: 8 }}>
                  <textarea
                    className="textarea mono"
                    id="f-headers"
                    rows={5}
                    placeholder={"Authentication-Results: spf=pass; dkim=pass; dmarc=pass\nReceived: …\nReturn-Path: <…>\nList-Unsubscribe: <…>"}
                    value={headers}
                    onChange={(e) => setHeaders(e.target.value)}
                  />
                </div>
              )}
            </div>

            {/* Bottom Controls */}
            <div
              className="row between wrap"
              style={{
                borderTop: "1px solid var(--line-2)",
                marginTop: 4,
                paddingTop: 16,
              }}
            >
              <p className="note" style={{ margin: 0, maxWidth: 360 }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <rect x="4" y="10" width="16" height="11" rx="2" />
                  <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                </svg>
                <span>
                  {settings.useService && settings.endpoint
                    ? "Content is sent to the configured local model service for offline scoring."
                    : "Content stays in this browser. No model service is configured."}
                </span>
              </p>

              <div className="row">
                <button type="button" className="btn btn-line" onClick={handleClear}>
                  Clear
                </button>
                <button
                  type="button"
                  className="btn btn-accent"
                  disabled={running}
                  onClick={executeScan}
                >
                  Analyse{" "}
                  <kbd
                    style={{
                      background: "rgba(255,255,255,.18)",
                      borderColor: "rgba(255,255,255,.25)",
                      color: "#fff",
                    }}
                  >
                    Ctrl ↵
                  </kbd>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Dark Result Panel */}
        <div className="panel-dark result" aria-live="polite">
          {/* Running progress view */}
          {running && (
            <>
              <div className="eyebrow" style={{ color: "var(--dark-muted)" }}>
                Analysing
              </div>
              <div className="steps">
                {STEPS.map((s, i) => {
                  const isRun = currentStep === i;
                  const isDone = currentStep > i;
                  return (
                    <div
                      key={i}
                      className={`step ${isRun ? "run" : ""} ${isDone ? "done" : ""}`}
                    >
                      <span className="dot" />
                      {s[0]}
                      <span className="mono">{s[1]}</span>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Empty state */}
          {!running && !scanResult && (
            <div className="empty">
              <div className="rings" />
              <h4>Awaiting a message</h4>
              <p>
                Paste an email, drop an .eml file or load a sample. The decision, score and evidence appear here.
              </p>
            </div>
          )}

          {/* Result view */}
          {!running && scanResult && decisionMeta && (
            <>
              {loadedFromScanId && (
                <div
                  className="badge-loaded-scan"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    background: "rgba(99, 102, 241, 0.18)",
                    border: "1px solid rgba(99, 102, 241, 0.4)",
                    color: "#c7d2fe",
                    borderRadius: 6,
                    padding: "4px 10px",
                    fontSize: "11.5px",
                    fontFamily: "var(--font-jetbrains-mono), monospace",
                    marginBottom: 14,
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  Loaded from scan {loadedFromScanId} · stored result
                </div>
              )}
              <div className="res-top">
                <div>
                  <div className="eyebrow" style={{ color: "var(--dark-muted)" }}>
                    Decision
                  </div>
                  <div
                    className={decisionMeta.className}
                    style={
                      scanResult.decision === "SUSPICIOUS"
                        ? { color: decisionMeta.color }
                        : undefined
                    }
                  >
                    {decisionMeta.label}
                  </div>
                  <div className="dark-tags">
                    <span
                      className="tag dark"
                      style={
                        scanResult.decision === "SUSPICIOUS"
                          ? { borderColor: "rgba(245, 176, 65, 0.4)", color: "#F5B041" }
                          : undefined
                      }
                    >
                      {scanResult.decision === "PHISHING" ? (
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M12 2.5 1.5 21h21L12 2.5Zm1 15h-2v-2h2v2Zm0-4h-2V9h2v4.5Z" />
                        </svg>
                      ) : scanResult.decision === "SUSPICIOUS" ? (
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                          <circle cx="12" cy="12" r="9" />
                          <path d="M12 8v5M12 16.5h.01" />
                        </svg>
                      ) : (
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                          <path d="m5 12.5 4.5 4.5L19 7" />
                        </svg>
                      )}
                      {" "}{scanResult.risk} risk
                    </span>
                    <span className="tag dark">T = {scanResult.T.toFixed(2)}</span>
                    <span className="tag dark">
                      {scanResult.engine === "service" ? `service · ${scanResult.modelVersion}` : "local preview"}
                    </span>
                    {typeof scanResult.rawModelProbability === "number" &&
                      Math.abs(scanResult.rawModelProbability - scanResult.P) >= 0.05 && (
                        <span
                          className="tag dark"
                          title="Raw PAHF-Net text/content score before offline domain & header fusion"
                        >
                          PAHF raw {formatP(scanResult.rawModelProbability)}
                        </span>
                      )}
                  </div>
                </div>
                {gaugeSvg}
              </div>

              <div
                className="row between mono"
                style={{ fontSize: "11px", color: "var(--dark-muted)", padding: "10px 0 0" }}
              >
                <span>{scanResult.id}</span>
                <span>{fmtAbs(scanResult.ts)}</span>
              </div>

              {scanResult.evidenceSummary && (
                <p
                  style={{
                    margin: "10px 0 0",
                    fontSize: "12.5px",
                    lineHeight: 1.5,
                    color: "var(--dark-muted)",
                  }}
                >
                  {scanResult.evidenceSummary}
                </p>
              )}

              {/* PAHF-Net Modality Contributions */}
              <div className="res-sec">
                <h5>
                  <span>PAHF-Net modality contributions</span>
                  <span className="mono">Hierarchical Fusion</span>
                </h5>
                {(["text", "url", "structure", "linguistic"] as const).map((m) => {
                  const dims = { text: 256, url: 32, structure: 32, linguistic: 32 };
                  const labels = {
                    text: "Text (DeBERTa-v3)",
                    url: "URL features",
                    structure: "Structure & layout",
                    linguistic: "Linguistic markers",
                  };
                  const codes = { text: "g_t", url: "g_u", structure: "g_s", linguistic: "g_l" };
                  const val = scanResult.modalityContributions?.[m] ?? 0;
                  const gate = scanResult.gateWeights?.[m] ?? 0;
                  const available = scanResult.availabilityMask?.[m] ?? true;
                  const w = Math.min(50, Math.abs(val) * 100);
                  const pos = "#FF7A52";
                  const neg = "#3FC891";
                  return (
                    <div key={m} className="abl">
                      <span>
                        {labels[m]} <span className="mono" style={{ opacity: 0.6 }}>{codes[m]} · {dims[m]}d</span>
                        {!available && <span className="mono" style={{ marginLeft: 6, fontSize: "10px", color: "var(--dark-muted)" }}>[masked]</span>}
                      </span>
                      <div className="track">
                        <i
                          style={
                            val >= 0
                              ? { left: "50%", width: `${w}%`, background: pos }
                              : { right: "50%", width: `${w}%`, background: neg }
                          }
                        />
                        <i style={{ left: "50%", width: 1, background: "rgba(236,238,229,.25)" }} />
                      </div>
                      <span className="v">
                        {val >= 0 ? "+" : "−"}
                        {Math.abs(val).toFixed(3)}
                        <span style={{ fontSize: "10px", opacity: 0.6, marginLeft: 4 }}>
                          (g={gate.toFixed(2)})
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Top Risk Indicators */}
              <div className="res-sec">
                <h5>
                  <span>Top indicators</span>
                  <span className="mono">
                    {(scanResult.indicators || []).filter((r) => (r.score_impact ?? 0) > 0).length} fired
                  </span>
                </h5>
                {topIndicatorsList.length ? (
                  topIndicatorsList.map((r) => (
                    <div key={r.id} className="ind">
                      <span className="code">{r.id}</span>
                      <div style={{ minWidth: 0 }}>
                        <div>{r.title}</div>
                        {r.description && <div className="h">{String(r.description).slice(0, 110)}</div>}
                      </div>
                      <span className="mono" style={{ marginLeft: "auto", fontSize: "11.5px", color: "var(--dark-muted)" }}>
                        +{r.score_impact}%
                      </span>
                    </div>
                  ))
                ) : (
                  <p style={{ margin: 0, fontSize: "13px", color: "var(--dark-muted)" }}>
                    No risk indicators fired.
                  </p>
                )}
              </div>

              {/* Offline Verification & Trust Signals */}
              {positiveSignalsList.length > 0 && (
                <div className="res-sec">
                  <h5>
                    <span>Offline verification signals</span>
                    <span className="mono" style={{ color: "#3FC891" }}>
                      {positiveSignalsList.length} verified
                    </span>
                  </h5>
                  {positiveSignalsList.map((r) => (
                    <div key={r.id} className="ind">
                      <span
                        className="code"
                        style={{
                          color: "#3FC891",
                          borderColor: "rgba(63, 200, 145, 0.35)",
                        }}
                      >
                        {r.id}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div>{r.title}</div>
                        {r.description && <div className="h">{String(r.description).slice(0, 110)}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Extracted Entities */}
              <div className="res-sec">
                <h5>
                  <span>Extracted entities</span>
                </h5>
                <div className="ent">
                  <span className="tag dark">sector · {scanResult.entities?.sector || "General"}</span>
                  {(scanResult.entities?.amounts || []).map((a, i) => (
                    <span key={i} className="tag dark">
                      amount · {a}
                    </span>
                  ))}
                  {scanResult.entities?.tx && (
                    <span className="tag dark">transaction · {scanResult.entities.tx}</span>
                  )}
                  {(scanResult.entities?.cards || []).map((c, i) => (
                    <span key={i} className="tag dark">
                      card · {c}
                    </span>
                  ))}
                  {(scanResult.entities?.accts || []).map((a, i) => (
                    <span key={i} className="tag dark">
                      account · {a}
                    </span>
                  ))}
                  {(scanResult.entities?.orgs || []).map((o, i) => (
                    <span key={i} className="tag dark">
                      org · {o}
                    </span>
                  ))}
                </div>
              </div>

              {scanResult.engine === "local" && (
                <p className="note" style={{ color: "var(--dark-muted)", margin: "6px 0 0" }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 8v5M12 16h.01" />
                  </svg>
                  <span>
                    Local preview: rule-weighted score over the 68 structured features. The text branch needs trained weights and is not included.
                  </span>
                </p>
              )}

              {/* Action Buttons */}
              <div className="res-actions">
                <button type="button" className="btn btn-accent" onClick={handleOpenExplanation}>
                  Open explanation{" "}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M7 17 17 7M8 7h9v9" />
                  </svg>
                </button>
                <button type="button" className="btn btn-dline" onClick={handleCopySummary}>
                  Copy summary
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}