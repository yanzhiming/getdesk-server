/**
 * Linux Mint adapter (mainline + LMDE as independent tracks).
 * - Handles single-integer versions such as Linux Mint 27.
 * - Keeps mainline and LMDE failures isolated from each other.
 */
import { compareVersions } from '../core/version.js';
import {
  makeTrackResult,
  makeUnavailableTrack,
  makeRelease,
  makeArtifact,
  fetchDir,
  fetchDigests,
} from './_helpers.js';

const BASE = 'https://mirrors.edge.kernel.org/linuxmint';
const DESK_LABELS = { cinnamon: 'Cinnamon', mate: 'MATE', xfce: 'XFCE' };

async function discoverMainline(ctx) {
  const root = await fetchDir(ctx, `${BASE}/stable/`, { allowedHosts: ['mirrors.edge.kernel.org'] });
  if (!root.ok) {
    return makeUnavailableTrack('mainline', 'Linux Mint 主线版（Ubuntu 基座）', root.obs.error || `HTTP ${root.obs.status}`);
  }

  // Matches both "27" (single integer) and "22.3" (major.minor)
  const topVers = root.dirs
    .filter((d) => /^\d+(?:\.\d+)?$/.test(d))
    .sort((a, b) => compareVersions(b, a))
    .slice(0, 2);

  const releases = [];
  const errors = [];

  for (const ver of topVers) {
    const dirUrl = `${BASE}/stable/${ver}/`;
    const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['mirrors.edge.kernel.org'] });
    if (!listing.ok) {
      errors.push(`${ver}: ${listing.obs.error || `HTTP ${listing.obs.status}`}`);
      continue;
    }

    const hasSums = listing.files.includes('sha256sum.txt');
    const hasSig = listing.files.includes('sha256sum.txt.gpg');
    const checksumUrl = hasSums ? `${dirUrl}sha256sum.txt` : null;
    const signatureUrl = hasSig ? `${dirUrl}sha256sum.txt.gpg` : null;

    const artifacts = [];
    for (const f of listing.files) {
      const m = f.match(/^linuxmint-(\d+(?:\.\d+)?)-(cinnamon|mate|xfce)-64bit\.iso$/);
      if (!m) continue;
      const digests = checksumUrl
        ? await fetchDigests(ctx, checksumUrl, f, {
            allowedHosts: ['mirrors.edge.kernel.org'],
            signatureStatus: hasSig ? 'present_unverified' : 'unsigned',
          })
        : [];
      artifacts.push(makeArtifact({
        variant: DESK_LABELS[m[2]],
        archRaw: 'amd64',
        medium: 'desktop_iso',
        filename: f,
        digests,
        auxLinks: { checksumUrl, signatureUrl },
        locations: [{
          mirrorCode: 'linuxmint-official',
          url: `${dirUrl}${f}`,
          linkKind: 'direct_file',
          evidence: dirUrl,
        }],
        requiredPathSegments: ['stable', ver],
      }));
    }

    if (artifacts.length) {
      releases.push(makeRelease({
        versionKey: ver,
        versionRaw: ver,
        series: ver.split('.')[0],
        channel: 'stable',
        supportKind: 'lts',
        artifacts,
        evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' },
      }));
    }
  }

  return makeTrackResult({
    code: 'mainline',
    label: 'Linux Mint 主线版（Ubuntu 基座）',
    status: releases.length ? (errors.length ? 'partial' : 'complete') : 'unavailable',
    coverage: { scoped: true },
    releases,
    errors,
  });
}

async function discoverLmde(ctx) {
  const dirUrl = `${BASE}/debian/`;
  const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['mirrors.edge.kernel.org'] });
  if (!listing.ok) {
    return makeUnavailableTrack('lmde', 'LMDE（Debian 基座）', listing.obs.error || `HTTP ${listing.obs.status}`);
  }

  const matches = listing.files
    .map((f) => ({ filename: f, m: f.match(/^lmde-(\d+(?:\.\d+)?)-cinnamon-(32|64)bit\.iso$/) }))
    .filter((x) => x.m)
    .sort((a, b) => compareVersions(b.m[1], a.m[1]));

  const hasSums = listing.files.includes('sha256sum.txt');
  const hasSig = listing.files.includes('sha256sum.txt.gpg');
  const checksumUrl = hasSums ? `${dirUrl}sha256sum.txt` : null;
  const signatureUrl = hasSig ? `${dirUrl}sha256sum.txt.gpg` : null;

  const releases = [];
  for (const num of [...new Set(matches.map(x => x.m[1]))].slice(0, 2)) {
    const artifacts = [];
    for (const item of matches.filter(x => x.m[1] === num)) {
      const digests = checksumUrl
        ? await fetchDigests(ctx, checksumUrl, item.filename, {
            allowedHosts: ['mirrors.edge.kernel.org'],
            signatureStatus: hasSig ? 'present_unverified' : 'unsigned',
          })
        : [];
      artifacts.push(makeArtifact({
        variant: 'Cinnamon',
        archRaw: item.m[2] === '32' ? 'i386' : 'amd64',
        medium: 'desktop_iso',
        filename: item.filename,
        digests,
        auxLinks: { checksumUrl, signatureUrl },
        locations: [{
          mirrorCode: 'linuxmint-official',
          url: `${dirUrl}${item.filename}`,
          linkKind: 'direct_file',
          evidence: dirUrl,
        }],
        requiredPathSegments: ['debian'],
      }));
    }
    releases.push(makeRelease({
      versionKey: num,
      versionRaw: `LMDE ${num}`,
      series: `LMDE-${num}`,
      channel: 'stable',
      supportKind: 'standard',
      artifacts,
      evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' },
    }));
  }

  return makeTrackResult({
    code: 'lmde',
    label: 'LMDE（Debian 基座）',
    status: releases.length ? 'complete' : 'unavailable',
    coverage: { scoped: true },
    releases,
  });
}

export default {
  slug: 'linux-mint',
  name: 'Linux Mint',
  tracks: [
    { code: 'mainline', label: 'Linux Mint 主线版（Ubuntu 基座）', model: 'fixed' },
    { code: 'lmde', label: 'LMDE（Debian 基座）', model: 'fixed' },
  ],
  sourceIds: ['linux-mint-download'],

  async discover(ctx) {
    const main = await discoverMainline(ctx);
    const lmde = await discoverLmde(ctx);
    return { slug: 'linux-mint', tracks: [main, lmde] };
  },
};
