import { makeTrackResult, makeUnavailableTrack, makeRelease, extractHrefs } from './_helpers.js';

const PAGE_URL = 'https://salixos.org/download/';
export default {
  slug: 'salix', name: 'Salix',
  tracks: [{ code: 'mainline', label: 'Salix', model: 'fixed' }],
  sourceIds: ['salix-page'],
  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['salixos.org'] });
    if (!obs.ok) return { slug: 'salix', tracks: [makeUnavailableTrack('mainline', 'Salix', obs.error || `HTTP ${obs.status}`)] };
    const m = obs.text.match(/salix(?:64)?-xfce-(\d+\.\d+)/i);
    const ver = m ? m[1] : null;
    if (!ver) return { slug: 'salix', tracks: [makeUnavailableTrack('mainline', 'Salix', 'version not found')] };
    const sfLinks = extractHrefs(obs.text, /sourceforge\.net\/projects\/salix/i).slice(0, 4);
    return {
      slug: 'salix',
      tracks: [makeTrackResult({
        code: 'mainline', label: 'Salix', status: 'complete', coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: ver, versionRaw: ver, channel: 'stable', supportKind: 'unknown',
          artifacts: [],
          entrypoints: [
            { kind: 'release_page', url: PAGE_URL, requiresLogin: false },
            ...sfLinks.map((url) => ({ kind: 'directory', url, requiresLogin: false })),
          ],
          evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'download_page_md5_only' },
        })],
      })],
    };
  },
};
