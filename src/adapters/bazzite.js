/**
 * Bazzite adapter.
 * - GitHub release tag is ONLY an update clue (no install ISO in release assets).
 * - Exposes official selector entrypoint (`https://bazzite.gg/`), never fabricates an ISO artifact.
 */
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
  fetchDigests,
} from './_helpers.js';

const GH_API = 'https://api.github.com/repos/ublue-os/bazzite/releases/latest';
const SELECTOR_URL = 'https://bazzite.gg/';

// These stable aliases roll independently of the GitHub OS update tag.
async function stableImages(ctx) {
  const variants = [
    'bazzite', 'bazzite-gnome', 'bazzite-nvidia-open', 'bazzite-gnome-nvidia-open',
    'bazzite-nvidia', 'bazzite-gnome-nvidia', 'bazzite-deck', 'bazzite-deck-gnome',
    'bazzite-deck-nvidia', 'bazzite-deck-nvidia-gnome',
  ];
  const artifacts = [];
  for (const name of variants) {
    const filename = name + '-stable-live-amd64.iso';
    const url = 'https://download.bazzite.gg/' + filename;
    const checksumUrl = url + '-CHECKSUM';
    const digests = await fetchDigests(ctx, checksumUrl, filename, {
      allowedHosts: ['download.bazzite.gg'], defaultAlgorithm: 'sha256',
    });
    if (!digests.some(d => d.algorithm === 'sha256')) continue;
    const variant = [name.includes('deck') ? 'Deck' : 'Desktop', name.includes('gnome') ? 'GNOME' : 'KDE Plasma',
      name.includes('nvidia-open') ? 'NVIDIA Open' : name.includes('nvidia') ? 'NVIDIA' : 'AMD / Intel'].join(' · ');
    artifacts.push(makeArtifact({
      variant, archRaw: 'amd64', filename, medium: 'live_iso', digests,
      auxLinks: { checksumUrl, signatureUrl: url + '.sig' },
      locations: [{ mirrorCode: 'bazzite-official', url, linkKind: 'direct_file', evidence: checksumUrl }],
    }));
  }
  if (!artifacts.length) return [];
  return [makeTrackResult({
    code: 'stable', label: 'Bazzite Live ISO', status: artifacts.length === variants.length ? 'complete' : 'partial',
    coverage: { scoped: true }, releases: [makeRelease({
      versionKey: 'stable', versionRaw: 'Stable Live', channel: 'stable', supportKind: 'rolling',
      artifacts, entrypoints: [{ kind: 'selector', url: SELECTOR_URL, requiresLogin: false }],
      evidence: { sourceUrl: SELECTOR_URL, locator: 'stable-live ISO checksums' },
    })],
  })];
}

export default {
  slug: 'bazzite',
  name: 'Bazzite',
  tracks: [{ code: 'selector', label: '官方硬件选择器', model: 'selector' },
    { code: 'stable', label: 'Bazzite Live ISO', model: 'rolling' }],
  sourceIds: ['bazzite-gh'],

  async discover(ctx) {
    const images = await stableImages(ctx);
    const obs = await ctx.http.getText(GH_API, {
      allowedHosts: ['api.github.com'],
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!obs.ok) {
      return {
        slug: 'bazzite',
        tracks: [makeUnavailableTrack('selector', '官方硬件选择器', obs.error || `HTTP ${obs.status}`), ...images],
      };
    }

    let rel;
    try {
      rel = JSON.parse(obs.text);
      if (!rel?.tag_name) throw new Error('missing tag_name');
    } catch (e) {
      return {
        slug: 'bazzite',
        tracks: [makeTrackResult({ code: 'selector', label: '官方硬件选择器', status: 'parse_error', errors: [e.message] }), ...images],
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
      }), ...images],
    };
  },
};
