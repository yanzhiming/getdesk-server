/**
 * TUXEDO OS adapter.
 * - Uses numeric timestamp build key (e.g. `202612231528`), excludes `current` alias.
 * - Reads checksums from dedicated `/checksums/` subdirectory.
 */
import { extractBuildKey } from '../core/version.js';
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
  fetchDir,
  fetchDigests,
} from './_helpers.js';

const BASE_URL = 'https://os.tuxedocomputers.com/';

export default {
  slug: 'tuxedo-os',
  name: 'TUXEDO OS',
  tracks: [{ code: 'mainline', label: 'TUXEDO OS Desktop', model: 'rolling' }],
  sourceIds: ['tuxedo-os-index'],

  async discover(ctx) {
    const listing = await fetchDir(ctx, BASE_URL, { allowedHosts: ['os.tuxedocomputers.com'] });
    if (!listing.ok) {
      return { slug: 'tuxedo-os', tracks: [makeUnavailableTrack('mainline', 'TUXEDO OS Desktop', listing.obs.error || `HTTP ${listing.obs.status}`)] };
    }

    const isos = listing.files
      .filter((f) => /^TUXEDO-OS-\d{12}\.iso$/i.test(f))
      .sort()
      .reverse();
    if (!isos.length) {
      return { slug: 'tuxedo-os', tracks: [makeUnavailableTrack('mainline', 'TUXEDO OS Desktop', 'no timestamped ISO found')] };
    }

    const latest = isos[0];
    const buildKey = extractBuildKey(latest) || latest;
    const checksumUrl = `${BASE_URL}checksums/${latest}.sha256`;
    const signatureUrl = `${BASE_URL}checksums/${latest}.sha256.asc`;
    const digests = await fetchDigests(ctx, checksumUrl, latest, {
      allowedHosts: ['os.tuxedocomputers.com'],
      signatureStatus: 'present_unverified',
    });

    return {
      slug: 'tuxedo-os',
      tracks: [makeTrackResult({
        code: 'mainline',
        label: 'TUXEDO OS Desktop',
        status: 'complete',
        coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: buildKey,
          versionRaw: buildKey,
          series: buildKey.slice(0, 6),
          buildKey,
          channel: 'stable',
          supportKind: 'rolling',
          artifacts: [makeArtifact({
            variant: 'KDE Plasma（官方镜像）',
            archRaw: 'amd64',
            medium: 'desktop_iso',
            filename: latest,
            digests,
            auxLinks: { checksumUrl, signatureUrl },
            locations: [{ mirrorCode: 'tuxedo-official', url: `${BASE_URL}${latest}`, linkKind: 'direct_file', evidence: BASE_URL }],
          })],
          evidence: { sourceUrl: BASE_URL, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' },
        })],
      })],
    };
  },
};
