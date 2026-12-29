/**
 * ReactOS adapter (GitHub Releases API).
 * - Official release assets are ZIP archives (`archive_zip`), NOT bare ISOs.
 * - Asset digest applies to the downloaded ZIP (`scope: 'download'`), never the extracted ISO.
 */
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact } from './_helpers.js';

const GH_API = 'https://api.github.com/repos/reactos/reactos/releases/latest';

export default {
  slug: 'reactos',
  name: 'ReactOS',
  tracks: [{ code: 'mainline', label: 'ReactOS 正式版', model: 'fixed' }],
  sourceIds: ['reactos-gh'],

  async discover(ctx) {
    const obs = await ctx.http.getText(GH_API, {
      allowedHosts: ['api.github.com'],
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!obs.ok) {
      return { slug: 'reactos', tracks: [makeUnavailableTrack('mainline', 'ReactOS 正式版', obs.error || `HTTP ${obs.status}`)] };
    }

    let rel;
    try {
      rel = JSON.parse(obs.text);
      if (!rel?.tag_name) throw new Error('missing tag_name');
    } catch (e) {
      return { slug: 'reactos', tracks: [makeTrackResult({ code: 'mainline', label: 'ReactOS 正式版', status: 'parse_error', errors: [e.message] })] };
    }

    const artifacts = [];
    for (const a of rel.assets ?? []) {
      if (!/\.(zip|iso)$/i.test(a.name)) continue;
      const isZip = /\.zip$/i.test(a.name);
      const digests = [];
      if (typeof a.digest === 'string' && a.digest.startsWith('sha256:')) {
        digests.push({ algorithm: 'sha256', digest: a.digest.slice(7).toLowerCase(), scope: 'download', signatureStatus: 'unknown', sourceUrl: GH_API });
      }
      artifacts.push(makeArtifact({
        variant: isZip ? 'BootCD（ZIP 压缩包）' : 'BootCD ISO',
        archRaw: /x64|amd64/i.test(a.name) ? 'x86_64' : 'i386',
        medium: isZip ? 'archive_zip' : 'desktop_iso',
        filename: a.name,
        sizeBytes: Number.isInteger(a.size) && a.size > 0 ? a.size : null,
        digests,
        locations: [{
          mirrorCode: 'github-official',
          url: a.browser_download_url,
          linkKind: isZip ? 'compressed_archive' : 'direct_file',
          evidence: GH_API,
        }],
      }));
    }

    return {
      slug: 'reactos',
      tracks: [makeTrackResult({
        code: 'mainline',
        label: 'ReactOS 正式版',
        status: artifacts.length ? 'complete' : 'unavailable',
        coverage: { scoped: true },
        releases: artifacts.length ? [makeRelease({
          versionKey: rel.tag_name.replace(/^releases\//i, '').replace(/-release$/i, ''),
          versionRaw: rel.tag_name,
          releasedOn: rel.published_at ? String(rel.published_at).slice(0, 10) : null,
          channel: 'stable',
          supportKind: 'standard',
          artifacts,
          entrypoints: [{ kind: 'release_page', url: rel.html_url || 'https://reactos.org/download/', requiresLogin: false }],
          evidence: { sourceUrl: GH_API, fetchedAt: obs.checkedAt, locator: 'assets' },
        })] : [],
      })],
    };
  },
};
