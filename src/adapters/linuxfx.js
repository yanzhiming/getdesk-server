import { compareVersions } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, extractHrefs } from './_helpers.js';

const PAGE_URL = 'https://www.winux.is/download';
export default {
  slug: 'linuxfx', name: 'Winux 11',
  tracks: [{ code: 'mainline', label: 'Winux (Linuxfx)', model: 'fixed' }],
  sourceIds: ['linuxfx-page'],
  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['www.winux.is'] });
    if (!obs.ok) return { slug: 'linuxfx', tracks: [makeUnavailableTrack('mainline', 'Winux (Linuxfx)', obs.error || `HTTP ${obs.status}`, obs)] };
    const sfLinks = extractHrefs(obs.text, /sourceforge\.net\/projects\/windows-linux/i);
    // Prefer full 3-segment ISO version (e.g. `11.26.11`) over directory prefix (`11.26`)
    const isoVersions = [...obs.text.matchAll(/winux-(\d+\.\d+\.\d+)/gi)].map((m) => m[1]);
    const allVersions = [...obs.text.matchAll(/\b(11\.\d+\.\d+)\b/g)].map((m) => m[1]);
    const shortVersions = [...obs.text.matchAll(/\b(11\.\d+)\b/g)].map((m) => m[1]);
    const ver = [...new Set([...isoVersions, ...allVersions])].sort((a, b) => compareVersions(b, a))[0]
      ?? shortVersions.sort((a, b) => compareVersions(b, a))[0]
      ?? '11';
    const artifacts = [];
    const torrent = sfLinks.find(url => /^https:\/\/sourceforge\.net\/projects\/windows-linux\/files\/[\w.-]+\/winux-[\w.-]+\.iso\.torrent\/download$/.test(url));
    if (torrent) {
      const folder = new URL('./../', torrent).href;
      const listing = await ctx.http.getText(folder, { allowedHosts: ['sourceforge.net'] });
      const url = torrent.replace('.torrent/download', '/download');
      const filename = url.split('/').at(-2);
      if (listing.ok && filename.startsWith('winux-' + ver + '-') && extractHrefs(listing.text).includes(url)) {
        artifacts.push(makeArtifact({
          variant: 'Winux Desktop', archRaw: 'amd64', medium: 'desktop_iso', filename,
          auxLinks: { torrentUrl: torrent },
          locations: [{ mirrorCode: 'sourceforge', url, linkKind: 'direct_file', evidence: folder }],
          requiredPathSegments: ['windows-linux', folder.split('/').at(-2)],
        }));
      }
    }
    return {
      slug: 'linuxfx',
      tracks: [makeTrackResult({
        code: 'mainline', label: 'Winux (Linuxfx)', status: 'complete', coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: ver, versionRaw: ver, series: '11', channel: 'stable', supportKind: 'unknown',
          artifacts,
          entrypoints: [
            { kind: 'release_page', url: PAGE_URL, requiresLogin: false },
            ...sfLinks.slice(0, 2).map((url) => ({ kind: 'directory', url, requiresLogin: false })),
          ],
          evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'download_page' },
        })],
      })],
    };
  },
};
