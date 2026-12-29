import { isPreviewString, compareVersions } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, fetchDir, fetchDigests } from './_helpers.js';

const ROOT = 'https://repo.gxde.top/ISO/';
export default {
  slug: 'gxde-os', name: 'GXDE OS',
  tracks: [{ code: 'mainline', label: 'GXDE OS ISO', model: 'fixed' }],
  sourceIds: ['gxde-os-index'],
  async discover(ctx) {
    const root = await fetchDir(ctx, ROOT, { allowedHosts: ['repo.gxde.top'] });
    if (!root.ok) return { slug: 'gxde-os', tracks: [makeUnavailableTrack('mainline', 'GXDE OS ISO', root.obs.error || `HTTP ${root.obs.status}`)] };
    const topVers = root.dirs.filter((d) => /^\d+\.\d+(?:\.\d+)?$/.test(d) && !isPreviewString(d)).sort((a, b) => compareVersions(b, a)).slice(0, 2);
    const releases = [];
    for (const ver of topVers) {
      const artifacts = [];
      for (const arch of ['amd64', 'arm64']) {
        const dirUrl = `${ROOT}${ver}/${arch}/`;
        const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['repo.gxde.top'] });
        if (!listing.ok) continue;
        const checksumUrl = listing.files.includes('sha256sum') ? `${dirUrl}sha256sum` : null;
        for (const f of listing.files.filter((x) => /^GXDE-OS_.*\.iso$/i.test(x) && !isPreviewString(x))) {
          const digests = checksumUrl ? await fetchDigests(ctx, checksumUrl, f, { allowedHosts: ['repo.gxde.top'], defaultAlgorithm: 'sha256' }) : [];
          artifacts.push(makeArtifact({
            variant: 'GXDE Desktop', archRaw: arch, medium: 'live_iso', filename: f, digests,
            auxLinks: { checksumUrl },
            locations: [{ mirrorCode: 'gxde-official', url: `${dirUrl}${f}`, linkKind: 'direct_file', evidence: dirUrl }],
            requiredPathSegments: [ver, arch],
          }));
        }
      }
      if (artifacts.length) {
        releases.push(makeRelease({ versionKey: ver, versionRaw: ver, channel: 'stable', supportKind: 'standard', artifacts, evidence: { sourceUrl: `${ROOT}${ver}/`, fetchedAt: root.obs.checkedAt, locator: 'directory_listing' } }));
      }
    }
    return { slug: 'gxde-os', tracks: [makeTrackResult({ code: 'mainline', label: 'GXDE OS ISO', status: releases.length ? 'complete' : 'unavailable', coverage: { scoped: true }, releases })] };
  },
};
