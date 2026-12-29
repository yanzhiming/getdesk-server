import { extractBuildKey } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, fetchDigests, extractHrefs } from './_helpers.js';

const PAGE_URL = 'https://voidlinux.org/download/';
export default {
  slug: 'void-linux', name: 'Void Linux',
  tracks: [{ code: 'live', label: 'Void Linux Live ISO', model: 'rolling' }],
  sourceIds: ['void-linux-page'],
  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['voidlinux.org'] });
    if (!obs.ok) return { slug: 'void-linux', tracks: [makeUnavailableTrack('live', 'Void Linux Live ISO', obs.error || `HTTP ${obs.status}`)] };
    const hrefs = extractHrefs(obs.text, /void-live-[^/]+\.iso$/i);
    if (!hrefs.length) return { slug: 'void-linux', tracks: [makeUnavailableTrack('live', 'Void Linux Live ISO', 'no live ISO found')] };
    const checksumUrl = 'https://repo-default.voidlinux.org/live/current/sha256sum.txt';
    const artifacts = [];
    let buildKey = null;
    for (const url of hrefs) {
      const filename = url.split('/').pop();
      buildKey = buildKey ?? extractBuildKey(filename);
      const archRaw = /aarch64|arm64|asahi/i.test(filename) ? 'aarch64' : /i686/i.test(filename) ? 'i686' : 'x86_64';
      const digests = await fetchDigests(ctx, checksumUrl, filename, { allowedHosts: ['repo-default.voidlinux.org'], signatureStatus: 'present_unverified' });
      artifacts.push(makeArtifact({
        variant: /xfce/i.test(filename) ? (/musl/i.test(filename) ? 'Xfce (musl)' : 'Xfce (glibc)') : (/musl/i.test(filename) ? 'Base (musl)' : 'Base (glibc)'),
        device: filename.includes('-asahi-') ? 'asahi':'generic',
        archRaw, medium: 'live_iso', filename, digests,
        auxLinks: { checksumUrl, signatureUrl: 'https://repo-default.voidlinux.org/live/current/sha256sum.sig' },
        locations: [{ mirrorCode: 'void-official', url, linkKind: 'direct_file', evidence: PAGE_URL }],
        requiredPathSegments: buildKey ? [buildKey] : [],
      }));
    }
    return {
      slug: 'void-linux',
      tracks: [makeTrackResult({
        code: 'live', label: 'Void Linux Live ISO', status: artifacts.length && buildKey ? 'complete' : 'unavailable', coverage: { scoped: true },
        releases: artifacts.length && buildKey ? [makeRelease({ versionKey: buildKey, versionRaw: `${buildKey} 快照`, series: 'rolling', buildKey, channel: 'stable', supportKind: 'rolling', artifacts, evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'download_page' } })] : [],
      })],
    };
  },
};
