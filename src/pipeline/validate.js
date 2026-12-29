/**
 * Quality gate validator for collected distro results.
 * Classifies issues into:
 * - block_batch: empty batch, invalid schema, missing expected tracks
 * - quarantine_track: digest conflict on same artifact, version regression
 * - stale_warning: missing official checksum or old evidence (>48h)
 */
import { validateAdapterResult } from '../core/schema.js';
import { hasDigestConflict } from '../core/checksum.js';
import { compareRelease } from '../core/identity.js';

export function validateBatch(results, { prevState = null, nowMs = Date.now(), maxAgeMs = 48 * 60 * 60 * 1000 } = {}) {
  const issues = [];
  const quarantinedTracks = new Set();

  if (!Array.isArray(results) || results.length === 0) {
    issues.push({ level: 'block_batch', code: 'EMPTY_BATCH', message: 'No distro results collected' });
    return { ok: false, blocked: true, issues, quarantinedTracks: [] };
  }

  for (const res of results) {
    const schemaErrors = validateAdapterResult(res);
    if (schemaErrors.length) {
      issues.push({
        level: 'block_batch',
        code: 'SCHEMA_INVALID',
        slug: res?.slug,
        message: schemaErrors.join('; '),
      });
      continue;
    }

    for (const track of res.tracks) {
      const trackKey = `${res.slug}/${track.code}`;

      // Check digest conflicts inside every artifact
      for (const rel of track.releases ?? []) {
        for (const art of rel.artifacts ?? []) {
          if (hasDigestConflict(art.digests)) {
            issues.push({
              level: 'quarantine_track',
              code: 'DIGEST_CONFLICT',
              slug: res.slug,
              track: track.code,
              artifact: art.filename,
              message: `Conflicting digests for ${art.filename}`,
            });
            quarantinedTracks.add(trackKey);
          }
        }

        // Check evidence staleness
        const fetchedAt = rel.evidence?.fetchedAt;
        if (fetchedAt) {
          const t = Date.parse(fetchedAt);
          if (!Number.isNaN(t) && nowMs - t > maxAgeMs) {
            issues.push({
              level: 'stale_warning',
              code: 'STALE_EVIDENCE',
              slug: res.slug,
              track: track.code,
              version: rel.versionKey,
              message: `Evidence older than ${Math.round(maxAgeMs / 3600000)}h`,
            });
          }
        }
      }

      // Detect unexpected stable version regression vs previous state
      const prevTrack = prevState?.[res.slug]?.tracks?.[track.code];
      if (track.status === 'complete' && prevTrack?.releases?.length && track.releases?.length) {
        const prevMax = prevTrack.releases
          .filter((r) => r.channel === 'stable')
          .sort((a, b) => compareRelease(res.slug,b,a))[0];
        const nextMax = track.releases
          .filter((r) => r.channel === 'stable')
          .sort((a, b) => compareRelease(res.slug,b,a))[0];

        if (prevMax && nextMax && compareRelease(res.slug,nextMax,prevMax) < 0) {
          issues.push({
            level: 'quarantine_track',
            code: 'VERSION_REGRESSION',
            slug: res.slug,
            track: track.code,
            message: `Latest stable version regressed from ${prevMax.versionKey} to ${nextMax.versionKey}`,
          });
          quarantinedTracks.add(trackKey);
        }
      }
    }
  }

  const blocked = issues.some((i) => i.level === 'block_batch');
  return {
    ok: !blocked,
    blocked,
    issues,
    quarantinedTracks: [...quarantinedTracks],
  };
}

export function validatePublication(validation, {snapshot, baseline, collected, minRetention = 0.75}) {
  const ids = new Set();
  function block(code,message) {
    validation.issues.push({level:'block_batch',code,message});
    validation.blocked = true;
    validation.ok = false;
  }
  const prior = Object.values(baseline).flatMap(d=>Object.values(d.tracks))
    .flatMap(t=>t.releases).flatMap(r=>r.artifacts).length;
  if (!collected.some(t=>t.releases.some(r=>r.artifacts.some(a=>a.locations.length)))) {
    block('NO_COLLECTION','No fresh automatic file candidates');
  }
  for (const d of snapshot.distros) for (const r of d.releases) for (const a of r.artifacts) {
    if (ids.has(a.id)) block('DUPLICATE_FILE_ID',d.slug+'/'+a.filename);
    ids.add(a.id);
    if (!a.locations.length) block('NO_LOCATION',a.filename);
    if (hasDigestConflict(a.digests)) block('MERGED_DIGEST_CONFLICT',a.filename);
  }
  if (!ids.size) block('EMPTY_FILES','No files available');
  else if (ids.size < prior*minRetention) block('FILE_COUNT_DROP',prior+' -> '+ids.size);
  return {uniqueFiles:ids.size,priorFiles:prior};
}
