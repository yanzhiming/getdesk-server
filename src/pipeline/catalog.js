import { matchMirrorCandidate } from '../core/matcher.js';

const ids = {'linux-mint':'linuxmint','mx-linux':'mxlinux','kali-linux':'kali'};
const sources = new Set(['ubuntu','linux-mint','mx-linux','kali-linux','debian','fedora','nixos','void-linux',
  'cachyos','opensuse','haiku','deepin','endeavouros']);

// A directory hit is evidence of listing only. It cannot confer probe success.
export function enrichCatalog(state,catalog,mirrors) {
  const hosts = new Map(mirrors.filter(m=>m.enabled && m.region==='cn').map(m=>[m.code,m.host]));
  const matches = new Set(), added = new Set();
  const rejected = [];
  for (const [slug,d] of Object.entries(state)) {
    for (const track of Object.values(d.tracks)) {
      const id = slug === 'opensuse' ? 'opensuse-'+track.code : ids[slug] ?? slug;
      const files = sources.has(slug) && catalog?.distros?.[id]?.files;
      for (const r of track.releases) for (const a of r.artifacts) {
        const byUrl = new Map();
        for (const l of a.locations ?? []) {
          const result = matchMirrorCandidate(a,r,l,{requiredPathSegments:a.requiredPathSegments});
          if (result.matched) byUrl.set(l.url,l);
          else rejected.push({slug,file:a.filename,reason:result.reasons});
        }
        const entry = files?.[a.filename];
        for (const l of entry?.links ?? []) {
          if (l.region !== 'cn' || !URL.canParse(l.url)) continue;
          const url = new URL(l.url);
          if (url.host !== hosts.get(l.mirrorId) || url.protocol !== 'https:' || url.username || url.password) continue;
          const parts = url.pathname.split('/');
          const expected = slug === 'nixos' ? 'nixos-'+r.versionKey : r.versionKey;
          if (slug === 'nixos' && (l.dir !== expected || !parts.includes(expected))) continue;
          if (slug !== 'nixos' && !parts.includes(expected) && !a.filename.includes(expected)) continue;
          if (!matchMirrorCandidate(a,r,{...l,arch:entry.arch},{requiredPathSegments:a.requiredPathSegments}).matched) continue;
          matches.add(l.url);
          if (!byUrl.has(l.url)) {
            added.add(l.url);
            byUrl.set(l.url,{url:l.url,mirrorCode:l.mirrorId,linkKind:'direct_file',source:'catalog',
              listedAt:catalog.generatedAt,probeStatus:'unknown',dir:l.dir});
          }
        }
        a.locations = [...byUrl.values()];
        if (!a.locations.length && slug==='opensuse' && track.code==='tumbleweed') {
          r.entrypoints = [{kind:'release_page',url:'https://get.opensuse.org/tumbleweed/',requiresLogin:false}];
        }
      }
    }
  }
  return {catalogMatches:matches.size,catalogAdded:added.size,rejected};
}
