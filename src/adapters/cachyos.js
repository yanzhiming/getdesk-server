import { compareVersions } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, fetchDir, fetchDigests } from './_helpers.js';

const ROOT = 'https://mirror.cachyos.org/ISO/';
export default {
  slug: 'cachyos', name: 'CachyOS',
  tracks: [{ code: 'desktop', label: 'CachyOS Desktop', model: 'rolling' }, { code: 'handheld', label: 'CachyOS Handheld', model: 'rolling' }],
  sourceIds: ['cachyos-iso'],
  async discover(ctx) {
    const tracks = [];
    for (const [code, label] of [['desktop', 'CachyOS Desktop'], ['handheld', 'CachyOS Handheld']]) {
      const root = await fetchDir(ctx, `${ROOT}${code}/`, { allowedHosts: ['mirror.cachyos.org'] });
      if (!root.ok) { tracks.push(makeUnavailableTrack(code, label, root.obs.error || `HTTP ${root.obs.status}`)); continue; }
      const builds = root.dirs.filter((d) => /^\d{6}$/.test(d)).sort((a, b) => compareVersions(b, a));
      if (!builds.length) { tracks.push(makeUnavailableTrack(code, label, 'no build directory found')); continue; }
      const latest = builds[0];
      const dirUrl = `${ROOT}${code}/${latest}/`;
      const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['mirror.cachyos.org'] });
      if (!listing.ok) { tracks.push(makeUnavailableTrack(code, label, listing.obs.error || `HTTP ${listing.obs.status}`)); continue; }
      const artifacts = [];
      for (const f of listing.files.filter((x) => /\.iso$/i.test(x))) {
        const checksumUrl = listing.files.includes(`${f}.sha256`) ? `${dirUrl}${f}.sha256` : null;
        const digests = checksumUrl ? await fetchDigests(ctx, checksumUrl, f, { allowedHosts: ['mirror.cachyos.org'], signatureStatus: listing.files.includes(`${f}.sig`) ? 'present_unverified' : 'unsigned' }) : [];
        artifacts.push(makeArtifact({
          variant: code === 'desktop' ? 'Desktop' : 'Handheld',
          archRaw: 'x86_64', medium: 'live_iso', filename: f, digests,
          auxLinks: { checksumUrl, signatureUrl: listing.files.includes(`${f}.sig`) ? `${dirUrl}${f}.sig` : null },
          locations: [{ mirrorCode: 'cachyos-official', url: `${dirUrl}${f}`, linkKind: 'direct_file', evidence: dirUrl }],
          requiredPathSegments: [code, latest],
        }));
      }
      tracks.push(artifacts.length
        ? makeTrackResult({ code, label, status: 'complete', coverage: { scoped: true }, releases: [makeRelease({ versionKey: latest, versionRaw: latest, series: code, buildKey: latest, channel: 'stable', supportKind: 'rolling', artifacts, evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' } })] })
        : makeUnavailableTrack(code, label, 'no ISO found'));
    }
    return { slug: 'cachyos', tracks };
  },
};
