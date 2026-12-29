import { extractBuildKey } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, extractHrefs } from './_helpers.js';

const HOME_URL = 'https://elementary.io/';
export default {
  slug: 'elementary-os', name: 'elementary OS',
  tracks: [{ code: 'mainline', label: 'elementary OS', model: 'fixed' }],
  sourceIds: ['elementary-os-home'],
  async discover(ctx) {
    const obs = await ctx.http.getText(HOME_URL, { allowedHosts: ['elementary.io'] });
    if (!obs.ok) return { slug: 'elementary-os', tracks: [makeUnavailableTrack('mainline', 'elementary OS', obs.error || `HTTP ${obs.status}`)] };
    const hrefs = extractHrefs(obs.text, /elementaryos-\d+\.\d+-stable.*\.iso/i);
    const m = (hrefs[0] || obs.text).match(/elementaryos-(\d+\.\d+)-stable(?:\.(\d{8}))?/i);
    if (!m) return { slug: 'elementary-os', tracks: [makeUnavailableTrack('mainline', 'elementary OS', 'version not found on homepage')] };
    const ver = m[1];
    const buildKey = m[2] || extractBuildKey(obs.text) || 'none';
    return {
      slug: 'elementary-os',
      tracks: [makeTrackResult({
        code: 'mainline', label: 'elementary OS', status: 'complete', coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: ver, versionRaw: ver, buildKey, channel: 'stable', supportKind: 'standard',
          artifacts: [], // Rotating signed CDN URLs are NOT persisted statically
          entrypoints: [{ kind: 'selector', url: HOME_URL, requiresLogin: false }],
          evidence: { sourceUrl: HOME_URL, fetchedAt: obs.checkedAt, locator: 'homepage_rotating_link' },
        })],
      })],
    };
  },
};
