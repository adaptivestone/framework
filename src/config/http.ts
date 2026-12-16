export default {
  port: process.env.HTTP_PORT || 3300,
  hostname: process.env.HTTP_HOST || '0.0.0.0',
  // Allowed CORS origins. Prefer explicit strings (scheme + host), e.g.
  // 'https://app.example.com'. Regexes are matched too — ALWAYS anchor them
  // (`/^https:\/\/([a-z0-9-]+\.)?example\.com$/`), or an unanchored pattern like
  // `/example\.com/` also matches evil-example.com and example.com.attacker.io.
  // `corsDomains: [/./]` reflects EVERY origin — dangerous, dev-only.
  corsDomains: ['http://localhost:3000'],
  // Response headers that browser code on those origins may read (CORS hides
  // all but a few basic ones). `Retry-After` lets a web app show the rate
  // limiter's wait time. Your own array REPLACES this one — keep 'Retry-After'.
  corsExposedHeaders: ['Retry-After'],
  myDomain: process.env.HTTP_DOMAIN || 'http://localhost:3300',
  siteDomain: process.env.FRONT_DOMAIN || 'http://localhost:3000',
  // Standard security response headers, applied to every response (set a value
  // to `null` to omit that header). No `helmet` dependency — four headers don't
  // justify one.
  securityHeaders: {
    enabled: true,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    // Off by default: sending HSTS while also serving plain HTTP in local dev
    // causes confusing browser lock-in. Set e.g.
    // 'max-age=31536000; includeSubDomains' when the app is always behind TLS.
    'Strict-Transport-Security': null as string | null,
  },
  // Limits for request parsing (formidable). Conservative defaults bound
  // unauthenticated requests (formidable's own defaults allow ~200 MB/file with
  // no cap). To change them, copy this file into your app: the global parser
  // runs before any route and answers 413 first, so per-mount RequestParser
  // params cannot raise them.
  // NOTE: `maxFieldsSize` doubles as the total body ceiling for JSON and
  // urlencoded requests. Multipart requests have their own total body ceiling;
  // set it here to override the derived limit (file + field limits and bounded
  // framing/header allowance).
  // An `application/octet-stream` body is one file: RequestParser bounds it by
  // `maxFileSize` (or `maxTotalFileSize`, if lower).
  requestParser: {
    maxFileSize: 20 * 1024 * 1024, // 20 MB per file
    maxTotalFileSize: 50 * 1024 * 1024, // 50 MB across all files
    maxFiles: 10,
    maxFields: 1000,
    maxFieldsSize: 2 * 1024 * 1024, // 2 MB of field data / JSON / urlencoded body
    maxMultipartBodySize: undefined as number | undefined,
    maxMultipartHeaderSize: 16 * 1024, // names and values per part
    // Media types parsed as 'json' or 'urlencoded' in addition to
    // `application/json`, any `+json` type and
    // `application/x-www-form-urlencoded`. Keep these entries when you copy
    // this file into your app.
    mediaTypes: {
      // Browsers send CSP `report-uri` violation reports as JSON.
      'application/csp-report': 'json',
    } as Record<string, 'json' | 'urlencoded'>,
  },
};
