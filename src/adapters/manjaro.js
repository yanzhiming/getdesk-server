import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, extractHrefs, fetchDigests } from './_helpers.js';

const PAGE_URL = 'https://manjaro.org/products/download/x86';
export default {
  slug: 'manjaro', name: 'Manjaro Linux',
  tracks: [{ code: 'x86', label: 'Manjaro x86 桌面版', model: 'rolling' }],
  sourceIds: ['manjaro-x86'],
  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['manjaro.org'] });
    if (!obs.ok) return { slug: 'manjaro', tracks: [makeUnavailableTrack('x86', 'Manjaro x86 桌面版', obs.error || `HTTP ${obs.status}`)] };
    const hrefs = extractHrefs(obs.text, /^https:\/\/download\.manjaro\.org\/.+\.iso$/i);
    if (!hrefs.length) return { slug: 'manjaro', tracks: [makeUnavailableTrack('x86', 'Manjaro x86 桌面版', 'no Manjaro ISO href found')] };
    const byVer = new Map();
    for (const url of hrefs) {
      const filename = url.split('/').pop();
      const m = filename.match(/^manjaro-([a-z0-9]+)-(\d+\.\d+\.\d+)-(\d+)-/i);
      if (!m) continue;
      const [, edition, ver, build] = m;
      const checksumUrl = `${url}.sha256`;
      const digests = await fetchDigests(ctx, checksumUrl, filename, { allowedHosts: ['download.manjaro.org'], defaultAlgorithm: 'sha256' });
      if (!byVer.has(ver)) byVer.set(ver, { build, artifacts: [] });
      byVer.get(ver).artifacts.push(makeArtifact({
        variant: edition.toUpperCase(), archRaw: 'x86_64', medium: 'live_iso', filename, digests,
        auxLinks: { checksumUrl },
        locations: [{ mirrorCode: 'manjaro-official', url, linkKind: 'direct_file', evidence: PAGE_URL }],
        requiredPathSegments: [edition, ver],
      }));
    }
    const releases = [...byVer.entries()].map(([ver, info]) => makeRelease({
      versionKey: ver, versionRaw: ver, buildKey: info.build, channel: 'stable', supportKind: 'rolling',
      artifacts: info.artifacts, evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'download_page' },
    }));
    return { slug: 'manjaro', tracks: [makeTrackResult({ code: 'x86', label: 'Manjaro x86 桌面版', status: releases.length ? 'complete' : 'unavailable', coverage: { scoped: true }, releases })] };
  },
};
