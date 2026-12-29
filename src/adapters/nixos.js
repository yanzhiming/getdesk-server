/**
 * NixOS adapter.
 * - Parses actual channels listed on nixos.org/download/ (NO month-guessing of previous channel).
 * - Requires explicit channel path segment (`nixos-26.11`) on every artifact because
 *   filenames like `latest-nixos-graphical-x86_64-linux.iso` collide across channels.
 */
import { compareVersions } from '../core/version.js';
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
} from './_helpers.js';

const DOWNLOAD_PAGE = 'https://nixos.org/download/';
const CHANNELS_BASE = 'https://channels.nixos.org';

export default {
  slug: 'nixos',
  name: 'NixOS',
  tracks: [{ code: 'stable', label: 'NixOS 稳定通道', model: 'fixed' }],
  sourceIds: ['nixos-download'],

  async discover(ctx) {
    const obs = await ctx.http.getText(DOWNLOAD_PAGE, { allowedHosts: ['nixos.org'] });
    if (!obs.ok) {
      return { slug: 'nixos', tracks: [makeUnavailableTrack('stable', 'NixOS 稳定通道', obs.error || `HTTP ${obs.status}`)] };
    }

    // Extract explicit channel + ISO URLs from download page
    const linkRe = /https:\/\/channels\.nixos\.org\/(nixos-(\d{2}\.(?:05|11)))\/(latest-nixos-(graphical|minimal)-(x86_64|aarch64)-linux\.iso)/g;
    const byChannel = new Map();
    for (const m of obs.text.matchAll(linkRe)) {
      const [url, channelDir, ver, filename, profile, arch] = m;
      if (!byChannel.has(ver)) byChannel.set(ver, { channelDir, files: new Map() });
      byChannel.get(ver).files.set(filename, { url, profile, arch });
    }

    if (!byChannel.size) {
      return {
        slug: 'nixos',
        tracks: [makeTrackResult({
          code: 'stable',
          label: 'NixOS 稳定通道',
          status: 'parse_error',
          errors: ['No channel ISO links found on nixos.org/download/'],
        })],
      };
    }

    const releases = [...byChannel.entries()]
      .sort((a, b) => compareVersions(b[0], a[0]))
      .map(([ver, { channelDir, files }]) => {
        const artifacts = [...files.entries()].map(([filename, info]) => makeArtifact({
          variant: info.profile === 'graphical' ? 'GNOME 图形化安装' : 'Minimal 最小安装',
          archRaw: info.arch,
          medium: info.profile === 'graphical' ? 'desktop_iso' : 'netinst_iso',
          filename,
          auxLinks: { checksumUrl: `${CHANNELS_BASE}/${channelDir}/${filename}.sha256` },
          locations: [{
            mirrorCode: 'nixos-official',
            url: info.url,
            linkKind: 'direct_file',
            evidence: DOWNLOAD_PAGE,
          }],
          requiredPathSegments: [channelDir],
        }));

        return makeRelease({
          versionKey: ver,
          versionRaw: channelDir,
          series: ver,
          buildKey: channelDir, // latest-* is bound to channel directory until resolved to immutable build ID
          channel: 'stable',
          supportKind: 'standard',
          artifacts,
          entrypoints: [{ kind: 'release_page', url: DOWNLOAD_PAGE, requiresLogin: false }],
          evidence: { sourceUrl: DOWNLOAD_PAGE, fetchedAt: obs.checkedAt, locator: 'channel_links' },
        });
      });

    return {
      slug: 'nixos',
      tracks: [makeTrackResult({
        code: 'stable',
        label: 'NixOS 稳定通道',
        status: 'complete',
        coverage: { scoped: true },
        releases,
      })],
    };
  },
};
