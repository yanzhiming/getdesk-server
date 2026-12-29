import { compareVersions } from '../core/version.js';
import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, fetchDir, fetchDigests } from './_helpers.js';

const ROOT = 'https://iso.builds.garudalinux.org/iso/garuda/';
const EDITIONS = [['dr460nized', 'Dr460nized'], ['gnome', 'GNOME'], ['xfce', 'Xfce'], ['kde-lite', 'KDE Lite'],
  ['dr460nized-gaming', 'Dr460nized Gaming'], ['cinnamon', 'Cinnamon'], ['hyprland', 'Hyprland'],
  ['i3', 'i3'], ['mokka', 'Mokka'], ['sway', 'Sway']];
export default {
  slug: 'garuda', name: 'Garuda Linux',
  tracks: EDITIONS.map(([code, label]) => ({ code, label: `Garuda ${label}`, model: 'rolling' })),
  sourceIds: ['garuda-builds'],
  async discover(ctx) {
    const tracks = [];
    for (const [code, label] of EDITIONS) {
      const root = await fetchDir(ctx, `${ROOT}${code}/`, { allowedHosts: ['iso.builds.garudalinux.org'] });
      if (!root.ok) { tracks.push(makeUnavailableTrack(code, `Garuda ${label}`, root.obs.error || `HTTP ${root.obs.status}`)); continue; }
      const builds = root.dirs.filter((d) => /^\d{6}$/.test(d)).sort((a, b) => compareVersions(b, a));
      if (!builds.length) { tracks.push(makeUnavailableTrack(code, `Garuda ${label}`, 'no build dir')); continue; }
      const latest = builds[0];
      const dirUrl = `${ROOT}${code}/${latest}/`;
      const listing = await fetchDir(ctx, dirUrl, { allowedHosts: ['iso.builds.garudalinux.org'] });
      if (!listing.ok) { tracks.push(makeUnavailableTrack(code, `Garuda ${label}`, listing.obs.error || `HTTP ${listing.obs.status}`)); continue; }
      const iso = listing.files.find((f) => /\.iso$/i.test(f));
      if (!iso) { tracks.push(makeUnavailableTrack(code, `Garuda ${label}`, 'no ISO in latest build')); continue; }
      const checksumUrl = listing.files.includes(`${iso}.sha256`) ? `${dirUrl}${iso}.sha256` : null;
      const digests = checksumUrl ? await fetchDigests(ctx, checksumUrl, iso, { allowedHosts: ['iso.builds.garudalinux.org'], defaultAlgorithm: 'sha256' }) : [];
      tracks.push(makeTrackResult({
        code, label: `Garuda ${label}`, status: 'complete', coverage: { scoped: true },
        releases: [makeRelease({
          versionKey: latest, versionRaw: latest, series: code, buildKey: latest, channel: 'stable', supportKind: 'rolling',
          artifacts: [makeArtifact({ variant: label, archRaw: 'x86_64', medium: 'live_iso', filename: iso, digests, auxLinks: { checksumUrl }, locations: [{ mirrorCode: 'garuda-official', url: `${dirUrl}${iso}`, linkKind: 'direct_file', evidence: dirUrl }], requiredPathSegments: [code, latest] })],
          evidence: { sourceUrl: dirUrl, fetchedAt: listing.obs.checkedAt, locator: 'directory_listing' },
        })],
      }));
    }
    return { slug: 'garuda', tracks };
  },
};
