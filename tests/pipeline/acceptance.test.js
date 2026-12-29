import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runFullPipeline} from '../../src/pipeline/run.js';
import {runCollectors} from '../../src/pipeline/collect.js';
import {validatePublication} from '../../src/pipeline/validate.js';
import {HttpClient} from '../../src/core/http.js';
import {RateLimiter} from '../../src/core/rate-limiter.js';
import {fileId} from '../../src/core/identity.js';
import {matchMirrorCandidate} from '../../src/core/matcher.js';

const fixtures = JSON.parse(readFileSync(new URL('../fixtures/official-32.json',import.meta.url),'utf8'));
const run = (options={}) => runFullPipeline({fixtures,offlineOnly:true,...options});
const files = d => d.releases.flatMap(r=>r.artifacts);
const all = r => r.bundle.snapshot.distros.flatMap(files);

test('failed collection cannot publish, with or without historical data', async () => {
  for (const prevState of [{},null]) {
    const result = await run({fixtures:{},prevState});
    assert.ok(result.blocked);
    assert.equal(result.simulatedPublication,null);
    assert.ok(result.validation.issues.some(i=>i.code==='NO_COLLECTION'));
  }
});

test('final gate rejects duplicate IDs, missing locations, digest changes and file loss', () => {
  const a = {id:'x',locations:[],digests:['a','b'].map(digest=>({algorithm:'sha256',scope:'download',digest}))};
  const record = {releases:[{artifacts:[a,a]}]};
  const gate = {issues:[]};
  validatePublication(gate,{snapshot:{distros:[record]},baseline:{d:{tracks:{t:record}}},collected:[record]});
  for (const code of ['DUPLICATE_FILE_ID','MERGED_DIGEST_CONFLICT','FILE_COUNT_DROP','NO_LOCATION']) {
    assert.ok(gate.issues.some(i=>i.code===code),code);
  }
});

test('empty baseline, migration and subsequent run produce consistent file identities',async()=>{
  const fresh = await run({prevState:{}});
  const migrated = await run();
  const repeated = await run({prevState:migrated.mergedState});
  for (const r of [fresh,migrated,repeated]) {
    assert.equal(r.blocked,false);
    assert.equal(r.rejectedLocations,0);
    assert.equal(r.validation.quarantinedTracks.length,0);
    assert.equal(r.repo.artifacts.size,all(r).length);
    assert.ok(all(r).every(a=>a.locations.length));
    const kylin = files(r.repo.getDistro('openkylin')).filter(f=>f.filename.includes('loong64'));
    assert.ok(kylin.length && kylin.every(a=>a.arch==='loongarch64'));
    assert.ok(files(r.repo.getDistro('haiku')).filter(f=>f.filename.includes('gcc2h')).every(a=>a.arch==='x86_gcc2h'));
    const mint = r.repo.listDistros().find(d=>d.slug==='linux-mint');
    assert.equal(mint.latestVersion,'27');
    assert.equal(r.repo.getDistro('ubuntu').latestVersion,'26.10');
  }
  assert.equal(migrated.repo.getDistro('ubuntu').recommendedVersion,'26.04.1');
  assert.deepEqual(all(migrated).map(a=>a.id),all(repeated).map(a=>a.id));
  assert.equal(repeated.report.metrics.catalogAdded,0);
  const id = (buildKey,device) => fileId('d','t',{buildKey,versionKey:'1'},{device,filename:'same.iso'});
  assert.notEqual(id('1','a'),id('2','a'));
  assert.notEqual(id('1','a'),id('1','b'));
});

test('current aliases and SourceForge preserve all candidate files without broad exceptions', async()=>{
  const result = await run({prevState:{},catalogPath:null});
  for (const [slug,count] of [['mx-linux',2],['debian',23],['void-linux',14]]) {
    const a = files(result.repo.getDistro(slug));
    assert.equal(a.length,count);
    assert.ok(a.every(f=>f.locations.every(l=>new URL(l.url).protocol==='https:')));
    if (slug==='mx-linux') assert.ok(a.every(f=>f.locations[0].url.startsWith('https://sourceforge.net/projects/mx-linux/')));
    if (slug==='void-linux') assert.ok(a.filter(f=>f.filename.includes('asahi')).every(f=>f.arch==='arm64'));
    if (slug==='debian') assert.equal(matchMirrorCandidate(a[0],{versionKey:'13.7.0'},a[0].locations[0],
      {requiredPathSegments:['13.7.0']}).matched,false);
  }
});

test('withdrawn ISO is removed from nested tracks, release projection, resolver and static outputs', async()=>{
  const {repo} = await run();
  const a = files(repo.getDistro('linux-mint')).find(a=>a.filename.includes('27-cinnamon'));
  const block = {targetType:'artifact',targetId:a.id,reason:'withdrawn'};
  repo.addBlock(block);
  assert.equal(repo.resolveArtifact(a.id).status,410);
  assert.deepEqual(repo.getArtifactMirrors(a.id),[]);
  assert.ok(!JSON.stringify(repo.getDistro('linux-mint')).includes(a.filename));
  assert.ok(!JSON.stringify((await run({blocks:[block]})).bundle).includes(a.filename));
});

test('Ubuntu waits with virtual clock, saves daily deferral and resumes without refetching index',async()=>{
  const dir = mkdtempSync(join(tmpdir(),'getdesk-queue-'));
  const stateFile = join(dir,'ledger.json');
  let time = Date.UTC(2026,0,1,12);
  const now = ()=>time;
  const calls = [];
  const collect = async limit=>{
    const rateLimiter = new RateLimiter({now,stateFile,dailyLimit:limit,sleepFn:async ms=>{time+=ms;}});
    const http = new HttpClient({now,rateLimiter,cacheDir:dir,fetchImpl:async url=>{
      calls.push([time,url]);
      return new Response(url.endsWith('26.10/') ? '<a href="ubuntu-26.10-desktop-amd64.iso">image</a>' : '<a href="26.10/">dir</a>');
    }});
    const r=await runCollectors({now,http,slugs:['ubuntu'],options:{ubuntuFlavors:[]}});
    return r.results[0].tracks[0];
  };
  try {
    assert.equal((await collect(1)).status,'deferred');
    assert.ok(existsSync(stateFile));
    assert.equal((await collect(1)).status,'deferred');
    assert.equal(calls.length,1);
    time+=86400000;
    assert.equal((await collect(1)).status,'complete');
    assert.equal(calls.length,3);
    assert.equal(calls[2][1], 'https://cdimage.ubuntu.com/releases/26.10/release/');
    assert.ok(calls[1][1].endsWith('26.10/'));
    time+=86400000;
    assert.equal((await collect(10)).status,'complete');
    assert.equal(calls[4][0]-calls[3][0],60000);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});

test('catalog enriches only the matching NixOS channel and never grants probe success', async()=>{
  const {enrichCatalog} = await import('../../src/pipeline/catalog.js');
  const filename = 'latest-nixos-graphical-x86_64-linux.iso';
  const a = {filename,arch:'x86_64',locations:[],requiredPathSegments:['nixos-26.11']};
  const state = {nixos:{tracks:{stable:{code:'stable',releases:[{versionKey:'26.11',artifacts:[a]}]}}}};
  const links = ['nixos-26.05','nixos-26.11'].map(dir=>({dir,mirrorId:'nju',region:'cn',
    url:'https://mirrors.nju.edu.cn/nixos-images/'+dir+'/'+filename}));
  const catalog = {distros:{nixos:{files:{[filename]:{links}}}}};
  const hosts = [{enabled:true,code:'nju',host:'mirrors.nju.edu.cn',region:'cn'}];
  assert.equal(enrichCatalog(state,catalog,hosts).catalogAdded,1);
  assert.equal(a.locations[0].url,links[1].url);
  assert.equal(a.locations[0].probeStatus,'unknown');
  assert.equal(enrichCatalog(state,catalog,hosts).catalogAdded,0);
});
