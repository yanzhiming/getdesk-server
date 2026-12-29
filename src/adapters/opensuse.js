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
  fetchDigests,
  extractHrefs,
} from './_helpers.js';

const LEAP_PAGE = 'https://get.opensuse.org/leap/';
const TW_PAGE = 'https://get.opensuse.org/tumbleweed/';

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
    let leapObs = await ctx.http.getText(LEAP_PAGE, { allowedHosts: ['get.opensuse.org', 'download.opensuse.org'] });
    let leapSource = LEAP_PAGE;
    if (leapObs.ok) {
      const versionPath = extractHrefs(leapObs.text, /^\/leap\/[\d.]+\/$/)
        .sort((a, b) => compareVersions(b.split('/')[2], a.split('/')[2]))[0];
      if (versionPath) {
        leapSource = new URL(versionPath, LEAP_PAGE).href;
        leapObs = await ctx.http.getText(leapSource, { allowedHosts: ['get.opensuse.org'] });
      }
    }
    if (!leapObs.ok) {
      leapTrack = makeUnavailableTrack('leap', 'openSUSE Leap', leapObs.error || `HTTP ${leapObs.status}`);
    } else {
      const isoHrefs = extractHrefs(leapObs.text, /^https:\/\/download\.opensuse\.org\/distribution\/leap\/.+\.iso$/);
      const byVer = new Map();
      for (const href of isoHrefs) {
        const filename = href.split('/').pop();
        const installer = filename.match(/^Leap-([\d.]+)-(offline|online)-installer-(x86_64|aarch64|ppc64le|s390x)\.install\.iso$/);
        const appliance = filename.match(/^Leap-([\d.]+)-(Immutable|OEM)\.(x86_64|aarch64)-([\w-]+)\.iso$/);
        if (!installer && !appliance) continue;
        const [, ver, mode, arch, profile] = installer || appliance;
        const isOffline = mode !== 'online';
        const checksumUrl = href + (appliance ? '.sha256' : '.sha512');
        const digests = await fetchDigests(ctx, checksumUrl, filename, {
          allowedHosts: ['download.opensuse.org', 'get.opensuse.org'],
          defaultAlgorithm: appliance ? 'sha256' : 'sha512',
        });
        if (!byVer.has(ver)) byVer.set(ver, []);
        byVer.get(ver).push(makeArtifact({
          variant: appliance ? mode + ' · ' + profile : isOffline ? '离线完整安装包' : '网络安装引导盘',
          archRaw: arch,
          medium: isOffline ? 'offline_iso' : 'online_iso',
          filename,
          digests,
          auxLinks: { checksumUrl, signatureUrl: leapObs.text.includes(checksumUrl + '.asc') ? checksumUrl + '.asc' : null },
          locations: [{ mirrorCode: 'opensuse-official', url: href, linkKind: 'direct_file', evidence: leapSource }],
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
          evidence: { sourceUrl: leapSource, fetchedAt: leapObs.checkedAt, locator: 'leap_iso_links' },
        }));

      leapTrack = releases.length
        ? makeTrackResult({ code: 'leap', label: 'openSUSE Leap', status: 'complete', coverage: { scoped: true }, releases })
        : makeUnavailableTrack('leap', 'openSUSE Leap', 'no Leap ISO links found');
    }

    // Tumbleweed track
    let twTrack;
    const twListing = await ctx.http.getText(TW_PAGE, { allowedHosts: ['get.opensuse.org'] });
    if (!twListing.ok) {
      twTrack = makeUnavailableTrack('tumbleweed', 'openSUSE Tumbleweed', twListing.error || `HTTP ${twListing.obs.status}`);
    } else {
      const twArtifacts = [];
      for (const url of extractHrefs(twListing.text, /^https:\/\/download\.opensuse\.org\/.+\.iso$/)) {
        const filename = url.split('/').pop();
        const current = filename.match(/^openSUSE-Tumbleweed-(?:LegacyX86-)?(DVD|NET|GNOME-Live|KDE-Live|XFCE-Live|Rescue-CD)-(x86_64|aarch64|i586|ppc64le|s390x)-Current\.iso$/);
        const oem = filename.match(/^Tumbleweed-OEM\.(x86_64)-(GNOME|KDE)\.iso$/);
        if (!current && !oem) continue;
        const kind = current?.[1];
        const checksumUrl = ['.sha256', '.sha512'].map(ext => url + ext).find(u => twListing.text.includes(u));
        twArtifacts.push(makeArtifact({
          variant: oem ? 'OEM · ' + oem[2] : kind === 'DVD' ? 'DVD 离线安装' : kind === 'NET' ? 'NET 网络安装' : kind,
          archRaw: current?.[2] ?? oem[1],
          medium: oem ? 'desktop_iso' : kind === 'DVD' ? 'dvd_iso' : kind === 'NET' ? 'netinst_iso' : 'live_iso',
          filename, auxLinks: { checksumUrl },
          locations: [{ mirrorCode: 'opensuse-official', url, linkKind: 'direct_file', evidence: TW_PAGE }],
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
              versionKey: 'Tumbleweed (rolling)',
              versionRaw: 'Tumbleweed (rolling)',
              series: 'tumbleweed',
              buildKey: 'current',
              channel: 'stable',
              supportKind: 'rolling',
              artifacts: twArtifacts,
              entrypoints: [{ kind: 'release_page', url: TW_PAGE, requiresLogin: false }],
              evidence: { sourceUrl: TW_PAGE, fetchedAt: twListing.checkedAt, locator: 'tumbleweed_iso_links' },
            })],
          })
        : makeUnavailableTrack('tumbleweed', 'openSUSE Tumbleweed', 'no Tumbleweed ISO found');
    }

    return { slug: 'opensuse', tracks: [leapTrack, twTrack] };
  },
};
