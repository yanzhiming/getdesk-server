/**
 * NomadBSD adapter.
 * - Handles multi-segment compressed `.img.lzma` filenames like:
 *   `nomadbsd-141R-20240711.amd64.ufs.img.lzma`
 *   `nomadbsd-141R-20240711.mac.zfs.img.lzma`
 * - Separates `.img.lzma.sha256` (scope: download) from `.img.sha256` (scope: extracted).
 */
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
  fetchDir,
  fetchDigests,
} from './_helpers.js';

const DIR_URL = 'https://nomadbsd.org/download/';

export default {
  slug: 'nomadbsd',
  name: 'NomadBSD',
  tracks: [{ code: 'mainline', label: 'NomadBSD Live USB', model: 'fixed' }],
  sourceIds: ['nomadbsd-page'],

  async discover(ctx) {
    const listing = await fetchDir(ctx, DIR_URL, { allowedHosts: ['nomadbsd.org'] });
    if (!listing.ok) {
      return { slug: 'nomadbsd', tracks: [makeUnavailableTrack('mainline', 'NomadBSD Live USB', listing.obs.error || `HTTP ${listing.obs.status}`, listing.obs)] };
    }

    const imgs = listing.files.filter((f) => /^nomadbsd-.*\.img\.lzma$/i.test(f));
    const byVer = new Map();

    for (const f of imgs) {
      // Matches nomadbsd-<ver>-<date>.<arch>.<fs>.img.lzma OR nomadbsd-<ver>-<date>.<arch>.img.lzma
      const m = f.match(/^nomadbsd-([^-]+-\d{8})\.([a-z0-9]+)(?:\.([a-z0-9]+))?\.img\.lzma$/i);
      if (!m) continue;
      const [, ver, rawArch, fsType] = m;
      const archRaw = rawArch.toLowerCase() === 'i386' ? 'i386' : 'amd64';
      const device = rawArch.toLowerCase() === 'mac' ? 'mac' : 'generic';
      const variant = [rawArch, fsType ? fsType.toUpperCase() : null].filter(Boolean).join(' · ');

      const downloadSumUrl = listing.files.includes(`${f}.sha256`) ? `${DIR_URL}${f}.sha256` : null;
      const extractedName = f.replace(/\.lzma$/i, '');
      const extractedSumUrl = listing.files.includes(`${extractedName}.sha256`) ? `${DIR_URL}${extractedName}.sha256` : null;

      const digests = [];
      if (downloadSumUrl) {
        digests.push(...await fetchDigests(ctx, downloadSumUrl, f, { allowedHosts: ['nomadbsd.org'], scope: 'download' }));
      }
      if (extractedSumUrl) {
        digests.push(...await fetchDigests(ctx, extractedSumUrl, extractedName, { allowedHosts: ['nomadbsd.org'], scope: 'extracted' }));
      }

      if (!byVer.has(ver)) byVer.set(ver, []);
      byVer.get(ver).push(makeArtifact({
        variant,
        archRaw,
        device,
        medium: 'compressed_img',
        filename: f,
        digests,
        auxLinks: { checksumUrl: downloadSumUrl },
        locations: [{ mirrorCode: 'nomadbsd-official', url: `${DIR_URL}${f}`, linkKind: 'direct_file', evidence: DIR_URL }],
      }));
    }

    const releases = [...byVer.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 2)
      .map(([ver, artifacts]) => makeRelease({
        versionKey: ver,
        versionRaw: ver,
        series: ver.split('-')[0],
        buildKey: ver.split('-')[1] || 'none',
        channel: 'stable',
        supportKind: 'standard',
        artifacts,
        evidence: { sourceUrl: DIR_URL, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' },
      }));

    return {
      slug: 'nomadbsd',
      tracks: [makeTrackResult({
        code: 'mainline',
        label: 'NomadBSD Live USB',
        status: releases.length ? 'complete' : 'unavailable',
        coverage: { scoped: true },
        releases,
      })],
    };
  },
};
