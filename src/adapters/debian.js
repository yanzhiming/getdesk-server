import { DEBIAN_LIVE } from './_desktopVariants.js';
/**
 * Debian adapter.
 * - Strictly separates netinst_iso, dvd_iso, and live_iso (fixes old "DVD (netinst)" mislabel).
 * - Keeps full point version (e.g. 13.8.0) in versionKey & requiredPathSegments.
 */
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
  fetchDir,
  fetchDigests,
} from './_helpers.js';

const CDIMAGE_BASE = 'https://cdimage.debian.org';
const CURRENT_ROOT = `${CDIMAGE_BASE}/debian-cd/current`;

export default {
  slug: 'debian',
  name: 'Debian GNU/Linux',
  tracks: [
    { code: 'installer', label: 'Debian 安装镜像', model: 'fixed' },
    { code: 'live', label: 'Debian Live 桌面镜像', model: 'fixed' },
  ],
  sourceIds: ['debian-cd'],

  async discover(ctx) {
    const installerArtifacts = [];
    const errors = [];
    let detectedVersion = null;
    let evidenceAt = null;

    const specs = ['amd64', 'arm64', 'armhf', 'ppc64el', 'riscv64', 's390x'].flatMap(arch => [
      [arch + '/iso-cd/', 'netinst 网络安装', arch, 'netinst_iso', /^debian-([\d.]+)-[\w]+-netinst\.iso$/],
      [arch + '/iso-dvd/', 'DVD-1 完整安装盘', arch, 'dvd_iso', /^debian-([\d.]+)-[\w]+-DVD-1\.iso$/],
    ]);

    for (const [sub, variant, arch, medium, re] of specs) {
      const dirUrl = `${CURRENT_ROOT}/${sub}`;
      const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['cdimage.debian.org'] });
      if (!listing.ok) {
        errors.push(`${sub}: ${listing.obs.error || `HTTP ${listing.obs.status}`}`);
        continue;
      }
      const match = listing.files.map((f) => ({ f, m: f.match(re) })).find((x) => x.m);
      if (!match || !match.f.includes('-' + arch + '-')) continue;
      if (detectedVersion && detectedVersion !== match.m[1]) {
        errors.push(sub + ' version mismatch');
        continue;
      }
      detectedVersion = match.m[1];
      evidenceAt = listing.obs.checkedAt;

      const hasSums = listing.files.includes('SHA256SUMS');
      const hasSig = listing.files.includes('SHA256SUMS.sign');
      const checksumUrl = hasSums ? `${dirUrl}SHA256SUMS` : null;
      const signatureUrl = hasSig ? `${dirUrl}SHA256SUMS.sign` : null;
      const digests = checksumUrl
        ? await fetchDigests(ctx, checksumUrl, match.f, {
            allowedHosts: ['cdimage.debian.org'],
            signatureStatus: hasSig ? 'present_unverified' : 'unsigned',
          })
        : [];

      const extras = listing.files.filter(f => arch === 'amd64' && medium === 'netinst_iso' &&
        ['edu', 'mac'].some(kind => f === 'debian-' + kind + '-' + detectedVersion + '-amd64-netinst.iso'));
      for (const filename of extras) {
        installerArtifacts.push(makeArtifact({
          variant: filename.startsWith('debian-edu-') ? 'Debian Edu' : 'Mac netinst',
          archRaw: arch, medium, filename, auxLinks: { checksumUrl, signatureUrl },
          locations: [{ mirrorCode: 'debian-official', url: dirUrl + filename, linkKind: 'direct_file', evidence: dirUrl }],
          requiredPathSegments: [detectedVersion, arch],
        }));
      }
      installerArtifacts.push(makeArtifact({
        variant,
        archRaw: arch,
        medium,
        filename: match.f,
        digests,
        auxLinks: { checksumUrl, signatureUrl },
        locations: [{
          mirrorCode: 'debian-official',
          url: `${dirUrl}${match.f}`,
          linkKind: 'direct_file',
          evidence: dirUrl,
        }],
        requiredPathSegments: [detectedVersion, arch],
      }));
    }

    const installerTrack = detectedVersion && installerArtifacts.length
      ? makeTrackResult({
          code: 'installer',
          label: 'Debian 安装镜像',
          // Only /current/ was inspected. Keep the previous major from the archive.
          status: 'partial',
          coverage: { scoped: true },
          releases: [makeRelease({
            versionKey: detectedVersion,
            versionRaw: detectedVersion,
            series: detectedVersion.split('.').slice(0, 2).join('.'),
            channel: 'stable',
            supportKind: 'lts',
            artifacts: installerArtifacts,
            evidence: { sourceUrl: `${CURRENT_ROOT}/`, fetchedAt: evidenceAt, locator: 'directory_listing' },
          })],
          errors,
        })
      : makeUnavailableTrack('installer', 'Debian 安装镜像', errors.join('; ') || 'no installer ISO found');

    // Live track
    const liveUrl = `${CDIMAGE_BASE}/debian-cd/current-live/amd64/iso-hybrid/`;
    const liveListing = await fetchDir(ctx, liveUrl, { allowedHosts: ['cdimage.debian.org'] });
    let liveTrack;
    if (!liveListing.ok) {
      liveTrack = makeUnavailableTrack('live', 'Debian Live 桌面镜像', liveListing.obs.error || `HTTP ${liveListing.obs.status}`);
    } else {
      const liveArtifacts = [];
      let liveVer = null;
      for (const [desk, label] of DEBIAN_LIVE) {
        const re = new RegExp(`^debian-live-(\\d+\\.\\d+\\.\\d+)-amd64-${desk}\\.iso$`);
        const hit = liveListing.files.map((f) => ({ f, m: f.match(re) })).find((x) => x.m);
        if (!hit || (liveVer && liveVer !== hit.m[1])) continue;
        liveVer = hit.m[1];
        liveArtifacts.push(makeArtifact({
          variant: desk === 'standard' ? 'Live Standard（无桌面）' : `Live（${label} 桌面）`,
          archRaw: 'amd64',
          medium: 'live_iso',
          filename: hit.f,
          digests: liveListing.files.includes('SHA256SUMS')
            ? await fetchDigests(ctx, liveUrl + 'SHA256SUMS', hit.f, { allowedHosts: ['cdimage.debian.org'] })
            : [],
          auxLinks: {
            checksumUrl: liveListing.files.includes('SHA256SUMS') ? `${liveUrl}SHA256SUMS` : null,
            signatureUrl: liveListing.files.includes('SHA256SUMS.sign') ? `${liveUrl}SHA256SUMS.sign` : null,
          },
          locations: [{ mirrorCode: 'debian-official', url: `${liveUrl}${hit.f}`, linkKind: 'direct_file', evidence: liveUrl }],
          requiredPathSegments: [liveVer, 'amd64'],
        }));
      }
      liveTrack = liveVer && liveArtifacts.length
        ? makeTrackResult({
            code: 'live',
            label: 'Debian Live 桌面镜像',
            status: 'complete',
            coverage: { scoped: true },
            releases: [makeRelease({
              versionKey: liveVer,
              versionRaw: liveVer,
              series: liveVer.split('.').slice(0, 2).join('.'),
              channel: 'stable',
              supportKind: 'lts',
              artifacts: liveArtifacts,
              evidence: { sourceUrl: liveUrl, fetchedAt: liveListing.obs.checkedAt, locator: 'directory_listing' },
            })],
          })
        : makeUnavailableTrack('live', 'Debian Live 桌面镜像', 'no live ISO found');
    }

    return { slug: 'debian', tracks: [installerTrack, liveTrack] };
  },
};
