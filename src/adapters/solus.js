import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, fetchDir, fetchDigests } from './_helpers.js';

const ROOT = 'https://downloads.getsol.us/isos/';
export default {
  slug: 'solus', name: 'Solus',
  tracks: [{ code: 'mainline', label: 'Solus Editions', model: 'rolling' }],
  sourceIds: ['solus-page'],
  async discover(ctx) {
    const root = await fetchDir(ctx, ROOT, { allowedHosts: ['downloads.getsol.us'] });
    if (!root.ok) return { slug: 'solus', tracks: [makeUnavailableTrack('mainline', 'Solus Editions', root.obs.error || `HTTP ${root.obs.status}`)] };
    // Strict YYYY-MM-DD filter avoids mixing legacy 4.x directories
    const dates = root.dirs.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();
    if (!dates.length) return { slug: 'solus', tracks: [makeUnavailableTrack('mainline', 'Solus Editions', 'no dated ISO dir found')] };
    const latest = dates[0];
    const dirUrl = `${ROOT}${latest}/`;
    const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['downloads.getsol.us'] });
    if (!listing.ok) return { slug: 'solus', tracks: [makeUnavailableTrack('mainline', 'Solus Editions', listing.obs.error || `HTTP ${listing.obs.status}`)] };
    const artifacts = [];
    for (const f of listing.files.filter((x) => /^Solus-.*\.iso$/i.test(x))) {
      const m = f.match(/^Solus-([A-Za-z]+)-Release-/i);
      const checksumUrl = listing.files.includes(`${f}.sha256sum`) ? `${dirUrl}${f}.sha256sum` : null;
      const digests = checksumUrl ? await fetchDigests(ctx, checksumUrl, f, { allowedHosts: ['downloads.getsol.us'], defaultAlgorithm: 'sha256' }) : [];
      artifacts.push(makeArtifact({
        variant: m ? m[1] : 'Desktop', archRaw: 'x86_64', medium: 'live_iso', filename: f, digests,
        auxLinks: { checksumUrl, signatureUrl: listing.files.includes(`${f}.sha256sum.sig`) ? `${dirUrl}${f}.sha256sum.sig` : null },
        locations: [{ mirrorCode: 'solus-official', url: `${dirUrl}${f}`, linkKind: 'direct_file', evidence: dirUrl }],
        requiredPathSegments: [latest],
      }));
    }
    return {
      slug: 'solus',
      tracks: [makeTrackResult({
        code: 'mainline', label: 'Solus Editions', status: artifacts.length ? 'complete' : 'unavailable', coverage: { scoped: true },
        releases: artifacts.length ? [makeRelease({ versionKey: latest, versionRaw: latest, series: 'rolling', buildKey: latest, channel: 'stable', supportKind: 'rolling', artifacts, evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' } })] : [],
      })],
    };
  },
};
