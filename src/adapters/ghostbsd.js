/**
 * GhostBSD adapter.
 * - Handles mixed version separators (e.g. `26.3.R15.1p6` and `26.2-R15.1p6`).
 * - Keeps original version string verbatim.
 */
import { compareVersions } from '../core/version.js';
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
  fetchDir,
  fetchDigests,
} from './_helpers.js';

const ROOT_URL = 'https://download.ghostbsd.org/releases/amd64/';

export default {
  slug: 'ghostbsd',
  name: 'GhostBSD',
  tracks: [{ code: 'mainline', label: 'GhostBSD Desktop', model: 'fixed' }],
  sourceIds: ['ghostbsd-page'],

  async discover(ctx) {
    const root = await fetchDir(ctx, ROOT_URL, { allowedHosts: ['download.ghostbsd.org'] });
    if (!root.ok) {
      return { slug: 'ghostbsd', tracks: [makeUnavailableTrack('mainline', 'GhostBSD Desktop', root.obs.error || `HTTP ${root.obs.status}`)] };
    }

    const verDirs = root.dirs
      .filter((d) => /^\d+\.\d+[.-]R\d+/i.test(d))
      .sort((a, b) => compareVersions(b, a))
      .slice(0, 2);

    const releases = [];
    for (const ver of verDirs) {
      const dirUrl = `${ROOT_URL}${ver}/`;
      const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['download.ghostbsd.org'] });
      if (!listing.ok) continue;

      const artifacts = [];
      for (const f of listing.files) {
        if (!/^GhostBSD-.*\.iso$/i.test(f)) continue;
        const isXfce = /xfce/i.test(f);
        const checksumUrl = listing.files.includes(`${f}.sha256`) ? `${dirUrl}${f}.sha256` : null;
        const digests = checksumUrl
          ? await fetchDigests(ctx, checksumUrl, f, { allowedHosts: ['download.ghostbsd.org'] })
          : [];
        artifacts.push(makeArtifact({
          variant: isXfce ? 'XFCE' : 'MATE（默认）',
          archRaw: 'amd64',
          medium: 'live_iso',
          filename: f,
          digests,
          auxLinks: {
            checksumUrl,
            torrentUrl: listing.files.includes(`${f}.torrent`) ? `${dirUrl}${f}.torrent` : null,
          },
          locations: [{ mirrorCode: 'ghostbsd-official', url: `${dirUrl}${f}`, linkKind: 'direct_file', evidence: dirUrl }],
          requiredPathSegments: [ver],
        }));
      }

      if (artifacts.length) {
        releases.push(makeRelease({
          versionKey: ver,
          versionRaw: ver,
          series: ver.split(/[.-]/).slice(0, 2).join('.'),
          channel: 'stable',
          supportKind: 'standard',
          artifacts,
          evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' },
        }));
      }
    }

    return {
      slug: 'ghostbsd',
      tracks: [makeTrackResult({
        code: 'mainline',
        label: 'GhostBSD Desktop',
        status: releases.length ? 'complete' : 'unavailable',
        coverage: { scoped: true },
        releases,
      })],
    };
  },
};
