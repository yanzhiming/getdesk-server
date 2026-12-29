import { createHash } from 'node:crypto';
import { compareVersions } from './version.js';

const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32);
export const releaseKey = r => JSON.stringify([r.versionKey,r.buildKey || 'none',r.channel || 'stable']);
export const artifactKey = a => JSON.stringify([a.arch,a.device || 'generic',a.medium,a.filename,a.revision ?? 1]);
export const fileId = (slug,code,r,a) => hash([slug,code,releaseKey(r),artifactKey(a)]);
export const locationId = (id,url) => hash([id,url]);
export const releaseId = (slug,code,r) => slug+'/'+code+'@'+r.versionKey+'#'+(r.buildKey || 'none')+
  (r.channel && r.channel !== 'stable' ? '/'+r.channel : '');

const primary = {cachyos:'desktop','mx-linux':'xfce',debian:'installer',garuda:'dr460nized',
  opensuse:'leap','kde-neon':'user','linux-mint':'mainline',ubuntu:'mainline'};
export function compareRelease(slug,a,b) {
  const key = r => {
    const v = r.versionKey;
    if (slug === 'bazzite') return Number(v.match(/\d{8}/)?.[0] ?? 0);
    if (slug === 'vanilla-os') return Number(!/^22\.10/.test(v));
    if (['solus','tuxedo-os','void-linux'].includes(slug)) return Number(v.replace(/\D/g,'').padEnd(12,'0'));
    return 0;
  };
  return key(a)-key(b) || compareVersions(a.versionKey,b.versionKey,{distro:slug}) || ([a.buildKey,b.buildKey].every(k=>k && k!=='none') ? compareVersions(a.buildKey,b.buildKey) : 0);
}
export function selectVersions(slug,releases,now = Date.now()) {
  const eligible = releases.filter(r => r.versionKey !== 'official-portal' && (!primary[slug] || r.trackCode === primary[slug]) &&
    (!r.channel || ['stable','beta_public','rolling'].includes(r.channel)) && (r.artifacts?.length || r.entrypoints?.length));
  eligible.sort((a,b) => compareRelease(slug,b,a));
  const supported = eligible.filter(r => r.supportKind !== 'eol' && (!r.supportedUntil || Date.parse(r.supportedUntil+'T23:59:59Z') >= now));
  const recommended = supported.find(r => r.supportKind === 'lts') ?? supported[0];
  return {latestVersion:eligible[0]?.versionKey ?? null,recommendedVersion:recommended?.versionKey ?? null};
}

const ubuntu = {
  gnome:'mainline','kubuntu-kde-plasma':'kubuntu','xubuntu-xfce':'xubuntu','lubuntu-lxqt':'lubuntu',
  'ubuntu-kylin':'ubuntukylin','ubuntu-budgie-budgie':'ubuntu-budgie','ubuntu-mate-mate':'ubuntu-mate',
  'ubuntu-studio-kde-plasma':'ubuntustudio','ubuntu-cinnamon-cinnamon':'ubuntucinnamon',
  'ubuntu-unity-unity':'ubuntu-unity','edubuntu-gnome':'edubuntu'
};
function legacyTrack(slug,code,f) {
  if (slug === 'ubuntu') return ubuntu[code] ?? code;
  if (slug === 'linux-mint') return code.startsWith('lmde') ? 'lmde' : 'mainline';
  if (slug === 'mx-linux') return f.split('_')[1]?.toLowerCase() ?? 'xfce';
  if (slug === 'cachyos') return f.includes('handheld') ? 'handheld':'desktop';
  if (slug === 'debian') return f.includes('live') ? 'live':'installer';
  if (slug === 'garuda') return f.match(/^garuda-(.+?)-linux-/)?.[1] ?? code;
  if (slug === 'kde-neon') return f.includes('user-big') ? 'bigscreen':f.split('-')[1] ?? code;
  return ({manjaro:'x86',bazzite:'selector',nixos:'stable','void-linux':'live','kali-linux':'stable',
    openkylin:'desktop',deepin:'community',kaihongos:'manual'})[slug] ?? code;
}

export function normalizeLegacy(state) {
  for (const [slug,d] of Object.entries(state)) {
    const tracks = {};
    for (const track of Object.values(d.tracks)) for (const rel of track.releases) {
      for (const a of rel.artifacts.length ? rel.artifacts : [null]) {
        const f = a?.filename ?? '';
        const code = legacyTrack(slug,track.code,f);
        const dst = tracks[code] ??= {...track,code,releases:[]};
        let {versionKey,buildKey} = rel;
        if (slug === 'debian') versionKey = f.match(/\d+\.\d+\.\d+/)?.[0] ?? versionKey;
        if (slug === 'pop-os') buildKey = f.match(/_(\d+)\.iso$/)?.[1] ?? buildKey;
        if (slug === 'nixos') buildKey = 'nixos-'+versionKey;
        if (slug === 'linux-mint') versionKey = versionKey.replace(/^LMDE /,'');
        if (slug === 'bazzite') versionKey = versionKey.match(/\d+\.\d+/)?.[0] ?? versionKey;
        if (slug === 'linuxfx') versionKey = f.match(/\d+\.\d+\.\d+/)?.[0] ?? versionKey;
        if (['cachyos','garuda','void-linux','tuxedo-os','kde-neon'].includes(slug)) {
          versionKey = buildKey = f.match(/\d{8}-\d{4}|\d{12}|\d{8}|\d{6}/)?.[0] ?? versionKey;
        }
        if (['endeavouros','solus'].includes(slug)) versionKey = buildKey;
        const record = {...rel,versionKey,buildKey,artifacts:[],legacy:true};
        let target = dst.releases.find(r => releaseKey(r) === releaseKey(record));
        if (!target) dst.releases.push(target = record);
        if (a) {
          const device = slug==='pop-os' ? f.match(/_(generic|nvidia|intel)_/)?.[1] ?? a.device : a.device;
          const haiku32 = slug==='haiku' && f.includes('x86_gcc2h');
          target.artifacts.push({...a,device,...(haiku32 ? {arch:'x86_gcc2h',archRaw:'x86_gcc2h'} : {}),legacy:true});
        }
      }
    }
    d.tracks = tracks;
  }
  return state;
}
