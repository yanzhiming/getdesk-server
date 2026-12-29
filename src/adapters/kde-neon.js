import { extractBuildKey } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, extractHrefs, fetchDigests } from './_helpers.js';

const PAGE_URL = 'https://neon.kde.org/download';
export default {
  slug: 'kde-neon', name: 'KDE neon',
  tracks: [{ code: 'user', label: 'KDE neon User Edition', model: 'rolling' }],
  sourceIds: ['kde-neon-page'],
  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['neon.kde.org'] });
    if (!obs.ok) return { slug: 'kde-neon', tracks: [makeUnavailableTrack('user', 'KDE neon User Edition', obs.error || `HTTP ${obs.status}`, obs)] };
    // Match both real `neon-user-desk-YYYYMMDD-HHMM.iso` and legacy `neon-user-YYYYMMDD-HHMM.iso`
    const hrefs = extractHrefs(obs.text, /neon-user-(?:desk-)?\d{8}-\d{4}\.iso$/i);
    if (!hrefs.length) return { slug: 'kde-neon', tracks: [makeUnavailableTrack('user', 'KDE neon User Edition', 'no User Desktop ISO found')] };
    const url = hrefs[0];
    const filename = url.split('/').pop();
    const buildKey = extractBuildKey(filename) || filename;
    const checksumUrl = url.replace(/\.iso$/i, '.sha256sum');
    const digests = await fetchDigests(ctx, checksumUrl, filename, { allowedHosts: ['files.kde.org'], defaultAlgorithm: 'sha256' });
    return {
      slug: 'kde-neon',
      tracks: [makeTrackResult({
        code: 'user', label: 'KDE neon User Edition', status: 'complete', coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: buildKey, versionRaw: `User ${buildKey}`, series: 'user', buildKey, channel: 'stable', supportKind: 'rolling',
          artifacts: [makeArtifact({
            variant: 'User Desktop', archRaw: 'amd64', medium: 'live_iso', filename, digests,
            auxLinks: { checksumUrl, signatureUrl: `${url}.sig` },
            locations: [{ mirrorCode: 'kde-official', url, linkKind: 'direct_file', evidence: PAGE_URL }],
            requiredPathSegments: [buildKey],
          })],
          evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'download_page' },
        })],
      })],
    };
  },
};
