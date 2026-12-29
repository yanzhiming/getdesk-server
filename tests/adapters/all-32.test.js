/**
 * Offline regression test suite for ALL 32 distributions using real saved official fixtures
 * from tests/fixtures/official-32.json (derived from %TEMP%\getdesk-official-32).
 * Zero external network requests.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADAPTERS } from '../../src/adapters/index.js';
import { HttpClient } from '../../src/core/http.js';
import { validateAdapterResult } from '../../src/core/schema.js';

const fixtures = JSON.parse(readFileSync(new URL('../fixtures/official-32.json', import.meta.url), 'utf8'));

function makeOfflineCtx() {
  return { http: new HttpClient({ fixtures, offlineOnly: true }), options: {} };
}

function getActiveTrack(res) {
  return res.tracks.find((t) => t.status === 'complete' || t.status === 'partial');
}

const CASES = [
  ['cachyos', (rel) => { assert.equal(rel.versionKey, '261123'); assert.equal(rel.artifacts[0].filename, 'cachyos-desktop-linux-261123.iso'); }],
  ['linux-mint', (rel) => { assert.equal(rel.versionKey, '27'); assert.ok(rel.artifacts.some((a) => a.filename === 'linuxmint-27-cinnamon-64bit.iso' && a.digests.length > 0)); }],
  ['mx-linux', (rel) => { assert.equal(rel.versionKey, '25.4'); assert.ok(rel.artifacts.some((a) => a.filename.includes('MX-25.4_Xfce'))); }],
  ['pop-os', (rel) => { assert.equal(rel.versionKey, '26.04'); assert.equal(rel.buildKey, '9'); assert.ok(rel.artifacts[0].sizeBytes > 0 && rel.artifacts[0].digests.length === 1); }],
  ['debian', (rel) => { assert.equal(rel.versionKey, '13.8.0'); assert.equal(rel.artifacts[0].medium, 'netinst_iso'); assert.equal(rel.artifacts[0].arch, 'x86_64'); }],
  ['zorin-os', (rel) => { assert.equal(rel.versionKey, '18.2'); assert.ok(rel.entrypoints.length >= 1); }],
  ['fedora', (rel) => { assert.ok(/^\d+$/.test(rel.versionKey)); assert.ok(!/beta/i.test(rel.versionKey)); assert.ok(rel.artifacts.some((a) => a.digests.length > 0 && a.sizeBytes > 0)); }],
  ['endeavouros', (rel) => { assert.equal(rel.versionKey, '2026-08-15'); assert.ok(rel.artifacts[0].filename.endsWith('.iso')); }],
  ['ubuntu', (rel) => { assert.equal(rel.versionKey, '26.10'); assert.equal(rel.artifacts[0].arch, 'x86_64'); assert.ok(rel.artifacts[0].locations[0].url.includes('ubuntu-26.10-desktop-amd64.iso')); }],
  ['manjaro', (rel) => { assert.ok(rel.artifacts.length > 0); assert.ok(rel.artifacts[0].locations[0].url.startsWith('https://download.manjaro.org/')); }],
  ['bazzite', (rel) => { assert.equal(rel.artifacts.length, 0); assert.equal(rel.entrypoints[0].kind, 'selector'); }],
  ['omarchy', (rel) => { assert.equal(rel.versionKey, '4.6.3'); assert.equal(rel.artifacts.length, 3); }],
  ['opensuse', (rel) => { assert.equal(rel.versionKey, '16.1'); assert.ok(rel.artifacts.some((a) => a.auxLinks.checksumUrl?.endsWith('.sha512'))); }],
  ['nixos', (rel) => { assert.equal(rel.versionKey, '26.11'); assert.deepEqual(rel.artifacts[0].requiredPathSegments, ['nixos-26.11']); }],
  ['tuxedo-os', (rel) => { assert.equal(rel.versionKey, '202612231528'); assert.ok(rel.artifacts[0].auxLinks.checksumUrl?.includes('/checksums/')); }],
  ['void-linux', (rel) => { assert.ok(rel.artifacts.length >= 4); assert.equal(rel.versionKey, '20250202'); }],
  ['elementary-os', (rel) => { assert.equal(rel.versionKey, '8.1'); assert.equal(rel.artifacts.length, 0); assert.equal(rel.entrypoints[0].kind, 'selector'); }],
  ['garuda', (rel) => { assert.equal(rel.versionKey, '261229'); assert.ok(rel.artifacts[0].filename.endsWith('.iso')); }],
  ['kde-neon', (rel) => { assert.equal(rel.versionKey, '20261025-1825'); assert.equal(rel.artifacts[0].filename, 'neon-user-desk-20261025-1825.iso'); assert.equal(rel.artifacts[0].digests.length, 1); }],
  ['kali-linux', (rel) => { assert.equal(rel.versionKey, '2026.4'); assert.ok(rel.artifacts.length >= 4); }],
  ['openkylin', (rel) => { assert.equal(rel.versionKey, '3.0'); assert.ok(rel.artifacts.length >= 1); }],
  ['vanilla-os', (rel) => { assert.equal(rel.artifacts.length, 2); assert.ok(rel.artifacts[0].locations[0].url.includes('github.com')); }],
  ['solus', (rel) => { assert.equal(rel.versionKey, '2026-04-18'); assert.ok(rel.artifacts[0].filename.endsWith('.iso')); }],
  ['linuxfx', (rel) => { assert.equal(rel.versionKey, '11.26.11'); assert.ok(rel.entrypoints.length >= 1); }],
  ['deepin', (rel) => { assert.equal(rel.versionKey, '25.3.0'); assert.equal(rel.artifacts[0].digests[0].algorithm, 'sha256'); }],
  ['gxde-os', (rel) => { assert.equal(rel.versionKey, '25.5'); assert.ok(rel.artifacts[0].filename.includes('GXDE-OS_25.5')); }],
  ['salix', (rel) => { assert.equal(rel.versionKey, '15.0'); assert.equal(rel.artifacts.length, 0); assert.ok(rel.entrypoints.length >= 1); }],
  ['reactos', (rel) => { assert.equal(rel.versionKey, '0.4.16'); assert.equal(rel.artifacts[0].medium, 'archive_zip'); assert.equal(rel.artifacts[0].digests[0].scope, 'download'); }],
  ['haiku', (rel) => { assert.equal(rel.versionKey, 'r1beta6'); assert.equal(rel.channel, 'beta_public'); assert.equal(rel.artifacts.length, 2); assert.ok(rel.artifacts.every((a) => a.digests.length === 1)); }],
  ['ghostbsd', (rel) => { assert.equal(rel.versionKey, '26.3.R15.1p6'); assert.equal(rel.artifacts.length, 2); }],
  ['kaihongos', (rel) => { assert.equal(rel.artifacts.length, 0); assert.equal(rel.entrypoints[0].requiresLogin, true); }],
  ['nomadbsd', (rel) => { assert.ok(rel.artifacts.length >= 4); assert.ok(rel.artifacts.every((a) => a.filename.endsWith('.img.lzma'))); }],
];

test('all 32 adapters have dedicated real-fixture regression coverage', () => {
  assert.equal(CASES.length, 32);
});

for (const [slug, check] of CASES) {
  test(`official-fixture: ${slug}`, async () => {
    const adapter = ADAPTERS[slug];
    assert.ok(adapter, `missing adapter for ${slug}`);
    const res = await adapter.discover(makeOfflineCtx());
    assert.deepEqual(validateAdapterResult(res), []);
    const active = getActiveTrack(res);
    assert.ok(active, `${slug}: expected at least one complete/partial track`);
    assert.ok(active.releases.length >= 1, `${slug}: expected at least one release`);
    check(active.releases[0], active, res);
  });
}

test('Fedora keeps atomic names across releases and separates Spins and Labs', async () => {
  const { tracks } = await ADAPTERS.fedora.discover(makeOfflineCtx());
  const [current, previous] = tracks[0].releases;
  for (const name of ['Sway Atomic', 'Budgie Atomic', 'Silverblue', 'Kinoite', 'COSMIC Atomic', 'Xfce（Spin）', 'Security（Labs）']) {
    assert.ok(current.artifacts.some(a => a.variant.startsWith(name)), name);
  }
  for (const name of ['Sericea', 'Onyx']) {
    assert.ok(previous.artifacts.some(a => a.variant.startsWith(name)), name);
  }
  assert.ok(current.artifacts.every(a => !/Server|Everything|IoT|netinst/.test(a.filename)));
});

test('Debian Live includes lightweight desktops and Junior', async () => {
  const { tracks } = await ADAPTERS.debian.discover(makeOfflineCtx());
  const live = tracks.find(t => t.code === 'live').releases[0];
  for (const name of ['lxde', 'lxqt', 'debian-junior']) {
    assert.ok(live.artifacts.some(a => a.filename.endsWith('-' + name + '.iso')), name);
  }
});

test('official desktop variants remain distinct across architecture and delivery method', async () => {
  const discover = async slug => (await ADAPTERS[slug].discover(makeOfflineCtx())).tracks;
  const [leap, rolling] = await discover('opensuse');
  assert.equal(leap.releases[0].artifacts.length, 15);
  assert.equal(rolling.releases[0].artifacts.length, 20);
  assert.equal(leap.releases[0].artifacts.filter(a => a.variant.startsWith('Immutable')).length, 5);
  const ubuntu = await discover('ubuntu');
  assert.deepEqual(ubuntu[0].releases[0].artifacts.map(a => a.arch).sort(), ['arm64', 'riscv64', 'x86_64', 'x86_64']);
  assert.equal(ubuntu.find(t => t.code === 'xubuntu').releases[0].artifacts.filter(a => a.variant === 'Minimal').length, 2);
  const kali = (await discover('kali-linux'))[0].releases[0];
  assert.equal(kali.entrypoints.filter(e => e.url.endsWith('.iso.torrent')).length, 4);
  assert.ok(kali.artifacts.every(a => a.filename.endsWith('.iso')));
  const images = (await discover('bazzite')).find(t => t.code === 'stable').releases[0].artifacts;
  assert.equal(images.length, 10);
  assert.ok(images.every(a => a.digests.some(d => d.algorithm === 'sha256')));
  assert.equal((await discover('zorin-os'))[0].releases[0].artifacts.length, 3);
  assert.equal((await discover('gxde-os'))[0].releases[0].artifacts.length, 6);
  assert.equal((await discover('deepin'))[0].releases[0].artifacts.length, 4);
  assert.equal((await discover('linuxfx'))[0].releases[0].artifacts.length, 1);
  assert.equal((await discover('linux-mint'))[1].releases[1].artifacts.length, 2);
});
