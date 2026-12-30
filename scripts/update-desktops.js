import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { desktopSources } from '../src/adapters/desktop.js';
import { runFullPipeline } from '../src/pipeline/run.js';

const path = new URL('../data/desktop-releases.json', import.meta.url);
const tmp = new URL('../data/desktop-releases.tmp', import.meta.url);
const previous = existsSync(path) ? JSON.parse(readFileSync(path,'utf8')) : { distros:[] };
const prevState = Object.fromEntries(previous.distros.map(({slug,releases})=>[slug,{
  slug, tracks:{desktop:{code:'desktop',status:'complete',label:releases[0].trackLabel,releases}},
}]));
const input = process.argv.indexOf('--fixtures');
const fixtures = input === -1 ? null : JSON.parse(readFileSync(process.argv[input+1],'utf8'));
const slugs = Object.keys(desktopSources);
const run = await runFullPipeline({slugs,prevState,offlineOnly:!!fixtures,fixtures});
for (const row of run.report.collection) console.log(row.slug,row.status,...row.errors);
if (run.blocked) throw Error(JSON.stringify(run.validation.issues));
const distros = run.bundle.snapshot.distros.map(({slug,releases})=>({slug,releases}));
if (!slugs.every(slug=>distros.some(d=>d.slug===slug && d.releases.some(r=>r.artifacts.length)))) {
  throw Error('Incomplete desktop feed, retaining previous file');
}
for (const {slug,releases} of distros) {
  for (const release of releases) for (const file of release.artifacts) {
    if (!file.digests.length && !(slug==='pikaos' && file.auxLinks.checksumUrl)) throw Error('Missing checksum: '+file.filename);
  }
}
// Avoid commits for observation timestamps alone. Preserve the last good feed on failure.
const comparable = rows => JSON.stringify(rows, (key,value) => ['listedAt','fetchedAt'].includes(key) ? undefined : value);
if (comparable(distros)!==comparable(previous.distros)) {
  writeFileSync(tmp, JSON.stringify({generatedAt:run.generatedAt,distros},null,2)+'\n');
  renameSync(tmp,path);
}
