/**
 * deepin adapter.
 * - Uses official cdimage.deepin.com releases & SHA256SUMS (replaces legacy MD5-first logic).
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

const BASE = 'https://cdimage.deepin.com/releases/';

export default {
  slug: 'deepin',
  name: 'deepin（深度）',
  tracks: [{ code: 'community', label: 'deepin 社区桌面版', model: 'fixed' }],
  sourceIds: ['deepin-page'],

  async discover(ctx) {
    const root = await fetchDir(ctx, BASE, { allowedHosts: ['cdimage.deepin.com'] });
    if (!root.ok) {
      return { slug: 'deepin', tracks: [makeUnavailableTrack('community', 'deepin 社区桌面版', root.obs.error || `HTTP ${root.obs.status}`)] };
    }

    const topVers = root.dirs
      .filter((d) => /^\d+\.\d+(?:\.\d+)?$/.test(d))
      .sort((a, b) => compareVersions(b, a))
      .slice(0, 2);

    const releases = [];
    for (const ver of topVers) {
      const artifacts = [];
      for (const arch of ['amd64', 'arm64', 'loong64', 'riscv64']) {
        const dirUrl = `${BASE}${ver}/${arch}/`;
        const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['cdimage.deepin.com'] });
        if (!listing.ok) continue;
        const iso = listing.files.find((f) => /^deepin-desktop-community-.*\.iso$/i.test(f));
        if (!iso) continue;

        const checksumUrl = listing.files.includes('SHA256SUMS') ? `${dirUrl}SHA256SUMS` : null;
        const digests = checksumUrl
          ? await fetchDigests(ctx, checksumUrl, iso, { allowedHosts: ['cdimage.deepin.com'], defaultAlgorithm: 'sha256' })
          : [];
        artifacts.push(makeArtifact({
          variant: '社区桌面版',
          archRaw: arch,
          medium: 'desktop_iso',
          filename: iso,
          digests,
          auxLinks: { checksumUrl },
          locations: [{ mirrorCode: 'deepin-official', url: `${dirUrl}${iso}`, linkKind: 'direct_file', evidence: dirUrl }],
          requiredPathSegments: [ver, arch],
        }));
      }
      if (artifacts.length) {
        releases.push(makeRelease({
          versionKey: ver,
          versionRaw: ver,
          series: ver.split('.').slice(0, 2).join('.'),
          channel: 'stable',
          supportKind: 'standard',
          artifacts,
          evidence: { sourceUrl: `${BASE}${ver}/`, fetchedAt: root.obs.checkedAt, locator: 'directory_listing' },
        }));
      }
    }

    return {
      slug: 'deepin',
      tracks: [makeTrackResult({
        code: 'community',
        label: 'deepin 社区桌面版',
        status: releases.length ? 'complete' : 'unavailable',
        coverage: { scoped: true },
        releases,
      })],
    };
  },
};
