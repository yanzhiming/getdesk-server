import { extractBuildKey } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, extractHrefs } from './_helpers.js';

const PAGE_URL = 'https://endeavouros.com/download/';
export default {
  slug: 'endeavouros', name: 'EndeavourOS',
  tracks: [{ code: 'mainline', label: 'EndeavourOS Live ISO', model: 'rolling' }],
  sourceIds: ['endeavouros-page'],
  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['endeavouros.com'] });
    if (!obs.ok) return { slug: 'endeavouros', tracks: [makeUnavailableTrack('mainline', 'EndeavourOS Live ISO', obs.error || `HTTP ${obs.status}`)] };
    const hrefs = extractHrefs(obs.text, /EndeavourOS_[^/]+\.iso$/i);
    if (!hrefs.length) return { slug: 'endeavouros', tracks: [makeUnavailableTrack('mainline', 'EndeavourOS Live ISO', 'no ISO links found')] };
    const filename = hrefs[0].split('/').pop();
    const buildKey = extractBuildKey(filename) || filename;
    const codename = filename.match(/^EndeavourOS_(.+?)-\d{4}\.\d{2}\.\d{2}/i)?.[1] ?? null;
    const locations = hrefs.map((url) => ({ mirrorCode: 'upstream', url, linkKind: 'direct_file', evidence: PAGE_URL }));
    return {
      slug: 'endeavouros',
      tracks: [makeTrackResult({
        code: 'mainline', label: 'EndeavourOS Live ISO', status: 'complete', coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: buildKey, versionRaw: codename ? `${codename} ${buildKey}` : buildKey, series: 'rolling', buildKey,
          codename, channel: 'stable', supportKind: 'rolling',
          artifacts: [makeArtifact({
            variant: 'Live 安装镜像', archRaw: 'x86_64', medium: 'live_iso', filename,
            auxLinks: { checksumUrl: `${hrefs[0]}.sha512sum`, signatureUrl: `${hrefs[0]}.sig` },
            locations,
          })],
          evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'download_page' },
        })],
      })],
    };
  },
};
