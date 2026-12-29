/**
 * Bazzite adapter.
 * - GitHub release tag is ONLY an update clue (no install ISO in release assets).
 * - Exposes official selector entrypoint (`https://bazzite.gg/`), never fabricates an ISO artifact.
 */
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
} from './_helpers.js';

const GH_API = 'https://api.github.com/repos/ublue-os/bazzite/releases/latest';
const SELECTOR_URL = 'https://bazzite.gg/';

export default {
  slug: 'bazzite',
  name: 'Bazzite',
  tracks: [{ code: 'selector', label: '官方硬件选择器', model: 'selector' }],
  sourceIds: ['bazzite-gh'],

  async discover(ctx) {
    const obs = await ctx.http.getText(GH_API, {
      allowedHosts: ['api.github.com'],
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!obs.ok) {
      return {
        slug: 'bazzite',
        tracks: [makeUnavailableTrack('selector', '官方硬件选择器', obs.error || `HTTP ${obs.status}`)],
      };
    }

    let rel;
    try {
      rel = JSON.parse(obs.text);
      if (!rel?.tag_name) throw new Error('missing tag_name');
    } catch (e) {
      return {
        slug: 'bazzite',
        tracks: [makeTrackResult({ code: 'selector', label: '官方硬件选择器', status: 'parse_error', errors: [e.message] })],
      };
    }

    return {
      slug: 'bazzite',
      tracks: [makeTrackResult({
        code: 'selector',
        label: '官方硬件选择器',
        status: 'complete',
        coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: rel.tag_name,
          versionRaw: rel.tag_name,
          series: rel.tag_name.split('.')[0],
          buildKey: rel.tag_name,
          channel: 'stable',
          supportKind: 'rolling',
          releasedOn: rel.published_at ? String(rel.published_at).slice(0, 10) : null,
          artifacts: [], // Explicitly empty: selector chooses hardware/GPU build
          entrypoints: [
            { kind: 'selector', url: SELECTOR_URL, requiresLogin: false },
            { kind: 'release_page', url: rel.html_url || 'https://github.com/ublue-os/bazzite/releases', requiresLogin: false },
          ],
          evidence: { sourceUrl: GH_API, fetchedAt: obs.checkedAt, locator: 'tag_name' },
        })],
      })],
    };
  },
};
