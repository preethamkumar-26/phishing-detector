export interface ParsedEmlResult {
  subject?: string;
  from?: string;
  replyTo?: string;
  body: string;
  headers?: string;
  urls?: string[];
}

function getHeaderParam(headerValue: string, paramName: string): string | undefined {
  const re = new RegExp(`${paramName}\\s*=\\s*(?:"([^"]+)"|'([^']+)'|([^;\\s]+))`, "i");
  const match = headerValue.match(re);
  return (match?.[1] || match?.[2] || match?.[3])?.trim();
}

function parseHeadersBlock(rawHeaderBlock: string): {
  unfolded: string;
  get: (name: string) => string;
} {
  const unfolded = rawHeaderBlock.replace(/\r?\n[ \t]+/g, " ");
  const get = (name: string): string => {
    const match = unfolded.match(new RegExp(`^${name}:\\s*(.*)$`, "im"));
    return match?.[1]?.trim() ?? "";
  };
  return { unfolded, get };
}

function decodeBase64ToBytes(raw: string): Uint8Array {
  const cleaned = raw.replace(/\s+/g, "");
  if (!cleaned) return new Uint8Array(0);
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBytes(bytes: Uint8Array, charset = "utf-8"): string {
  const normalized = charset.trim().toLowerCase() || "utf-8";
  try {
    return new TextDecoder(normalized, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

function decodeQuotedPrintableBytes(raw: string): Uint8Array {
  const unwrapped = raw.replace(/=\r?\n/g, "");
  const out: number[] = [];
  for (let i = 0; i < unwrapped.length; i++) {
    if (
      unwrapped[i] === "=" &&
      i + 2 < unwrapped.length &&
      /^[0-9A-Fa-f]{2}$/.test(unwrapped.slice(i + 1, i + 3))
    ) {
      out.push(parseInt(unwrapped.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(unwrapped.charCodeAt(i) & 0xff);
    }
  }
  return new Uint8Array(out);
}

export function decodeRfc2047(value: string): string {
  if (!value || !value.includes("=?")) return value;
  const cleaned = value.replace(/\?=\s+=\?/g, "?==?");
  return cleaned.replace(
    /=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi,
    (_full, charset: string, encoding: string, payload: string) => {
      try {
        if (encoding.toUpperCase() === "B") {
          return decodeBytes(decodeBase64ToBytes(payload), charset);
        }
        const qp = payload.replace(/_/g, " ");
        return decodeBytes(decodeQuotedPrintableBytes(qp), charset);
      } catch {
        return _full;
      }
    }
  );
}

function decodePartBody(rawBody: string, transferEncoding: string, charset: string): string {
  const enc = transferEncoding.trim().toLowerCase();
  if (enc === "base64") {
    try {
      return decodeBytes(decodeBase64ToBytes(rawBody), charset);
    } catch {
      return rawBody;
    }
  }
  if (enc === "quoted-printable") {
    try {
      return decodeBytes(decodeQuotedPrintableBytes(rawBody), charset);
    } catch {
      return rawBody;
    }
  }
  return rawBody;
}

export function stripInlineDataUris(text: string): string {
  return text.replace(
    /data:[a-z0-9/+.-]+(?:;[a-z0-9=_-]+)*;base64,[A-Za-z0-9+/=]+(?:\r?\n[ \t]*(?=[A-Za-z0-9+/=]{40,})[A-Za-z0-9+/=]+)*/gi,
    "[inline-media]"
  );
}

/**
 * Returns true when raw text unambiguously appears to be RFC 5322 / MIME email
 * source (either full headers with MIME-Version / Content-Type, or a raw MIME
 * multipart boundary stream with Content-* part headers) rather than normal prose.
 */
export function looksLikeRawMimeEmail(txt: string): boolean {
  if (!txt || txt.length < 40) return false;
  const trimmed = txt.trimStart();
  const { headerBlock } = splitEntityHeaderAndBody(trimmed);
  const { unfolded } = parseHeadersBlock(headerBlock);

  if (
    (/^(?:mime-version|content-type):/im.test(unfolded) &&
      /^(?:from|subject|received|return-path|to|date|message-id):/im.test(unfolded)) ||
    /^content-type:\s*multipart\/[^\n]*boundary\s*=/im.test(unfolded)
  ) {
    return true;
  }

  return /^--[A-Za-z0-9'()+_,\-./:=?]{4,72}[ \t]*\r?\nContent-(?:Type|Disposition|Transfer-Encoding):/m.test(
    trimmed
  );
}

function extractHtmlLinksAndText(html: string): { text: string; urls: string[] } {
  const cleanedHtml = stripInlineDataUris(html);
  const urls: string[] = [];
  const seen = new Set<string>();
  const hrefRe = /href\s*=\s*(?:"(https?:\/\/[^"]+)"|'(https?:\/\/[^']+)')/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(cleanedHtml)) !== null) {
    const url = (match[1] || match[2] || "").trim();
    if (url && !seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }

  const text = cleanedHtml
    .replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { text, urls };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitEntityHeaderAndBody(rawEntity: string): { headerBlock: string; bodyBlock: string } {
  const match = rawEntity.match(/\r?\n\r?\n/);
  if (!match || match.index === undefined) {
    return { headerBlock: "", bodyBlock: rawEntity };
  }
  return {
    headerBlock: rawEntity.slice(0, match.index),
    bodyBlock: rawEntity.slice(match.index + match[0].length),
  };
}

function collectMimeTextParts(
  headerBlock: string,
  bodyBlock: string,
  plainParts: string[],
  htmlParts: string[],
  extractedUrls: string[],
  depth = 0
): void {
  if (depth > 8) return;
  const { get } = parseHeadersBlock(headerBlock);
  const contentTypeHeader = get("Content-Type") || "text/plain; charset=utf-8";
  const contentDisposition = get("Content-Disposition").toLowerCase();
  const transferEncoding = get("Content-Transfer-Encoding");
  const mimeType = contentTypeHeader.split(";")[0].trim().toLowerCase() || "text/plain";
  const charset = getHeaderParam(contentTypeHeader, "charset") || "utf-8";

  // Recurse into multipart containers
  if (mimeType.startsWith("multipart/")) {
    const boundary = getHeaderParam(contentTypeHeader, "boundary");
    if (!boundary) return;
    const escapedBoundary = escapeRegExp(boundary);
    const delimiterRe = new RegExp(`(?:^|\\r?\\n)--${escapedBoundary}(--)?[ \\t]*(?:\\r?\\n|$)`);
    const parts = bodyBlock.split(new RegExp(`(?:^|\\r?\\n)--${escapedBoundary}[ \\t]*\\r?\\n`));
    // First element before boundary is MIME preamble; last part ends at --boundary--
    for (let i = 1; i < parts.length; i++) {
      let segment = parts[i];
      const endMarker = segment.search(new RegExp(`(?:^|\\r?\\n)--${escapedBoundary}--`));
      if (endMarker !== -1) {
        segment = segment.slice(0, endMarker);
      } else if (delimiterRe.test(segment)) {
        // Trim any trailing empty closing section if unsplit
      }
      if (!segment.trim()) continue;
      const { headerBlock: childHeader, bodyBlock: childBody } = splitEntityHeaderAndBody(segment);
      collectMimeTextParts(childHeader, childBody, plainParts, htmlParts, extractedUrls, depth + 1);
    }
    return;
  }

  // Attachments and non-text binary parts (images, PDFs, archives, etc.) are intentionally excluded
  if (contentDisposition.startsWith("attachment")) {
    return;
  }
  if (mimeType !== "text/plain" && mimeType !== "text/html") {
    return;
  }

  const decoded = stripInlineDataUris(decodePartBody(bodyBlock, transferEncoding, charset)).trim();
  if (!decoded) return;

  if (mimeType === "text/plain") {
    plainParts.push(decoded);
  } else {
    const { text, urls } = extractHtmlLinksAndText(decoded);
    if (text) htmlParts.push(text);
    for (const u of urls) {
      if (!extractedUrls.includes(u)) extractedUrls.push(u);
    }
  }
}

export function parseEml(txt: string): ParsedEmlResult {
  const trimmed = txt.trimStart();
  const fragmentMatch = trimmed.match(
    /^--([A-Za-z0-9'()+_,\-./:=?]{4,72})[ \t]*\r?\nContent-(?:Type|Disposition|Transfer-Encoding):/
  );

  const { headerBlock, bodyBlock } = splitEntityHeaderAndBody(txt);
  const { unfolded, get } = parseHeadersBlock(headerBlock);

  const hasHeaderBlock =
    !fragmentMatch &&
    /^(from|subject|received|return-path|mime-version|content-type|delivered-to):/im.test(unfolded);

  let effectiveHeaderBlock = headerBlock;
  let effectiveBodyBlock = bodyBlock;
  let usingSyntheticHeader = false;

  if (!hasHeaderBlock) {
    if (!fragmentMatch) {
      return { body: stripInlineDataUris(txt) };
    }
    effectiveHeaderBlock = `MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${fragmentMatch[1]}"`;
    effectiveBodyBlock = trimmed;
    usingSyntheticHeader = true;
  }

  const subject = usingSyntheticHeader ? "" : decodeRfc2047(get("Subject"));
  const from = usingSyntheticHeader ? "" : decodeRfc2047(get("From"));
  const replyTo = usingSyntheticHeader ? "" : decodeRfc2047(get("Reply-To"));

  const plainParts: string[] = [];
  const htmlParts: string[] = [];
  const extractedUrls: string[] = [];

  collectMimeTextParts(effectiveHeaderBlock, effectiveBodyBlock, plainParts, htmlParts, extractedUrls, 0);

  let body = "";
  if (plainParts.length > 0) {
    body = plainParts.join("\n\n").trim();
  } else if (htmlParts.length > 0) {
    body = htmlParts.join("\n\n").trim();
  } else if (!usingSyntheticHeader) {
    // Non-MIME fallback if raw body was plain text with no recognized MIME structure
    const ct = (get("Content-Type") || "text/plain").split(";")[0].trim().toLowerCase();
    if (!ct.startsWith("multipart/") && (ct.startsWith("text/") || !ct)) {
      const fallback = stripInlineDataUris(
        decodePartBody(effectiveBodyBlock, get("Content-Transfer-Encoding"), getHeaderParam(get("Content-Type"), "charset") || "utf-8")
      ).trim();
      body = ct === "text/html" ? extractHtmlLinksAndText(fallback).text : fallback;
    }
  }

  return {
    subject,
    from,
    replyTo,
    body,
    headers: usingSyntheticHeader ? "" : headerBlock.trim(),
    urls: extractedUrls,
  };
}
