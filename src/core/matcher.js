/**
 * Strict artifact identity matcher.
 *
 * Prevents cross-version / cross-channel / cross-arch collisions such as:
 * - NixOS latest-nixos-graphical-x86_64-linux.iso appearing in both nixos-26.05 and nixos-26.11
 * - Debian netinst colliding with DVD-1
 * - Same filename appearing in different mirror paths with unknown channel
 *
 * Rule: any hard conflict immediately disqualifies a candidate (no weighted score override).
 */
import { normalizeArch } from './schema.js';

/**
 * Match a mirror candidate `{ url, filename, dir?, arch?, version? }` against a target artifact.
 * @returns {{ matched: boolean, verdict: 'exact' | 'ambiguous' | 'mismatch', reasons: string[] }}
 */
export function matchMirrorCandidate(artifact, release, candidate, opts = {}) {
  const reasons = [];
  let parsed;
  try { parsed = new URL(candidate.url); } catch {
    return {matched:false,verdict:'mismatch',reasons:['invalid_url']};
  }
  const candFilename = parsed.pathname.replace(/\/download$/, '').split('/').pop();
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (candidate.filename && candidate.filename !== candFilename)) {
    return {matched:false,verdict:'mismatch',reasons:['invalid_location']};
  }

  // 1. Exact filename match (case-sensitive)
  if (candFilename !== artifact.filename) {
    return { matched: false, verdict: 'mismatch', reasons: [`filename_mismatch:${candFilename}!=${artifact.filename}`] };
  }

  // 2. Architecture hard check (if candidate reports arch)
  if (candidate.arch) {
    const targetArch = normalizeArch(artifact.arch);
    const candArch = normalizeArch(candidate.arch);
    if (targetArch !== 'unknown' && candArch !== 'unknown' && targetArch !== candArch) {
      return { matched: false, verdict: 'mismatch', reasons: [`arch_mismatch:${candArch}!=${targetArch}`] };
    }
  }

  // 3. Required path segments (e.g. NixOS channel directory `nixos-26.11`, Ubuntu version `26.04.1`)
  const requiredSegments = opts.requiredPathSegments ?? [];
  const urlPath = parsed.pathname;
  const pathParts = urlPath.split('/').filter(Boolean);

  for (const seg of requiredSegments) {
    // Only these two official aliases encode the version in the ISO basename.
    const host = parsed.hostname;
    const current = (host === 'cdimage.debian.org' && /^\/debian-(?:cd\/current(?:-live)?|live\/current)\//.test(urlPath)) ||
      (host === 'repo-default.voidlinux.org' && urlPath.startsWith('/live/current/'));
    if (current && seg === release.versionKey && candFilename.split('-').includes(seg)) continue;
    // Debian mirrors append "-live" to the exact point release directory.
    if (seg === release.versionKey && candFilename.startsWith('debian-live-' + seg + '-') &&
        pathParts.includes(seg + '-live')) continue;
    // Series/current aliases are safe only with the full release in the exact filename.
    if (host === 'releases.ubuntu.com' && seg === release.versionKey &&
        candFilename.startsWith('ubuntu-' + seg + '-desktop-') &&
        pathParts.includes(seg.split('.').slice(0, 2).join('.'))) continue;
    if (seg === 'kali-' + release.versionKey && candFilename.startsWith('kali-linux-' + release.versionKey + '-') &&
        urlPath.endsWith('/kali-images/current/' + candFilename)) continue;
    if (!pathParts.includes(seg)) {
      return { matched: false, verdict: 'mismatch', reasons: [`missing_path_segment:${seg}`] };
    }
  }

  // 4. Rolling/generic filename safety: `latest-*` MUST carry channel/build path verification
  const isGenericLatest = /^latest[-_]/i.test(artifact.filename) || /current/i.test(artifact.filename);
  if (isGenericLatest) {
    const versionInPath =
      pathParts.some((p) => p === release.versionKey || p === `nixos-${release.versionKey}` || p === release.buildKey);
    const dirMatches = candidate.dir
      ? (candidate.dir === release.versionKey || candidate.dir === `nixos-${release.versionKey}` || candidate.dir === release.buildKey)
      : false;

    if (!versionInPath && !dirMatches && requiredSegments.length === 0) {
      reasons.push('generic_latest_without_channel_proof');
      return { matched: false, verdict: 'ambiguous', reasons };
    }
  }

  // 5. Digest verification if candidate supplies digest
  if (candidate.digest && candidate.algorithm && artifact.digests?.length) {
    const ref = artifact.digests.find((d) => d.algorithm === candidate.algorithm && d.scope === 'download');
    if (ref && ref.digest.toLowerCase() !== candidate.digest.toLowerCase()) {
      return { matched: false, verdict: 'mismatch', reasons: ['digest_conflict'] };
    }
  }

  // 6. Optional known-size check (exact byte equality when both known)
  if (artifact.sizeBytes != null && candidate.sizeBytes != null && artifact.sizeBytes !== candidate.sizeBytes) {
    return { matched: false, verdict: 'mismatch', reasons: [`size_mismatch:${candidate.sizeBytes}!=${artifact.sizeBytes}`] };
  }

  return { matched: true, verdict: 'exact', reasons: [] };
}

/**
 * Deduplicate and classify a list of mirror candidates for an artifact.
 * Keeps exact matches separately from ambiguous/rejected items for quality reporting.
 */
export function filterCandidatesForArtifact(artifact, release, candidates, opts = {}) {
  const accepted = [];
  const ambiguous = [];
  const rejected = [];
  const seenUrls = new Set();

  for (const c of candidates ?? []) {
    if (!c?.url || seenUrls.has(c.url)) continue;
    seenUrls.add(c.url);
    const res = matchMirrorCandidate(artifact, release, c, opts);
    if (res.matched) accepted.push({ ...c, matchVerdict: res.verdict });
    else if (res.verdict === 'ambiguous') ambiguous.push({ ...c, matchReasons: res.reasons });
    else rejected.push({ ...c, matchReasons: res.reasons });
  }
  return { accepted, ambiguous, rejected };
}
