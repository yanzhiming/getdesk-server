import { compareVersions } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, extractHrefs } from './_helpers.js';

const PAGE_URL = 'https://zorin.com/os/download/';
export default {
  slug: 'zorin-os', name: 'Zorin OS',
  tracks: [{ code: 'core', label: 'Zorin OS Core', model: 'fixed' }],
  sourceIds: ['zorin-os-page'],
  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['zorin.com'] });
    if (!obs.ok) return { slug: 'zorin-os', tracks: [makeUnavailableTrack('core', 'Zorin OS Core', obs.error || `HTTP ${obs.status}`, obs)] };
    // Match both "Zorin OS 18.2 Core" and separate "Zorin OS 18.2" headings on the real page
    const candidates = [...obs.text.matchAll(/Zorin OS\s+(\d+(?:\.\d+)?)/gi)].map((m) => m[1]);
    const ver = candidates.sort((a, b) => compareVersions(b, a))[0] ?? null;
    const coreLinks = extractHrefs(obs.text, /core/i).filter((h) => !/pro/i.test(h) && h.startsWith('http')).slice(0, 3);
    if (!ver) return { slug: 'zorin-os', tracks: [makeTrackResult({ code: 'core', label: 'Zorin OS Core', status: 'parse_error', errors: ['could not extract Core version'] })] };
    return {
      slug: 'zorin-os',
      tracks: [makeTrackResult({
        code: 'core', label: 'Zorin OS Core', status: 'complete', coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: ver, versionRaw: ver, series: ver.split('.')[0], channel: 'stable', supportKind: 'lts',
          artifacts: [],
          entrypoints: [
            { kind: 'release_page', url: PAGE_URL, requiresLogin: false },
            ...coreLinks.map((url) => ({ kind: 'directory', url, requiresLogin: false })),
          ],
          evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'download_page' },
        })],
      })],
    };
  },
};
