/**
 * openSUSE adapter (Leap + Tumbleweed tracks).
 * - Leap 16.1+ uses `/offline/` on official host and `.iso.sha512` checksums.
 * - Tumbleweed tracked as independent rolling track.
 */
import { compareVersions } from '../core/version.js';
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
  fetchDir,
  fetchDigests,
  extractHrefs,
} from './_helpers.js';

const LEAP_PAGE = 'https://get.opensuse.org/leap/';
const TW_ISO_DIR = 'https://download.opensuse.org/tumbleweed/iso/';

export default {
  slug: 'opensuse',
  name: 'openSUSE',
  tracks: [
    { code: 'leap', label: 'openSUSE Leap', model: 'fixed' },
    { code: 'tumbleweed', label: 'openSUSE Tumbleweed', model: 'rolling' },
  ],
  sourceIds: ['opensuse-leap', 'opensuse-tumbleweed'],

  async discover(ctx) {
    // Leap track
    let leapTrack;
    const leapObs = await ctx.http.getText(LEAP_PAGE, { allowedHosts: ['get.opensuse.org', 'download.opensuse.org'] });
    if (!leapObs.ok) {
      leapTrack = makeUnavailableTrack('leap', 'openSUSE Leap', leapObs.error || `HTTP ${leapObs.status}`);
    } else {
      const isoHrefs = extractHrefs(leapObs.text, /Leap-[\d.]+-(?:offline|online)-installer-(?:x86_64|aarch64)\.install\.iso$/i);
      const byVer = new Map();
      for (const href of isoHrefs) {
        const filename = href.split('/').pop();
        const m = filename.match(/^Leap-([\d.]+)-(offline|online)-installer-(x86_64|aarch64)\.install\.iso$/i);
        if (!m) continue;
        const [, ver, mode, arch] = m;
        const isOffline = mode.toLowerCase() === 'offline';
        const checksumUrl = isOffline ? `${href}.sha512` : `${href}.sha256`;
        const digests = await fetchDigests(ctx, checksumUrl, filename, {
          allowedHosts: ['download.opensuse.org', 'get.opensuse.org'],
          defaultAlgorithm: isOffline ? 'sha512' : 'sha256',
        });
        if (!byVer.has(ver)) byVer.set(ver, []);
        byVer.get(ver).push(makeArtifact({
          variant: isOffline ? '离线完整安装包' : '网络安装引导盘',
          archRaw: arch,
          medium: isOffline ? 'offline_iso' : 'online_iso',
          filename,
          digests,
          auxLinks: { checksumUrl, signatureUrl: isOffline ? `${href}.sha512.asc` : `${href}.sha256.asc` },
          locations: [{ mirrorCode: 'opensuse-official', url: href, linkKind: 'direct_file', evidence: LEAP_PAGE }],
          requiredPathSegments: [ver],
        }));
      }

      const releases = [...byVer.entries()]
        .sort((a, b) => compareVersions(b[0], a[0], { distro: 'opensuse' }))
        .slice(0, 2)
        .map(([ver, artifacts]) => makeRelease({
          versionKey: ver,
          versionRaw: ver,
          series: ver,
          distro: 'opensuse',
          channel: 'stable',
          supportKind: 'standard',
          artifacts,
          evidence: { sourceUrl: LEAP_PAGE, fetchedAt: leapObs.checkedAt, locator: 'leap_iso_links' },
        }));

      leapTrack = releases.length
        ? makeTrackResult({ code: 'leap', label: 'openSUSE Leap', status: 'complete', coverage: { scoped: true }, releases })
        : makeUnavailableTrack('leap', 'openSUSE Leap', 'no Leap ISO links found');
    }

    // Tumbleweed track
    let twTrack;
    const twListing = await fetchDir(ctx, TW_ISO_DIR, { allowedHosts: ['download.opensuse.org'] });
    if (!twListing.ok) {
      twTrack = makeUnavailableTrack('tumbleweed', 'openSUSE Tumbleweed', twListing.obs.error || `HTTP ${twListing.obs.status}`);
    } else {
      const twArtifacts = [];
      for (const f of twListing.files) {
        const m = f.match(/^openSUSE-Tumbleweed-(DVD|NET)-(x86_64|aarch64)-Current\.iso$/i);
        if (!m) continue;
        const isDvd = m[1].toUpperCase() === 'DVD';
        twArtifacts.push(makeArtifact({
          variant: isDvd ? 'DVD 离线安装' : 'NET 网络安装',
          archRaw: m[2],
          medium: isDvd ? 'dvd_iso' : 'netinst_iso',
          filename: f,
          auxLinks: { checksumUrl: twListing.files.includes(`${f}.sha256`) ? `${TW_ISO_DIR}${f}.sha256` : null },
          locations: [{ mirrorCode: 'opensuse-official', url: `${TW_ISO_DIR}${f}`, linkKind: 'direct_file', evidence: TW_ISO_DIR }],
          requiredPathSegments: ['tumbleweed', 'iso'],
        }));
      }
      twTrack = twArtifacts.length
        ? makeTrackResult({
            code: 'tumbleweed',
            label: 'openSUSE Tumbleweed',
            status: 'complete',
            coverage: { scoped: true },
            releases: [makeRelease({
              versionKey: 'tumbleweed',
              versionRaw: 'Tumbleweed (rolling)',
              series: 'tumbleweed',
              buildKey: 'current',
              channel: 'stable',
              supportKind: 'rolling',
              artifacts: twArtifacts,
              entrypoints: [{ kind: 'directory', url: TW_ISO_DIR, requiresLogin: false }],
              evidence: { sourceUrl: TW_ISO_DIR, fetchedAt: twListing.obs.checkedAt, locator: 'directory_listing' },
            })],
          })
        : makeUnavailableTrack('tumbleweed', 'openSUSE Tumbleweed', 'no Tumbleweed ISO found');
    }

    return { slug: 'opensuse', tracks: [leapTrack, twTrack] };
  },
};
