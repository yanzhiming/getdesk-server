/**
 * Fedora adapter using official structured releases.json API.
 * - Filters out Beta / test / non-ISO / Server / container artifacts.
 * - Preserves compose IDs (e.g. 45-1.4) in buildKey.
 * - Captures official sha256 and sizeBytes from JSON entries.
 */
import { isPreviewString, compareVersions } from '../core/version.js';
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
} from './_helpers.js';

const RELEASES_JSON_URL = 'https://fedoraproject.org/releases.json';
const ALLOWED_VARIANTS = new Map([
  ['Workstation', 'Workstation'],
  ['KDE', 'KDE Plasma'],
  ['Silverblue', 'Silverblue（原子·GNOME）'],
  ['Kinoite', 'Kinoite（原子·KDE Plasma）'],
  ['Sericea', 'Sericea（原子·Sway）'],
  ['Onyx', 'Onyx（原子·Budgie）'],
  ['COSMIC-Atomic', 'COSMIC Atomic（原子·COSMIC）'],
]);

function extractComposeBuild(filename) {
  const m = String(filename).match(/-(\d+-\d+\.\d+)\./);
  return m ? m[1] : 'none';
}

export default {
  slug: 'fedora',
  name: 'Fedora',
  tracks: [{ code: 'mainline', label: 'Fedora Desktop', model: 'fixed' }],
  sourceIds: ['fedora-releases-json'],

  async discover(ctx) {
    const obs = await ctx.http.getText(RELEASES_JSON_URL, {
      allowedHosts: ['fedoraproject.org'],
      headers: { Accept: 'application/json' },
    });
    if (!obs.ok) {
      return { slug: 'fedora', tracks: [makeUnavailableTrack('mainline', 'Fedora Desktop', obs.error || `HTTP ${obs.status}`)] };
    }

    let entries;
    try {
      entries = JSON.parse(obs.text);
      if (!Array.isArray(entries)) throw new Error('releases.json is not an array');
    } catch (e) {
      return {
        slug: 'fedora',
        tracks: [makeTrackResult({ code: 'mainline', label: 'Fedora Desktop', status: 'parse_error', errors: [e.message] })],
      };
    }

    // Group valid stable desktop ISOs by numeric version
    const byVersion = new Map();
    for (const item of entries) {
      const ver = String(item?.version ?? '').trim();
      if (!/^\d+$/.test(ver)) continue; // Exclude "45 Beta", "Rawhide", etc.
      if (isPreviewString(ver) || isPreviewString(item?.link)) continue;
      if (item?.test === true) continue;

      const variantKey = item?.variant;
      const variantLabel = ALLOWED_VARIANTS.get(variantKey);
      if (!variantLabel) continue;

      const link = String(item?.link ?? '');
      if (!link.endsWith('.iso') || /netinst|server|container|oci/i.test(link)) continue;

      const filename = link.split('/').pop();
      const buildKey = extractComposeBuild(filename);
      const sizeNum = item?.size != null ? Number(item.size) : null;
      const sizeBytes = Number.isInteger(sizeNum) && sizeNum > 0 ? sizeNum : null;
      const sha256 = typeof item?.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(item.sha256)
        ? item.sha256.toLowerCase()
        : null;

      if (!byVersion.has(ver)) byVersion.set(ver, []);
      byVersion.get(ver).push(makeArtifact({
        variant: variantLabel,
        archRaw: item?.arch ?? 'x86_64',
        medium: /live/i.test(filename) ? 'live_iso' : 'desktop_iso',
        filename,
        sizeBytes,
        digests: sha256
          ? [{ algorithm: 'sha256', digest: sha256, scope: 'download', signatureStatus: 'unknown', sourceUrl: RELEASES_JSON_URL }]
          : [],
        locations: [{
          mirrorCode: 'fedora-official',
          url: link,
          linkKind: 'direct_file',
          evidence: RELEASES_JSON_URL,
        }],
        requiredPathSegments: [ver, variantKey],
      }));
    }

    const topVers = [...byVersion.keys()].sort((a, b) => compareVersions(b, a)).slice(0, 2);
    const releases = topVers.map((ver) => {
      const artifacts = byVersion.get(ver)
        .sort((a, b) => a.variant.localeCompare(b.variant) || a.arch.localeCompare(b.arch) || a.filename.localeCompare(b.filename));
      const buildKey = extractComposeBuild(artifacts[0]?.filename ?? '') || 'none';
      return makeRelease({
        versionKey: ver,
        versionRaw: ver,
        series: ver,
        buildKey,
        channel: 'stable',
        supportKind: 'standard',
        artifacts,
        evidence: { sourceUrl: RELEASES_JSON_URL, fetchedAt: obs.checkedAt, locator: `releases.json[version=${ver}]` },
      });
    });

    return {
      slug: 'fedora',
      tracks: [makeTrackResult({
        code: 'mainline',
        label: 'Fedora Desktop',
        status: releases.length ? 'complete' : 'unavailable',
        coverage: { scoped: true },
        releases,
      })],
    };
  },
};
