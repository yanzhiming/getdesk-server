import { normalizeLegacy } from '../src/core/identity.js';
/**
 * One-way offline importer: converts legacy data/distros.json into the v2 mergedState
 * baseline without making any network requests.
 *
 * Legacy `verifiedAt` is preserved ONLY as `legacyVerifiedAt` — never converted to
 * a fresh probe success.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeArch, detectFormat } from '../src/core/schema.js';
import { parseSortKey, extractBuildKey } from '../src/core/version.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_INPUT = join(__dirname, '../data/distros.json');
const DEFAULT_OUTPUT = join(__dirname, '../data/v2-baseline.json');

const ENTRYPOINT_HOSTS = ['bazzite.gg', 'developer.kaihong.com', 'sourceforge.net/projects/', 'github.com/'];

function isEntrypointUrl(url) {
  const s = String(url || '').toLowerCase();
  if (/\.(iso|img\.lzma|img\.xz|img\.gz|zip)(\/download)?$/i.test(s)) return false;
  return ENTRYPOINT_HOSTS.some((h) => s.includes(h)) || s.endsWith('/');
}

export function convertLegacyDistros(legacyDistros) {
  const state = {};
  const stats = { distros: 0, releases: 0, artifacts: 0, entrypoints: 0, links: 0, legacyVerifiedLinks: 0 };

  for (const d of legacyDistros) {
    stats.distros += 1;
    const tracks = {};

    for (const v of d.versions ?? []) {
      const trackCode = v.edition ? String(v.edition).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'default' : 'mainline';
      if (!tracks[trackCode]) {
        tracks[trackCode] = { code: trackCode, label: v.edition ?? `${d.name} 主线`, status: 'complete', releases: [], errors: [] };
      }

      const artifacts = [];
      const entrypoints = [];

      for (const f of v.files ?? []) {
        const mirrors = f.mirrors ?? [];
        const directLinks = [];
        for (const m of mirrors) {
          stats.links += 1;
          if (m.verifiedAt) stats.legacyVerifiedLinks += 1;
          if (isEntrypointUrl(m.url)) {
            entrypoints.push({
              kind: m.url.includes('kaihong') ? 'login_page' : m.url.includes('bazzite.gg') ? 'selector' : 'directory',
              url: m.url,
              requiresLogin: m.url.includes('kaihong'),
              legacyName: m.name,
            });
            stats.entrypoints += 1;
          } else {
            directLinks.push({
              mirrorCode: m.name,
              url: m.url,
              linkKind: /\.zip$/i.test(m.url) ? 'compressed_archive' : 'direct_file',
              legacyVerifiedAt: m.verifiedAt ?? null,
              probeStatus: 'unknown', // Never treat legacy verifiedAt as fresh probe success
            });
          }
        }

        if (directLinks.length) {
          const filename = new URL(directLinks[0].url).pathname.replace(/\/download$/, '').split('/').pop();
          const fmt = detectFormat(filename);
          artifacts.push({
            variant: f.variant,
            arch: normalizeArch(f.arch),
            archRaw: f.arch,
            device: 'generic',
            medium: fmt === 'zip' ? 'archive_zip' : fmt === 'img.lzma' ? 'compressed_img' : /netinst/i.test(filename) ? 'netinst_iso' : /dvd/i.test(filename) ? 'dvd_iso' : /live/i.test(filename) ? 'live_iso' : 'desktop_iso',
            filename,
            format: fmt,
            sizeBytes: null,
            digests: [],
            auxLinks: {
              checksumUrl: f.checksumUrl ?? null,
              signatureUrl: null,
              torrentUrl: f.torrent ?? null,
            },
            locations: directLinks,
          });
          stats.artifacts += 1;
        }
      }

      tracks[trackCode].releases.push({
        versionKey: v.version,
        versionRaw: v.version,
        series: String(v.version).split('.').slice(0, 2).join('.'),
        buildKey: extractBuildKey(v.version) ?? 'none',
        channel: /beta/i.test(v.version) ? 'beta_public' : 'stable',
        supportKind: v.lts ? 'lts' : d.rolling ? 'rolling' : 'unknown',
        releasedOn: null,
        supportedUntil: null,
        codename: null,
        sortKey: parseSortKey(v.version, { distro: d.slug }),
        artifacts,
        entrypoints,
        evidence: { sourceUrl: 'legacy:server/data/distros.json', fetchedAt: null, locator: `${d.slug}:${v.version}` },
      });
      stats.releases += 1;
    }

    state[d.slug] = { slug: d.slug, tracks };
  }

  return { state: normalizeLegacy(state), stats };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const legacy = JSON.parse(readFileSync(DEFAULT_INPUT, 'utf8'));
  const { state, stats } = convertLegacyDistros(legacy);
  mkdirSync(dirname(DEFAULT_OUTPUT), { recursive: true });
  writeFileSync(DEFAULT_OUTPUT, JSON.stringify({ importedAt: new Date().toISOString(), stats, state }, null, 2) + '\n', 'utf8');
  console.log('Legacy baseline imported:', stats);
}
