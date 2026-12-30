/**
 * Fine-grained incremental merger:
 * track -> release (versionKey, buildKey, channel)
 *       -> artifact (variant, arch, device, medium, filename)
 *       -> locations & digests
 *
 * Guarantees:
 * - `deferred`, `unavailable`, and `parse_error` tracks NEVER delete existing valid data.
 * - `partial` updates merge at artifact/arch/device/variant level — never overwrite/drop
 *   other architectures or variants in the same release.
 * - `withdrawn` marks the track withdrawn and clears active releases immediately.
 */

import { releaseKey, artifactKey } from '../core/identity.js';

function mergeArtifact(prevArt, nextArt) {
  if (!prevArt) return structuredClone(nextArt);

  // Merge locations by URL (keep previous locations not replaced by next)
  const locByUrl = new Map((prevArt.locations ?? []).map((l) => [l.url, l]));
  for (const loc of nextArt.locations ?? []) {
    const prev = locByUrl.get(loc.url);
    locByUrl.set(loc.url, prev ? { ...prev, ...loc } : loc);
  }

  // Merge digests by algorithm:scope:digest (keep both so conflicts are caught by validateBatch)
  const digestKey = (d) => `${d.algorithm}:${d.scope}:${String(d.digest).toLowerCase()}`;
  const digestMap = new Map((prevArt.digests ?? []).map((d) => [digestKey(d), d]));
  for (const d of nextArt.digests ?? []) {
    digestMap.set(digestKey(d), d);
  }

  return {
    ...prevArt,
    ...nextArt,
    legacy: false,
    sizeBytes: nextArt.sizeBytes ?? prevArt.sizeBytes ?? null,
    digests: [...digestMap.values()],
    locations: [...locByUrl.values()],
    auxLinks: {
      checksumUrl: nextArt.auxLinks?.checksumUrl ?? prevArt.auxLinks?.checksumUrl ?? null,
      signatureUrl: nextArt.auxLinks?.signatureUrl ?? prevArt.auxLinks?.signatureUrl ?? null,
      torrentUrl: nextArt.auxLinks?.torrentUrl ?? prevArt.auxLinks?.torrentUrl ?? null,
    },
  };
}

function mergeRelease(prevRel, nextRel, complete = false) {
  if (!prevRel) return structuredClone(nextRel);

  const artMap = new Map((prevRel.artifacts ?? []).map((a) => [artifactKey(a), a]));
  for (const art of nextRel.artifacts ?? []) {
    const k = artifactKey(art);
    // A translated legacy label may have implied an incorrect medium.
    if (!artMap.has(k)) {
      const old = [...artMap.entries()].filter(([,a]) => a.legacy && a.filename === art.filename && a.arch === art.arch);
      if (old.length === 1) {
        artMap.delete(old[0][0]);
        artMap.set(k,old[0][1]);
      }
    }
    const prior = artMap.get(k);
    // Keep historical checksums for conflict detection, never inherit old links
    // or probe results when the upstream listing is complete.
    const base = complete && prior ? { ...prior, locations: [], auxLinks: {} } : prior;
    artMap.set(k, mergeArtifact(base, art));
  }

  const epMap = new Map((prevRel.entrypoints ?? []).map((e) => [`${e.kind}::${e.url}`, e]));
  for (const ep of nextRel.entrypoints ?? []) {
    epMap.set(`${ep.kind}::${ep.url}`, ep);
  }

  return {
    ...prevRel,
    ...nextRel,
    legacy: false,
    releasedOn: nextRel.releasedOn ?? prevRel.releasedOn ?? null,
    supportedUntil: nextRel.supportedUntil ?? prevRel.supportedUntil ?? null,
    codename: nextRel.codename ?? prevRel.codename ?? null,
    artifacts: complete ? (nextRel.artifacts ?? []).map(a => artMap.get(artifactKey(a))) : [...artMap.values()],
    entrypoints: complete ? (nextRel.entrypoints ?? []) : [...epMap.values()],
  };
}

export function mergeDistroResults(prevState = {}, incomingResults = []) {
  const next = structuredClone(prevState);
  const decisions = [];

  for (const result of incomingResults) {
    const slug = result.slug;
    // A failed first discovery must not publish an empty directory entry.
    if (!next[slug] && !result.tracks?.some(t=>t.releases?.length || t.status === 'withdrawn')) continue;
    if (!next[slug]) next[slug] = { slug, tracks: {} };
    const prevTracks = next[slug].tracks;

    for (const track of result.tracks ?? []) {
      const code = track.code;
      const prevTrack = prevTracks[code] ?? null;

      if (track.status === 'withdrawn') {
        prevTracks[code] = { ...track, releases: [], withdrawnAt: new Date().toISOString() };
        decisions.push({ slug, track: code, action: 'withdrawn', reason: 'upstream_withdrawn' });
        continue;
      }

      if (track.status === 'deferred' || track.status === 'unavailable' || track.status === 'parse_error') {
        if (prevTrack) {
          decisions.push({ slug, track: code, action: 'kept_previous', reason: track.status, errors: track.errors });
        } else {
          prevTracks[code] = { ...track };
          decisions.push({ slug, track: code, action: `recorded_${track.status}`, reason: track.status, errors: track.errors });
        }
        continue;
      }

      if (track.status === 'partial' && prevTrack?.releases?.length) {
        const relMap = new Map(prevTrack.releases.map((r) => [releaseKey(r), r]));
        for (const rel of track.releases ?? []) {
          const rk = releaseKey(rel);
          relMap.set(rk, mergeRelease(relMap.get(rk), rel));
        }
        prevTracks[code] = {
          ...prevTrack,
          ...track,
          releases: [...relMap.values()],
        };
        decisions.push({ slug, track: code, action: 'merged_partial_fine', reason: 'partial_update', errors: track.errors });
        continue;
      }

      // Complete update: if empty and we have previous valid data, keep previous
      if (!track.releases?.length && prevTrack?.releases?.length) {
        decisions.push({ slug, track: code, action: 'kept_previous_empty', reason: 'single_empty_result_no_delete' });
        continue;
      }

      // A limited upstream listing is not an explicit withdrawal. Preserve old releases.
      if (prevTrack?.releases?.length) {
        const prevRelMap = new Map(prevTrack.releases.map((r) => [releaseKey(r), r]));
        const mergedReleases = track.releases.map(rel=>{
          const key = releaseKey(rel);
          const prior = prevRelMap.get(key);
          prevRelMap.delete(key);
          return prior ? mergeRelease(prior, rel, true) : rel;
        });
        // Missing editions remain available for audit, never re-publish stale URLs.
        // Keep the full build key: two NixOS channels can have identical basenames.
        const history = new Map((prevTrack.history ?? []).map(r=>[releaseKey(r),r]));
        for (const [key,old] of prevRelMap) history.set(key,old);
        for (const rel of mergedReleases) history.delete(releaseKey(rel));
        prevTracks[code] = { ...track, releases: mergedReleases, history:[...history.values()] };
        decisions.push({ slug, track: code, action: 'merged_complete', reason: 'complete' });
      } else {
        prevTracks[code] = { ...track };
        decisions.push({ slug, track: code, action: 'replaced', reason: 'complete' });
      }
    }
  }

  return { state: next, decisions };
}
