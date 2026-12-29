/**
 * Multi-rule version parsing and comparison.
 * Handles edge cases from the 32-distro registry:
 * - Numeric dot segments: 26.04.10 > 26.04.9, 9.10 > 9.9
 * - Single-integer versions: Linux Mint 27
 * - Mixed separators: GhostBSD 26.3.R15.1p6 vs 26.2-R15.1p6
 * - Public beta identifiers: Haiku R1/beta6 (preserved, not filtered as preview)
 * - Date/build snapshots: CachyOS 261123, TUXEDO 202612231528, Solus 2026-04-18
 * - openSUSE legacy 42.x < 15.x
 */

const PREVIEW_RE = /(?:^|[-_./])(alpha|beta|rc\d*|pre|preview|snapshot|daily|nightly|devel|unstable|testing|canary)(?:$|[-_./\d])/i;

/** Return true if a version or filename string looks like a pre-release build. */
export function isPreviewString(str) {
  return PREVIEW_RE.test(String(str || ''));
}

/**
 * Parse a version string into a comparable array of alternating numbers/strings.
 * Normalizes openSUSE 42.x so 15.x / 16.x always sort higher than 42.x.
 */
export function parseSortKey(versionRaw, { distro = null } = {}) {
  let s = String(versionRaw || '').trim();
  if (distro === 'opensuse' && /^42\./.test(s)) {
    s = s.replace(/^42\./, '4.');
  }
  s = s.replace(/^nixos-/i, '').replace(/^kali-/i, '').replace(/^lmde\s+/i, '').replace(/^v(?=\d)/i, '');
  // Split into numeric and non-numeric tokens: "26.3.R15.1p6" -> [26, 3, "r", 15, 1, "p", 6]
  const tokens = s.match(/\d+|[a-z]+/gi) || [];
  return tokens.map((tok) => (/^\d+$/.test(tok) ? Number(tok) : tok.toLowerCase()));
}

/** Compare two sort keys (or raw version strings). Returns <0, 0, or >0. */
export function compareVersions(a, b, opts = {}) {
  const ka = Array.isArray(a) ? a : parseSortKey(a, opts);
  const kb = Array.isArray(b) ? b : parseSortKey(b, opts);
  const len = Math.max(ka.length, kb.length);
  for (let i = 0; i < len; i++) {
    const va = ka[i];
    const vb = kb[i];
    if (va === undefined) return -1;
    if (vb === undefined) return 1;
    if (typeof va === 'number' && typeof vb === 'number') {
      if (va !== vb) return va - vb;
    } else {
      const sa = String(va);
      const sb = String(vb);
      if (sa !== sb) return sa < sb ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Pick top N distinct major series (e.g. Ubuntu 26.10 & 26.04.1, Mint 27 & 22.3).
 * Unlike the old top2ByMajor, single-integer versions like "27" work cleanly.
 */
export function topBySeries(versions, { limit = 2, seriesOf = null, distro = null } = {}) {
  const getSeries = seriesOf ?? ((v) => {
    const parts = String(v).split('.');
    return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : parts[0];
  });
  const best = new Map();
  for (const v of versions) {
    const s = getSeries(v);
    if (!best.has(s) || compareVersions(v, best.get(s), { distro }) > 0) {
      best.set(s, v);
    }
  }
  return [...best.values()].sort((a, b) => compareVersions(b, a, { distro })).slice(0, limit);
}

/** Ubuntu LTS rule: even year .04 releases (22.04, 24.04, 26.04, ...). */
export function isUbuntuLts(version) {
  const m = /^(\d{2})\.04(?:\.\d+)?$/.exec(String(version || ''));
  return !!m && Number(m[1]) % 2 === 0;
}

/** Extract build timestamp / date key from rolling snapshot filenames. */
export function extractBuildKey(str) {
  const s = String(str || '');
  // 12-digit timestamp (e.g. 202612231528)
  const ts12 = s.match(/(\d{12})/);
  if (ts12) return ts12[1];
  // 8-digit date with optional suffix (e.g. 20261025-1825 or 20250202)
  const dt8 = s.match(/(\d{8}(?:-\d{4})?)/);
  if (dt8) return dt8[1];
  // Dotted/dashed date (e.g. 2026.08.15 or 2026-04-18)
  const dtSep = s.match(/(\d{4}[.-]\d{2}[.-]\d{2})/);
  if (dtSep) return dtSep[1].replace(/\./g, '-');
  // 6-digit YYMMDD (e.g. 261123)
  const dt6 = s.match(/(?:^|[-_/])(\d{6})(?:$|[-_/.])/);
  if (dt6) return dt6[1];
  return null;
}
