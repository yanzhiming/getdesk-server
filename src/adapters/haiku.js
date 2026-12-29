/**
 * Haiku adapter.
 * - Handles unquoted `href=https://...` attributes on get-haiku page.
 * - Preserves official public release label (e.g. R1/beta6) with channel = 'beta_public'.
 * - Parses inline SHA256 table from get-haiku page.
 */
import { parseChecksumManifest } from '../core/checksum.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, extractHrefs } from './_helpers.js';

const PAGE_URL = 'https://www.haiku-os.org/get-haiku/';

export default {
  slug: 'haiku',
  name: 'Haiku',
  tracks: [{ code: 'mainline', label: 'Haiku Anyboot', model: 'fixed' }],
  sourceIds: ['haiku-page'],

  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['www.haiku-os.org'] });
    if (!obs.ok) {
      return { slug: 'haiku', tracks: [makeUnavailableTrack('mainline', 'Haiku Anyboot', obs.error || `HTTP ${obs.status}`, obs)] };
    }

    const digestEntries = parseChecksumManifest(obs.text.replace(/<[^>]+>/g, '\n'));
    const byFile = new Map(digestEntries.map((e) => [e.filename, e]));
    const hrefs = extractHrefs(obs.text, /haiku-r1(?:beta|alpha)\d+-[a-z0-9_]+-anyboot\.iso$/i);

    const byVer = new Map();
    for (const href of hrefs) {
      const filename = href.split('/').pop();
      const m = filename.match(/^haiku-(r1(?:beta|alpha)\d+)-(x86_64|x86_gcc2h)-anyboot\.iso$/i);
      if (!m) continue;
      const [, ver, arch] = m;
      if (!byVer.has(ver)) byVer.set(ver, new Map());
      const archMap = byVer.get(ver);
      if (!archMap.has(filename)) {
        const digest = byFile.get(filename);
        archMap.set(filename, makeArtifact({
          variant: arch === 'x86_64' ? '64 位 Anyboot' : '32 位 Anyboot (gcc2h)',
          archRaw: arch,
          medium: 'live_iso',
          filename,
          digests: digest
            ? [{ algorithm: digest.algorithm, digest: digest.digest, scope: 'download', signatureStatus: 'unknown', sourceUrl: PAGE_URL }]
            : [],
          locations: [],
          requiredPathSegments: [ver],
        }));
      }
      const art = archMap.get(filename);
      if (!art.locations.some((l) => l.url === href)) {
        art.locations.push({ mirrorCode: 'haiku-mirror', url: href, linkKind: 'direct_file', evidence: PAGE_URL });
      }
    }

    const releases = [...byVer.entries()].map(([ver, archMap]) => makeRelease({
      versionKey: ver,
      versionRaw: ver.replace(/^r1beta/i, 'R1/beta').replace(/^r1alpha/i, 'R1/alpha'),
      series: 'R1',
      channel: 'beta_public',
      supportKind: 'unknown',
      artifacts: [...archMap.values()],
      entrypoints: [{ kind: 'release_page', url: PAGE_URL, requiresLogin: false }],
      evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'get_haiku_page' },
    }));

    return {
      slug: 'haiku',
      tracks: [makeTrackResult({
        code: 'mainline',
        label: 'Haiku Anyboot',
        status: releases.length ? 'complete' : 'unavailable',
        coverage: { scoped: true },
        releases,
      })],
    };
  },
};
