/**
 * openKylin adapter.
 * - Filters out Beta / Server / Embedded images.
 * - Preserves full build revision (e.g. 20260918.1) and uses official SHA256SUMS.
 */
import { isPreviewString, compareVersions } from '../core/version.js';
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
  fetchDir,
  fetchDigests,
} from './_helpers.js';

const BASE = 'https://cdimage.openkylin.top/';

export default {
  slug: 'openkylin',
  name: 'openKylin（开放麒麟）',
  tracks: [{ code: 'desktop', label: 'openKylin 桌面版', model: 'fixed' }],
  sourceIds: ['openkylin-cdimage'],

  async discover(ctx) {
    const root = await fetchDir(ctx, BASE, { allowedHosts: ['cdimage.openkylin.top'] });
    if (!root.ok) {
      return { slug: 'openkylin', tracks: [makeUnavailableTrack('desktop', 'openKylin 桌面版', root.obs.error || `HTTP ${root.obs.status}`)] };
    }

    const verDirs = root.dirs
      .filter((d) => /^\d+\.\d+(?:-SP\d+)?$/i.test(d) && !isPreviewString(d))
      .sort((a, b) => compareVersions(b, a))
      .slice(0, 2);

    const releases = [];
    for (const ver of verDirs) {
      const dirUrl = `${BASE}${ver}/`;
      const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['cdimage.openkylin.top'] });
      if (!listing.ok) continue;

      const checksumUrl = listing.files.includes('SHA256SUMS') ? `${dirUrl}SHA256SUMS` : null;
      const isos = listing.files.filter((f) =>
        /^openKylin-Desktop-.*\.iso$/i.test(f) && !isPreviewString(f) && !/server|embedded|alpha|beta/i.test(f)
      );

      const artifacts = [];
      for (const f of isos) {
        const archRaw = f.match(/-(arm64|aarch64|riscv64|loong64|loongarch64|x86_64|amd64)\.iso$/i)?.[1];
        if (!archRaw) continue;
        const digests = checksumUrl
          ? await fetchDigests(ctx, checksumUrl, f, { allowedHosts: ['cdimage.openkylin.top'], defaultAlgorithm: 'sha256' })
          : [];
        artifacts.push(makeArtifact({
          variant: 'Desktop 桌面版',
          archRaw,
          medium: 'desktop_iso',
          filename: f,
          digests,
          auxLinks: { checksumUrl },
          locations: [{ mirrorCode: 'openkylin-official', url: `${dirUrl}${f}`, linkKind: 'direct_file', evidence: dirUrl }],
          requiredPathSegments: [ver],
        }));
      }

      if (artifacts.length) {
        releases.push(makeRelease({
          versionKey: ver,
          versionRaw: ver,
          series: ver,
          channel: 'stable',
          supportKind: 'standard',
          artifacts,
          evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' },
        }));
      }
    }

    return {
      slug: 'openkylin',
      tracks: [makeTrackResult({
        code: 'desktop',
        label: 'openKylin 桌面版',
        status: releases.length ? 'complete' : 'unavailable',
        coverage: { scoped: true },
        releases,
      })],
    };
  },
};
