import { findDigestsForFile } from '../core/checksum.js';
import { makeArtifact, makeRelease, makeTrackResult, makeUnavailableTrack } from './_helpers.js';

const sf = 'https://sourceforge.net/projects/';
const pi = 'https://downloads.raspberrypi.com/';
const gentoo = 'https://distfiles.gentoo.org/releases/amd64/autobuilds/current-livegui-amd64/';
const porteus = 'https://mirrors.dotsrc.org/porteus/x86_64/current/';
const lite = 'https://repo.linuxliteos.com/linuxlite/isos/';
const pika = 'https://iso.pika-os.com/';
const ublue = 'https://api.github.com/repos/ublue-os/';

export const desktopSources = {
  'linux-lite': lite,
  antix: 'https://antixlinux.com/download/',
  q4os: sf + 'q4os/files/stable/',
  bluefin: ublue + 'bluefin/releases/latest',
  'raspberry-pi-os': pi + 'os_list_imagingutility_v4.json',
  gentoo,
  'puppy-linux': sf + 'pb-gh-releases/files/TrixiePup64Wayland_release/',
  'bodhi-linux': 'https://www.bodhilinux.com/download/',
  'peppermint-os': sf + 'peppermintos/files/isos/XFCE/',
  nobara: 'https://nobaraproject.org/download.html',
  pikaos: 'https://git.pika-os.com/api/v1/repos/website/site/contents/src/lib/content/isos.ts',
  aurora: ublue + 'aurora/releases/latest',
  fydeos: 'https://fydeos.com/download/pc/intel-iris/',
  porteus: porteus + 'sha256sums.txt',
};

const newest = items => items.sort((a,b) => b.localeCompare(a, 'en', { numeric: true }))[0];
const sfFile = path => 'https://downloads.sourceforge.net/project/' + path;
const sha = (digest, sourceUrl) => {
  if (!/^[a-f0-9]{64}$/i.test(digest)) throw Error('Invalid SHA256');
  return [{ algorithm:'sha256', digest, scope:'download', signatureStatus:'unknown', sourceUrl }];
};

async function collect(slug, ctx, homepage) {
  const source = desktopSources[slug];
  async function read(url) {
    const host = new URL(url).hostname;
    const obs = await ctx.http.getText(url, {
      allowedHosts: host === 'downloads.sourceforge.net' ? [host,'dl.sourceforge.net'] : [host],
    });
    if (!obs.ok) throw Error(obs.error || host + ' HTTP ' + obs.status);
    return obs.text;
  }
  const text = await read(source);
  const releases = new Map();
  const fetchedAt = new Date(ctx.now ?? Date.now()).toISOString();
  function add(versionKey, variant, url, digests, options = {}) {
    const { arch = 'x86_64', sizeBytes, checksumUrl, mirrors = [], device, buildKey = 'none' } = options;
    const filename = new URL(url).pathname.split('/').pop();
    if (!filename || !versionKey || (!digests.length && !checksumUrl)) throw Error('Incomplete image metadata');
    const key = versionKey + '/' + buildKey;
    if (!releases.has(key)) releases.set(key, makeRelease({
      versionKey, buildKey, entrypoints:[{kind:'release_page',url:homepage}],
      evidence:{sourceUrl:source, fetchedAt, locator:'official_release'},
    }));
    const compressed = !filename.endsWith('.iso');
    releases.get(key).artifacts.push(makeArtifact({
      variant, archRaw:arch, filename, device, sizeBytes, digests,
      medium: compressed ? 'compressed_img' : 'desktop_iso',
      auxLinks:{checksumUrl:checksumUrl ?? digests[0]?.sourceUrl},
      locations:[url,...mirrors].map((link,i)=>({
        url:link, mirrorCode:i ? new URL(link).hostname : 'official',
        linkKind:compressed ? 'compressed_archive' : 'direct_file',
        listedAt:fetchedAt, probeStatus:'unknown',
      })),
    }));
  }
  async function manifest(url, file) {
    const body = await read(url);
    // Gentoo lists BLAKE2b and SHA512 with identical digest lengths.
    const hashes = url.endsWith('.DIGESTS')
      ? [...body.matchAll(/^# SHA512 HASH\r?\n([^\r\n]+)/gm)].map(m=>m[1]).join('\n')
      : body;
    const rows = findDigestsForFile(hashes,file,{sourceUrl:url})
      .filter(d => (d.algorithm === 'sha256' && d.digest.length === 64) || (d.algorithm === 'sha512' && d.digest.length === 128));
    if (!rows.length) throw Error('Missing checksum for ' + file);
    return rows;
  }
  async function matchedMirror(url, file, expected, suffix = '.sha256') {
    const mirror = await manifest(url+suffix,file).catch(()=>[]);
    return mirror.length && mirror.every(m=>expected.some(d=>d.algorithm===m.algorithm && d.digest===m.digest)) ? [url] : [];
  }
  switch (slug) {
    case 'linux-lite': {
      const v = newest([...text.matchAll(/href="(\d+\.\d+)\/"/g)].map(m=>m[1]));
      if (!v) break;
      const file = 'linux-lite-' + v + '-64bit.iso';
      const url = lite + v + '/' + file;
      const hashes = await manifest(url+'.sha256',file);
      const listing = await read(sf+'linux-lite/files/'+v+'/').catch(()=>'');
      const row = JSON.parse(listing.match(/net\.sf\.files\s*=\s*(\{[^\n]*\});/)?.[1] ?? '{}')[file];
      const mirrors = row?.sha256 === hashes[0].digest ? [sfFile('linux-lite/'+v+'/'+file)] : [];
      add(v,'Xfce',url,hashes,{mirrors});
      break;
    }
    case 'antix': {
      const matches = [...text.matchAll(/\b([a-f0-9]{64})\s+(antiX-([\d.]+)_(x64|386)-full\.iso)\b/gi)];
      const latest = newest(matches.map(m=>m[3]));
      for (const [,hash,file,v,arch] of matches) {
        const path = 'antix-linux/files/Final/antiX-'+v+'/'+file;
        if (v !== latest || !text.includes(sf + path + '/download')) continue;
        const hashes = sha(hash,source);
        const mirrors = await matchedMirror('https://mirrors.dotsrc.org/mx-isos/ANTIX/Final/antiX-'+v+'/'+file,file,hashes);
        add(v,'Full · IceWM',sfFile(path.replace('/files/','/')),hashes,{arch:arch==='386'?'i386':'x86_64',mirrors});
      }
      break;
    }
    case 'q4os':
    case 'puppy-linux':
    case 'peppermint-os': {
      // Parse the public SourceForge file table as JSON. Never execute page scripts.
      const files = JSON.parse(text.match(/net\.sf\.files\s*=\s*(\{[^\n]*\});/)?.[1] ?? '{}');
      const pattern = slug === 'q4os' ? /^q4os-(\d+\.\d+)-x64(-tde)?\.r(\d+)\.iso$/
        : slug === 'puppy-linux' ? /^TrixiePup64-Wayland-(\d+(?:-\d+)?)\.iso$/ : /^peppermint_debian-amd64\.iso$/;
      const names = Object.keys(files).filter(f=>pattern.test(f));
      const dir = source.slice(sf.length).replace('/files/','/');
      const latest = newest(names.map(f=>f.match(pattern)[1] ?? 'current'));
      for (const file of names) {
        const m = file.match(pattern);
        const row = files[file];
        if ((m[1] ?? 'current') !== latest || row.download_url !== source + file + '/download' || row.staged || !row.downloadable) continue;
        const variant = slug==='q4os' ? (m[2]?'Trinity':'KDE Plasma') : slug==='puppy-linux' ? 'TrixiePup64 Wayland' : 'Debian Xfce';
        const listing = text.split('<tr title="'+file+'"')[1]?.split('</tr>')[0];
        const date = listing?.match(/<abbr title="(\d{4}-\d{2}-\d{2})/)?.[1];
        add(m[3] ? m[1]+'.r'+m[3] : (m[1] ?? date),variant,sfFile(dir+file),sha(row.sha256,source),{buildKey:m[3] ?? row.sha256.slice(0,16)});
      }
      break;
    }
    case 'bluefin':
    case 'aurora': {
      const release = JSON.parse(text);
      if (release.draft || release.prerelease || !/^stable-\d{8}(?:\.\d+)?$/.test(release.tag_name)) break;
      const file = slug + '-stable-x86_64.iso';
      const url = (slug==='bluefin'?'https://projectbluefin.dev/':'https://dl.getaurora.dev/') + file;
      const hashes = await manifest(url+'-CHECKSUM',file);
      add(release.tag_name,slug==='bluefin'?'GNOME':'KDE Plasma',url,hashes,{buildKey:hashes[0].digest.slice(0,16)});
      break;
    }
    case 'raspberry-pi-os': {
      for (const row of JSON.parse(text).os_list) {
        const m = row.url?.match(/^https:\/\/downloads\.raspberrypi\.com\/raspios_(arm64|armhf)\/images\/raspios_\1-(\d{4}-\d\d-\d\d)\/(\2-raspios-[a-z]+-\1\.img\.xz)$/);
        if (!m || row.release_date !== m[2]) continue;
        const hashes = await manifest(row.url+'.sha256',m[3]);
        const mirrors = await matchedMirror(row.url.replace(pi,'https://mirrors.tuna.tsinghua.edu.cn/raspberry-pi-os-images/'),m[3],hashes);
        add(m[2],'Raspberry Pi Desktop',row.url,hashes,{arch:m[1],device:'raspberry-pi',sizeBytes:row.image_download_size,mirrors});
      }
      break;
    }
    case 'gentoo': {
      const file = newest([...text.matchAll(/href="(livegui-amd64-\d{8}T\d{6}Z\.iso)"/g)].map(m=>m[1]));
      if (!file) break;
      const hashes = await manifest(gentoo+file+'.DIGESTS',file);
      const mirror = gentoo.replace('distfiles.gentoo.org/','mirrors.tuna.tsinghua.edu.cn/gentoo/')+file;
      add(file.slice(14,-4),'LiveGUI KDE',gentoo+file,hashes,{mirrors:await matchedMirror(mirror,file,hashes,'.DIGESTS')});
      break;
    }
    case 'bodhi-linux': {
      const v = newest([...text.matchAll(/\/files\/(\d+\.\d+\.\d+)\/bodhi-\1-64\.iso\/download/g)].map(m=>m[1]));
      if (!v) break;
      const file = 'bodhi-'+v+'-64.iso';
      const url = sfFile('bodhilinux/'+v+'/'+file);
      add(v,'Moksha Standard',url,await manifest(url+'.sha256',file));
      break;
    }
    case 'nobara': {
      const m = text.match(/data-iso="(Nobara-(\d+)-Desktop-(\d{4}-\d\d-\d\d)\.iso)"\s+data-sha="([a-f0-9]{64})"/i);
      if (m) add(m[2]+'-'+m[3],'Desktop','https://nobara-images.nobaraproject.org/'+m[1],sha(m[4],source));
      break;
    }
    case 'pikaos': {
      const data = Buffer.from(JSON.parse(text).content,'base64').toString();
      const m = data.match(/key:\s*'full',\s*name:\s*'(PikaOS-Nest-Full-([\d.]+)-amd64-v3-[\d.]+-\d+)',\s*bytes:\s*(\d+),\s*date:\s*'(\d{4}-\d\d-\d\d)'/);
      if (!m || !data.includes(pika)) break;
      const url = pika+m[1];
      const checksumUrl = url+'.sha256';
      // Some CDN regions deny automated requests. Keep the official checksum link.
      const hashes = await manifest(checksumUrl,m[1]+'.iso').catch(()=>[]);
      add(m[2]+'-'+m[4],'Nest Full · x86-64-v3',url+'.iso?v='+m[3],hashes,{sizeBytes:Number(m[3]),checksumUrl,buildKey:m[1]});
      break;
    }
    case 'fydeos': {
      const m = text.match(/href="(https:\/\/download\.fydeos\.io\/v([\d.]+)\/(FydeOS_for_PC_iris_v\2-com\.bin\.zip))"/);
      const hash = m && text.split('data-release-field="file-name">'+m[3]+'</span>')[1]?.slice(0,800).match(/\b[a-f0-9]{64}\b/i);
      if (hash) add(m[2],'Modern Intel · Iris',m[1],sha(hash[0],source),{device:'intel-iris'});
      break;
    }
    case 'porteus': {
      for (const [,hash,file,variant,v] of text.matchAll(/^([a-f0-9]{64})\s+(Porteus-([A-Z0-9]+)-v([\d.]+)-x86_64\.iso)\s*$/gmi)) {
        add(v,variant,porteus+file,sha(hash,source));
      }
      break;
    }
  }
  if (!releases.size) throw Error('No stable desktop release matched ' + source);
  return [...releases.values()];
}

export function desktopAdapter({slug,name,homepage,rolling}) {
  const code = 'desktop';
  const label = name;
  return {
    slug,name,sourceIds:[slug+'-desktop'],tracks:[{code,label,model:rolling?'rolling':'fixed'}],
    async discover(ctx) {
      try {
        const releases = await collect(slug,ctx,homepage);
        return {slug,tracks:[makeTrackResult({code,label,status:'complete',releases})]};
      } catch (err) {
        return {slug,tracks:[makeUnavailableTrack(code,label,err.message)]};
      }
    },
  };
}
