/**
 * Ubuntu adapter (mainline + official flavors as independent tracks).
 * - Filters out beta/daily/RC/snapshot ISOs BEFORE picking series versions.
 * - Matches SHA256SUMS lines by exact filename.
 * - Partial failure in one flavor never removes mainline or other flavors.
 */
import { isUbuntuLts, topBySeries, compareVersions } from '../core/version.js';
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
  fetchDir,
  fetchDigests,
} from './_helpers.js';

const RELEASES_BASE = 'https://releases.ubuntu.com';
const CDIMAGE_BASE = 'https://cdimage.ubuntu.com';

const FLAVORS = [
  ['kubuntu', 'Kubuntu（KDE Plasma）'],
  ['xubuntu', 'Xubuntu（XFCE）'],
  ['lubuntu', 'Lubuntu（LXQt 轻量）'],
  ['ubuntukylin', '优麒麟（Ubuntu Kylin）'],
  ['ubuntu-budgie', 'Ubuntu Budgie'],
  ['ubuntu-mate', 'Ubuntu MATE'],
  ['ubuntustudio', 'Ubuntu Studio'],
  ['ubuntucinnamon', 'Ubuntu Cinnamon'],
  ['ubuntu-unity', 'Ubuntu Unity'],
  ['edubuntu', 'Edubuntu'],
];

async function discoverMainline(ctx) {
  const root = await fetchDir(ctx, `${RELEASES_BASE}/`, { allowedHosts: ['releases.ubuntu.com'] });
  if (!root.ok) {
    return makeUnavailableTrack('mainline', 'Ubuntu 主线版（GNOME）', root.obs.error || `HTTP ${root.obs.status}`);
  }

  const candidateDirs = root.dirs
    .filter((d) => /^\d{2}\.\d{2}(?:\.\d+)?$/.test(d))
    .sort((a, b) => compareVersions(b, a));

  const releases = [];
  const errors = [];
  const selectedSeries = new Set();

  for (const dirName of candidateDirs) {
    const series = dirName.split('.').slice(0, 2).join('.');
    if (selectedSeries.has(series)) continue;
    if (selectedSeries.size >= 2) break;

    const dirUrl = `${RELEASES_BASE}/${dirName}/`;
    const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['releases.ubuntu.com'] });
    if (!listing.ok) {
      errors.push(`${dirName}: ${listing.obs.error || `HTTP ${listing.obs.status}`}`);
      continue;
    }

    // Strict desktop ISO filter (excludes beta, daily, live-server, etc.)
    const byArch = new Map();
    for (const f of listing.files) {
      const m = f.match(/^ubuntu-(\d{2}\.\d{2}(?:\.\d+)?)-desktop-(amd64|arm64)\.iso$/);
      if (!m) continue;
      const [, isoVer, arch] = m;
      if (isoVer.split('.').slice(0,2).join('.') !== series) continue;
      const prev = byArch.get(arch);
      if (!prev || compareVersions(isoVer, prev.isoVer) > 0) {
        byArch.set(arch, { filename: f, isoVer });
      }
    }
    if (!byArch.size) continue;

    selectedSeries.add(series);
    const hasSums = listing.files.includes('SHA256SUMS');
    const hasSig = listing.files.includes('SHA256SUMS.gpg');
    const checksumUrl = hasSums ? `${dirUrl}SHA256SUMS` : null;
    const signatureUrl = hasSig ? `${dirUrl}SHA256SUMS.gpg` : null;

    const releaseVer = [...byArch.values()].map(x=>x.isoVer).sort((a,b)=>compareVersions(b,a))[0];
    const artifacts = [];
    for (const [arch, info] of byArch) {
      if (info.isoVer !== releaseVer) {
        errors.push(arch+' is still syncing '+info.isoVer);
        continue;
      }
      const digests = checksumUrl
        ? await fetchDigests(ctx, checksumUrl, info.filename, {
            allowedHosts: ['releases.ubuntu.com'],
            signatureStatus: hasSig ? 'present_unverified' : 'unsigned',
          })
        : [];
      const torrentName = `${info.filename}.torrent`;
      artifacts.push(makeArtifact({
        variant: 'Desktop',
        archRaw: arch,
        medium: 'desktop_iso',
        filename: info.filename,
        digests,
        auxLinks: {
          checksumUrl,
          signatureUrl,
          torrentUrl: listing.files.includes(torrentName) ? `${dirUrl}${torrentName}` : null,
        },
        locations: [{
          mirrorCode: 'ubuntu-official',
          url: `${dirUrl}${info.filename}`,
          linkKind: 'direct_file',
          evidence: dirUrl,
        }],
        requiredPathSegments: [dirName],
      }));
    }

    // Additional desktop architectures are published separately on cdimage.
    const extraUrl = CDIMAGE_BASE + '/releases/' + series + '/release/';
    const extra = await fetchDir(ctx, extraUrl, { allowedHosts: ['cdimage.ubuntu.com'] });
    if (extra.ok) {
      for (const filename of extra.files) {
        const m = filename.match(/^ubuntu-([\d.]+)-desktop-(arm64|riscv64|amd64v3)\.iso$/);
        if (!m || m[1] !== releaseVer || artifacts.some(a => a.filename === filename)) continue;
        const checksumUrl = extra.files.includes('SHA256SUMS') ? extraUrl + 'SHA256SUMS' : null;
        const digests = checksumUrl ? await fetchDigests(ctx, checksumUrl, filename, { allowedHosts: ['cdimage.ubuntu.com'] }) : [];
        artifacts.push(makeArtifact({
          variant: m[2] === 'amd64v3' ? 'Desktop（x86-64-v3）' : 'Desktop',
          archRaw: m[2] === 'amd64v3' ? 'amd64' : m[2], medium: 'desktop_iso', filename, digests,
          auxLinks: { checksumUrl, torrentUrl: extra.files.includes(filename + '.torrent') ? extraUrl + filename + '.torrent' : null },
          locations: [{ mirrorCode: 'ubuntu-official', url: extraUrl + filename, linkKind: 'direct_file', evidence: extraUrl }],
          requiredPathSegments: ['releases', series, 'release'],
        }));
      }
    }
    releases.push(makeRelease({
      versionKey: releaseVer,
      versionRaw: releaseVer,
      series,
      channel: 'stable',
      supportKind: isUbuntuLts(releaseVer) ? 'lts' : 'standard',
      artifacts,
      evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' },
    }));
  }

  return makeTrackResult({
    code: 'mainline',
    label: 'Ubuntu 主线版（GNOME）',
    status: releases.length ? (errors.length ? 'partial' : 'complete') : 'unavailable',
    coverage: { scoped: true, arches: [...new Set(releases.flatMap((r) => r.artifacts.map((a) => a.arch)))] },
    releases,
    errors,
  });
}

async function discoverFlavor(ctx, code, label) {
  const baseUrl = `${CDIMAGE_BASE}/${code}/releases/`;
  const root = await fetchDir(ctx, baseUrl, { allowedHosts: ['cdimage.ubuntu.com'] });
  if (!root.ok) {
    return makeUnavailableTrack(code, label, root.obs.error || `HTTP ${root.obs.status}`);
  }

  const topDirs = topBySeries(
    root.dirs.filter((d) => /^\d{2}\.\d{2}(?:\.\d+)?$/.test(d)),
    { limit: 2 }
  );
  const releases = [];
  const errors = [];

  for (const dirName of topDirs) {
    const dirUrl = `${baseUrl}${dirName}/release/`;
    const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['cdimage.ubuntu.com'] });
    if (!listing.ok) {
      errors.push(`${dirName}: ${listing.obs.error || `HTTP ${listing.obs.status}`}`);
      continue;
    }
    const isoRe = new RegExp(`^${code}-(\\d{2}\\.\\d{2}(?:\\.\\d+)?)-(desktop|minimal)-(amd64|arm64|riscv64)\\.iso$`);
    const matches = listing.files
      .map((f) => ({ filename: f, m: f.match(isoRe) }))
      .filter((x) => x.m && x.m[1].split('.').slice(0, 2).join('.') === dirName.split('.').slice(0, 2).join('.'))
      .sort((a, b) => compareVersions(b.m[1], a.m[1]));
    if (!matches.length) continue;

    const latestVer = matches[0].m[1];
    const hasSums = listing.files.includes('SHA256SUMS');
    const hasSig = listing.files.includes('SHA256SUMS.gpg');
    const checksumUrl = hasSums ? `${dirUrl}SHA256SUMS` : null;
    const signatureUrl = hasSig ? `${dirUrl}SHA256SUMS.gpg` : null;

    const artifacts = [];
    for (const { filename, m } of matches) {
      if (m[1] !== latestVer) continue;
      const arch = m[3];
      const digests = checksumUrl
        ? await fetchDigests(ctx, checksumUrl, filename, {
            allowedHosts: ['cdimage.ubuntu.com'],
            signatureStatus: hasSig ? 'present_unverified' : 'unsigned',
          })
        : [];
      artifacts.push(makeArtifact({
        variant: m[2] === 'minimal' ? 'Minimal' : 'Desktop',
        archRaw: arch,
        medium: 'desktop_iso',
        filename,
        digests,
        auxLinks: { checksumUrl, signatureUrl },
        locations: [{
          mirrorCode: 'ubuntu-official',
          url: `${dirUrl}${filename}`,
          linkKind: 'direct_file',
          evidence: dirUrl,
        }],
        requiredPathSegments: [code, 'releases', dirName, 'release'],
      }));
    }

    releases.push(makeRelease({
      versionKey: latestVer,
      versionRaw: latestVer,
      series: latestVer.split('.').slice(0, 2).join('.'),
      channel: 'stable',
      supportKind: isUbuntuLts(latestVer) ? 'lts' : 'standard',
      artifacts,
      evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' },
    }));
  }

  return makeTrackResult({
    code,
    label,
    status: releases.length ? (errors.length ? 'partial' : 'complete') : 'unavailable',
    coverage: { scoped: true },
    releases,
    errors,
  });
}

export default {
  slug: 'ubuntu',
  name: 'Ubuntu',
  tracks: [
    { code: 'mainline', label: 'Ubuntu 主线版（GNOME）', model: 'fixed' },
    ...FLAVORS.map(([code, label]) => ({ code, label, model: 'fixed' })),
  ],
  sourceIds: ['ubuntu-releases', 'ubuntu-cdimage'],

  async discover(ctx) {
    const results = [await discoverMainline(ctx)];
    const enabledFlavors = ctx.options?.ubuntuFlavors ?? FLAVORS;
    for (const [code, label] of enabledFlavors) {
      results.push(await discoverFlavor(ctx, code, label));
    }
    return { slug: 'ubuntu', tracks: results };
  },
};
