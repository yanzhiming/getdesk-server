import { makeTrackResult, makeUnavailableTrack, makeRelease, makeArtifact, extractHrefs } from './_helpers.js';

const SF_FINAL = 'https://sourceforge.net/projects/mx-linux/files/Final/';
export default {
  slug: 'mx-linux', name: 'MX Linux',
  tracks: [{ code: 'xfce', label: 'MX Linux Xfce', model: 'fixed' }, { code: 'kde', label: 'MX Linux KDE', model: 'fixed' }, { code: 'fluxbox', label: 'MX Linux Fluxbox', model: 'fixed' }],
  sourceIds: ['mx-linux-sf'],
  async discover(ctx) {
    const tracks = [];
    for (const [code, dir, label] of [['xfce', 'Xfce', 'MX Linux Xfce'], ['kde', 'KDE', 'MX Linux KDE'], ['fluxbox', 'Fluxbox', 'MX Linux Fluxbox']]) {
      const url = `${SF_FINAL}${dir}/`;
      const obs = await ctx.http.getText(url, { allowedHosts: ['sourceforge.net'] });
      if (!obs.ok) { tracks.push(makeUnavailableTrack(code, label, obs.error || `HTTP ${obs.status}`)); continue; }
      const hrefs = extractHrefs(obs.text, /MX-[\d.]+_.*\.iso(?:\/download)?$/i)
        .map(h => new URL(h,url)).filter(u => u.href.startsWith(url))
        .map(u => u.href.replace(/(?:\/download)?$/, '/download'));
      const artifacts = [];
      let ver = null;
      for (const href of new Set(hrefs)) {
        const filename = href.replace(/\/download$/i, '').split('/').pop();
        const vm = filename.match(/^MX-([\d.]+)_/i);
        if (!vm) continue;
        ver = ver ?? vm[1];
        if (vm[1] !== ver) continue;
        artifacts.push(makeArtifact({
          variant: /ahs/i.test(filename) ? `${dir} AHS` : dir,
          archRaw: /386|x86\.iso/i.test(filename) ? 'i386' : 'x86_64',
          medium: 'live_iso', filename,
          locations: [{ mirrorCode: 'sourceforge', url: new URL(href, url).href, linkKind: 'direct_file', evidence: url }],
        }));
      }
      tracks.push(ver && artifacts.length
        ? makeTrackResult({ code, label, status: 'complete', coverage: { scoped: true }, releases: [makeRelease({ versionKey: ver, versionRaw: ver, channel: 'stable', supportKind: 'standard', artifacts, entrypoints: [{ kind: 'directory', url, requiresLogin: false }], evidence: { sourceUrl: url, fetchedAt: obs.checkedAt, locator: 'sourceforge_files' } })] })
        : makeUnavailableTrack(code, label, 'no MX ISO found'));
    }
    return { slug: 'mx-linux', tracks };
  },
};
