import { compareVersions } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, fetchDir, fetchDigests } from './_helpers.js';

const ROOT = 'https://cdimage.kali.org/';
export default {
  slug: 'kali-linux', name: 'Kali Linux',
  tracks: [{ code: 'stable', label: 'Kali Linux 正式版', model: 'fixed' }],
  sourceIds: ['kali-linux-page'],
  async discover(ctx) {
    const root = await fetchDir(ctx, ROOT, { allowedHosts: ['cdimage.kali.org'] });
    if (!root.ok) return { slug: 'kali-linux', tracks: [makeUnavailableTrack('stable', 'Kali Linux 正式版', root.obs.error || `HTTP ${root.obs.status}`)] };
    const topVers = root.dirs.filter((d) => /^kali-\d{4}\.\d+$/.test(d)).sort((a, b) => compareVersions(b, a)).slice(0, 2);
    const releases = [];
    for (const dir of topVers) {
      const ver = dir.replace(/^kali-/, '');
      const dirUrl = `${ROOT}${dir}/`;
      const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['cdimage.kali.org'] });
      if (!listing.ok) continue;
      const hasSums = listing.files.includes('SHA256SUMS');
      const checksumUrl = hasSums ? `${dirUrl}SHA256SUMS` : null;
      const signatureUrl = listing.files.includes('SHA256SUMS.gpg') ? `${dirUrl}SHA256SUMS.gpg` : null;
      const artifacts = [];
      const entrypoints = [];
      for (const file of listing.files) {
        const torrent = file.match(/^kali-linux-([\d.]+)-(live|live-everything|installer-everything)-(amd64|arm64)\.iso\.torrent$/);
        if (torrent && torrent[1] === ver && !listing.files.includes(file.slice(0, -8))) {
          entrypoints.push({ kind: 'release_page', url: dirUrl + file, requiresLogin: false });
        }
      }
      for (const f of listing.files) {
        const m = f.match(/^kali-linux-[\d.]+-(installer|live|installer-netinst|installer-purple|installer-everything|live-everything)-(amd64|arm64)\.iso$/i);
        if (!m || !f.startsWith('kali-linux-' + ver + '-')) continue;
        const [, kind, arch] = m;
        const digests = checksumUrl ? await fetchDigests(ctx, checksumUrl, f, { allowedHosts: ['cdimage.kali.org'], signatureStatus: signatureUrl ? 'present_unverified' : 'unsigned' }) : [];
        artifacts.push(makeArtifact({
          variant: kind === 'installer-purple' ? 'Kali Purple' : kind.endsWith('everything') ? kind : kind === 'live' ? 'Live 桌面' : kind === 'installer-netinst' ? 'Netinst 网络安装' : 'Installer 离线安装',
          archRaw: arch,
          medium: kind.startsWith('live') ? 'live_iso' : kind === 'installer-netinst' ? 'netinst_iso' : 'offline_iso',
          filename: f, digests, auxLinks: { checksumUrl, signatureUrl, torrentUrl: listing.files.includes(f + '.torrent') ? dirUrl + f + '.torrent' : null },
          locations: [{ mirrorCode: 'kali-official', url: `${dirUrl}${f}`, linkKind: 'direct_file', evidence: dirUrl }],
          requiredPathSegments: [dir],
        }));
      }
      if (artifacts.length) {
        releases.push(makeRelease({ versionKey: ver, versionRaw: ver, channel: 'stable', supportKind: 'standard', artifacts, entrypoints, evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' } }));
      }
    }
    return { slug: 'kali-linux', tracks: [makeTrackResult({ code: 'stable', label: 'Kali Linux 正式版', status: releases.length ? 'complete' : 'unavailable', coverage: { scoped: true }, releases })] };
  },
};
