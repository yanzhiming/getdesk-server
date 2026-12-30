import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { desktopSources } from '../../src/adapters/desktop.js';
import { runFullPipeline } from '../../src/pipeline/run.js';
import { runCollectors } from '../../src/pipeline/collect.js';

const fixtures = JSON.parse(readFileSync(new URL('../fixtures/desktop-releases.json',import.meta.url),'utf8'));
const slugs = Object.keys(desktopSources);
const collect = async (slug,changes) => (await runCollectors({
  fixtures:{...fixtures,...changes},slugs:[slug],
})).results[0].tracks[0];

test('desktop snapshots bind exact filenames, hashes and independent mirror IDs', async () => {
  const result = await runFullPipeline({fixtures,slugs,prevState:{}});
  assert.equal(result.blocked,false);
  assert.deepEqual(result.validation.issues,[]);
  assert.equal(result.rejectedLocations,0);
  assert.equal(result.bundle.snapshot.distros.length,14);
  const ids = new Set();
  for (const distro of result.bundle.snapshot.distros) {
    assert.ok(distro.latestVersion && distro.logo);
    for (const release of distro.releases) for (const file of release.artifacts) {
      assert.ok(file.auxLinks.checksumUrl);
      if (distro.slug !== 'pikaos') assert.equal(file.digests.length,1);
      for (const digest of file.digests) {
        assert.equal(digest.scope,'download');
        assert.equal(digest.digest.length, digest.algorithm==='sha512'?128:64);
      }
      for (const loc of file.locations) {
        assert.equal(loc.matchVerdict,'exact');
        assert.equal(loc.probeStatus,'unknown');
        assert.equal(new URL(loc.url).pathname.split('/').pop(),file.filename);
        assert.ok(!ids.has(loc.bindingId));
        ids.add(loc.bindingId);
      }
    }
  }
  assert.equal(result.report.metrics.artifactCount,24);
  assert.equal(ids.size,29);
});

test('no archive hash is inferred from Raspberry Pi extracted data',async()=>{
  const row=JSON.parse(fixtures[desktopSources['raspberry-pi-os']]).os_list[0];
  const track=await collect('raspberry-pi-os',{[row.url+'.sha256']:'a'.repeat(64)+'  wrong.img.xz'});
  assert.equal(track.status,'unavailable');
});

test('Gentoo uses SHA512 section only, ignoring same-length BLAKE2b',async()=>{
  const [d]=(await collect('gentoo')).releases[0].artifacts[0].digests;
  assert.equal(d.algorithm,'sha512');
  assert.ok(d.digest.startsWith('8265b27e'));
});

test('PikaOS checksum outages leave a link, never a fabricated value',async()=>{
  const file=(await collect('pikaos')).releases[0].artifacts[0];
  assert.deepEqual(file.digests,[]);
  assert.match(file.auxLinks.checksumUrl,/\.sha256$/);
  const track=await collect('pikaos',{[file.auxLinks.checksumUrl]:'a'.repeat(64)+'  '+file.filename});
  assert.equal(track.releases[0].artifacts[0].digests[0].digest,'a'.repeat(64));
});

test('older or malformed upstream responses retain prior releases',async()=>{
  const first = await runFullPipeline({fixtures,slugs,prevState:{}});
  const next = await runFullPipeline({slugs,prevState:first.mergedState,fixtures:{...fixtures,
    [desktopSources.antix]:'<html>maintenance</html>',
    [desktopSources.aurora]:JSON.stringify({tag_name:'stable-20250101'}),
  }});
  assert.equal(next.blocked,false);
  for (const key of ['antix','aurora']) assert.deepEqual(next.mergedState[key],first.mergedState[key]);
});

test('out-of-sync secondary mirrors cannot replace or outrank official images',async()=>{
  const url = Object.keys(fixtures).find(url=>url.includes('tuna.tsinghua.edu.cn/gentoo/'));
  const track = await collect('gentoo',{[url]:fixtures[url].replace(/8265b27e/,'00000000')});
  const [file] = track.releases[0].artifacts;
  assert.equal(file.locations.length,1);
  assert.equal(file.locations[0].mirrorCode,'official');
});
