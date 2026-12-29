import { compareVersions } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, extractHrefs } from './_helpers.js';

const PAGE_URL = 'https://zorin.com/os/download/';
export default {
  slug: 'zorin-os', name: 'Zorin OS',
  tracks: [{ code: 'core', label: 'Zorin OS', model: 'fixed' }],
  sourceIds: ['zorin-os-page'],
  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['zorin.com'] });
    if (!obs.ok) return { slug: 'zorin-os', tracks: [makeUnavailableTrack('core', 'Zorin OS', obs.error || `HTTP ${obs.status}`, obs)] };
    // Match both "Zorin OS 18.2 Core" and separate "Zorin OS 18.2" headings on the real page
    const candidates = [...obs.text.matchAll(/Zorin OS\s+(\d+(?:\.\d+)?)/gi)].map((m) => m[1]);
    const ver = candidates.sort((a, b) => compareVersions(b, a))[0] ?? null;
    if (!ver) return { slug: 'zorin-os', tracks: [makeTrackResult({ code: 'core', label: 'Zorin OS', status: 'parse_error', errors: ['could not extract Core version'] })] };
    const artifacts = [];
    const pages = extractHrefs(obs.text, /^\/os\/download\/\d+\/(?:core|education)\/$/)
      .filter(path => path.split('/')[3] === ver.split('.')[0]).map(path => new URL(path, PAGE_URL).href);
    pages.push(...extractHrefs(obs.text).filter(url => url === 'https://help.zorin.com/docs/getting-started/getting-zorin-os-lite/'));
    for (const page of pages) {
      const detail = await ctx.http.getText(page, { allowedHosts: ['zorin.com', 'help.zorin.com'] });
      if (!detail.ok) continue;
      for (const url of extractHrefs(detail.text, /^https:\/\/mirrors\.edge\.kernel\.org\/zorinos-isos\/\d+\/Zorin-OS-[\d.]+-(Core|Lite|Education)-64-bit\.iso$/)) {
        const filename = url.split('/').pop();
        if (!filename.startsWith('Zorin-OS-' + ver + '-')) continue;
        const edition = filename.split('-')[3];
        artifacts.push(makeArtifact({
          variant: { Core: 'Core（标准版）', Lite: 'Lite（轻量版）', Education: 'Education（教育版）' }[edition],
          archRaw: 'amd64', medium: 'desktop_iso', filename,
          locations: [{ mirrorCode: 'kernel.org', url, linkKind: 'direct_file', evidence: page }],
          requiredPathSegments: [ver.split('.')[0]],
        }));
      }
    }
    return {
      slug: 'zorin-os',
      tracks: [makeTrackResult({
        code: 'core', label: 'Zorin OS', status: 'complete', coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: ver, versionRaw: ver, series: ver.split('.')[0], channel: 'stable', supportKind: 'lts',
          artifacts,
          entrypoints: [
            { kind: 'release_page', url: PAGE_URL, requiresLogin: false },
          ],
          evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'download_page' },
        })],
      })],
    };
  },
};
