/**
 * Shared adapter helper utilities.
 * All network access MUST go through ctx.http (bounded, rate-limited, cache-aware).
 */
import { normalizeArch, detectFormat } from '../core/schema.js';
import { parseIndex, splitDirEntries } from '../core/indexer.js';
import { findDigestsForFile } from '../core/checksum.js';
import { parseSortKey } from '../core/version.js';

export function makeTrackResult({ code, label = null, status, releases = [], coverage = null, errors = [] }) {
  return { code, label, status, coverage, releases, errors };
}

export function makeUnavailableTrack(code, label, errorMessage, obs = null) {
  const isDeferred = !!obs?.deferred;
  return makeTrackResult({
    code,
    label,
    status: isDeferred ? 'deferred' : 'unavailable',
    releases: [],
    errors: [errorMessage],
  });
}

export function makeArtifact({
  variant,
  archRaw,
  device = 'generic',
  medium = 'desktop_iso',
  filename,
  sizeBytes = null,
  digests = [],
  auxLinks = {},
  locations = [],
  requiredPathSegments = [],
}) {
  return {
    variant,
    arch: normalizeArch(archRaw),
    archRaw: String(archRaw || ''),
    device,
    medium,
    filename,
    format: detectFormat(filename),
    sizeBytes: sizeBytes != null && Number.isInteger(sizeBytes) && sizeBytes > 0 ? sizeBytes : null,
    digests,
    auxLinks: {
      checksumUrl: auxLinks.checksumUrl ?? null,
      signatureUrl: auxLinks.signatureUrl ?? null,
      torrentUrl: auxLinks.torrentUrl ?? null,
    },
    locations,
    requiredPathSegments,
  };
}

export function makeRelease({
  versionKey,
  versionRaw = null,
  series = null,
  buildKey = 'none',
  channel = 'stable',
  supportKind = 'unknown',
  releasedOn = null,
  supportedUntil = null,
  codename = null,
  distro = null,
  artifacts = [],
  entrypoints = [],
  evidence = null,
}) {
  const raw = versionRaw ?? versionKey;
  return {
    versionKey: String(versionKey),
    versionRaw: String(raw),
    series: series ?? String(versionKey).split('.').slice(0, 2).join('.'),
    buildKey: String(buildKey || 'none'),
    channel,
    supportKind,
    releasedOn,
    supportedUntil,
    codename,
    sortKey: parseSortKey(raw, { distro }),
    artifacts,
    entrypoints,
    evidence,
  };
}

export async function fetchDir(ctx, url, opts = {}) {
  const obs = await ctx.http.getText(url, opts);
  if (!obs.ok) return { ok: false, obs, dirs: [], files: [], entries: [] };
  const { entries } = parseIndex(obs.text, obs.finalUrl || url, obs.contentType);
  const { dirs, files } = splitDirEntries(entries);
  return { ok: true, obs, dirs, files, entries };
}

export async function fetchDigests(ctx, checksumUrl, filename, opts = {}) {
  if (!checksumUrl) return [];
  const obs = await ctx.http.getText(checksumUrl, opts);
  if (!obs.ok) return [];
  return findDigestsForFile(obs.text, filename, {
    scope: opts.scope ?? 'download',
    sourceUrl: checksumUrl,
    signatureStatus: opts.signatureStatus ?? 'unknown',
    defaultAlgorithm: opts.defaultAlgorithm ?? null,
  });
}

/** Extract unique hrefs matching a regex from HTML (supports quoted and unquoted hrefs). */
export function extractHrefs(html, re = null) {
  const out = [];
  const seen = new Set();
  for (const m of String(html || '').matchAll(/\bhref\s*=\s*(?:"([^"#]+)"|'([^'#]+)'|([^\s"'<>#]+))/gi)) {
    const href = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!href) continue;
    if (re && !re.test(href)) continue;
    if (!seen.has(href)) {
      seen.add(href);
      out.push(href);
    }
  }
  return out;
}

/** Safe URL resolution. */
export function resolveUrl(base, href) {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}
