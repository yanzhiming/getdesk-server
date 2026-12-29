/**
 * Vanilla OS adapter (GitHub Releases API).
 * - Matches `stable` ISO assets, excludes drafts/prereleases.
 * - Uses ISO asset's own digest if present and pairs with `.sha256.txt`.
 */
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact } from './_helpers.js';

const GH_API = 'https://api.github.com/repos/Vanilla-OS/live-iso/releases/latest';

export default {
  slug: 'vanilla-os',
  name: 'Vanilla OS',
  tracks: [{ code: 'mainline', label: 'Vanilla OS Live ISO', model: 'fixed' }],
  sourceIds: ['vanilla-os-gh'],

  async discover(ctx) {
    const obs = await ctx.http.getText(GH_API, {
      allowedHosts: ['api.github.com'],
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!obs.ok) {
      return { slug: 'vanilla-os', tracks: [makeUnavailableTrack('mainline', 'Vanilla OS Live ISO', obs.error || `HTTP ${obs.status}`)] };
    }

    let rel;
    try {
      rel = JSON.parse(obs.text);
      if (!rel?.tag_name || rel.draft || rel.prerelease) throw new Error('not a stable release');
    } catch (e) {
      return { slug: 'vanilla-os', tracks: [makeTrackResult({ code: 'mainline', label: 'Vanilla OS Live ISO', status: 'parse_error', errors: [e.message] })] };
    }

    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const artifacts = [];
    for (const a of assets) {
      if (!/\.iso$/i.test(a.name)) continue;
      const archRaw = /arm64|aarch64/i.test(a.name) ? 'arm64' : 'amd64';
      const stem = a.name.replace(/\.iso$/i, '');
      const sumAsset = assets.find((x) => x.name === `${stem}.sha256.txt` || x.name === `${a.name}.sha256`);
      const digests = [];
      if (typeof a.digest === 'string' && a.digest.startsWith('sha256:')) {
        digests.push({ algorithm: 'sha256', digest: a.digest.slice(7).toLowerCase(), scope: 'download', signatureStatus: 'unknown', sourceUrl: GH_API });
      }
      artifacts.push(makeArtifact({
        variant: 'Desktop',
        archRaw,
        medium: 'live_iso',
        filename: a.name,
        sizeBytes: Number.isInteger(a.size) && a.size > 0 ? a.size : null,
        digests,
        auxLinks: { checksumUrl: sumAsset?.browser_download_url ?? null },
        locations: [{ mirrorCode: 'github-official', url: a.browser_download_url, linkKind: 'direct_file', evidence: GH_API }],
      }));
    }

    return {
      slug: 'vanilla-os',
      tracks: [makeTrackResult({
        code: 'mainline',
        label: 'Vanilla OS Live ISO',
        status: artifacts.length ? 'complete' : 'unavailable',
        coverage: { scoped: true },
        releases: artifacts.length ? [makeRelease({
          versionKey: rel.tag_name.replace(/^v/i, ''),
          versionRaw: rel.tag_name,
          releasedOn: rel.published_at ? String(rel.published_at).slice(0, 10) : null,
          channel: 'stable',
          supportKind: 'standard',
          artifacts,
          entrypoints: [{ kind: 'release_page', url: rel.html_url || 'https://github.com/Vanilla-OS/live-iso/releases', requiresLogin: false }],
          evidence: { sourceUrl: GH_API, fetchedAt: obs.checkedAt, locator: 'assets' },
        })] : [],
      })],
    };
  },
};
