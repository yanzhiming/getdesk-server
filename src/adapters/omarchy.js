import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, extractHrefs } from './_helpers.js';

const PAGE_URL = 'https://omarchy.org/';
export default {
  slug: 'omarchy', name: 'Omarchy',
  tracks: [{ code: 'mainline', label: 'Omarchy Desktop', model: 'fixed' }],
  sourceIds: ['omarchy-home'],
  async discover(ctx) {
    const obs = await ctx.http.getText(PAGE_URL, { allowedHosts: ['omarchy.org', 'iso.omarchy.org'] });
    if (!obs.ok) return { slug: 'omarchy', tracks: [makeUnavailableTrack('mainline', 'Omarchy Desktop', obs.error || `HTTP ${obs.status}`)] };
    const hrefs = extractHrefs(obs.text, /omarchy-.*\.iso$/i);
    if (!hrefs.length) return { slug: 'omarchy', tracks: [makeUnavailableTrack('mainline', 'Omarchy Desktop', 'no Omarchy ISO links found')] };
    let ver = null;
    const artifacts = [];
    for (const url of hrefs) {
      const filename = url.split('/').pop();
      const vm = filename.match(/omarchy-(\d+\.\d+\.\d+)/i);
      if (vm) ver = ver ?? vm[1];
      const isSnap = /snapdragon/i.test(filename);
      const isArm = /aarch64|arm64/i.test(filename);
      artifacts.push(makeArtifact({
        variant: isSnap ? 'ARM64 Snapdragon' : isArm ? 'ARM64' : 'x86_64',
        archRaw: isSnap ? 'snapdragon' : isArm ? 'aarch64' : 'x86_64',
        device: isSnap ? 'snapdragon' : 'generic',
        medium: 'desktop_iso', filename,
        auxLinks: { signatureUrl: `${url}.sig` },
        locations: [{ mirrorCode: 'omarchy-official', url, linkKind: 'direct_file', evidence: PAGE_URL }],
      }));
    }
    return {
      slug: 'omarchy',
      tracks: [makeTrackResult({
        code: 'mainline', label: 'Omarchy Desktop', status: ver && artifacts.length ? 'complete' : 'unavailable', coverage: { scoped: true },
        releases: ver && artifacts.length ? [makeRelease({ versionKey: ver, versionRaw: ver, channel: 'stable', supportKind: 'standard', artifacts, evidence: { sourceUrl: PAGE_URL, fetchedAt: obs.checkedAt, locator: 'homepage' } })] : [],
      })],
    };
  },
};
