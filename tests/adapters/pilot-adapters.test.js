import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTER_LIST, ADAPTERS } from '../../src/adapters/index.js';
import { validateAdapterResult } from '../../src/core/schema.js';
import { HttpClient } from '../../src/core/http.js';

test('adapter registry contains all 46 distributions', () => {
  assert.equal(ADAPTER_LIST.length, 46);
  const slugs = new Set(ADAPTER_LIST.map((a) => a.slug));
  assert.equal(slugs.size, 46);
});

test('pilot: Ubuntu excludes beta ISOs and isolates flavor failure', async () => {
  const sha = 'a'.repeat(64);
  const http = new HttpClient({
    offlineOnly: true,
    fixtures: {
      'https://releases.ubuntu.com/': '<a href="26.10/">26.10/</a><a href="26.04.1/">26.04.1/</a><a href="26.04/">26.04/</a>',
      'https://releases.ubuntu.com/26.10/': '<a href="ubuntu-26.10-beta-desktop-amd64.iso">beta</a>',
      'https://releases.ubuntu.com/26.04.1/': '<a href="ubuntu-26.04.1-desktop-amd64.iso">iso</a><a href="SHA256SUMS">SHA256SUMS</a><a href="SHA256SUMS.gpg">gpg</a>',
      'https://releases.ubuntu.com/26.04.1/SHA256SUMS': `${sha} *ubuntu-26.04.1-desktop-amd64.iso\n`,
      // Kubuntu intentionally missing -> should report unavailable without breaking mainline
    },
  });

  const res = await ADAPTERS.ubuntu.discover({
    http,
    options: { ubuntuFlavors: [['kubuntu', 'Kubuntu（KDE Plasma）']] },
  });
  assert.deepEqual(validateAdapterResult(res), []);
  const mainline = res.tracks.find((t) => t.code === 'mainline');
  const kubuntu = res.tracks.find((t) => t.code === 'kubuntu');
  assert.equal(mainline.status, 'complete');
  assert.equal(mainline.releases.length, 1);
  assert.equal(mainline.releases[0].versionKey, '26.04.1');
  assert.equal(mainline.releases[0].supportKind, 'lts');
  assert.equal(mainline.releases[0].artifacts[0].digests[0].digest, sha);
  assert.equal(kubuntu.status, 'unavailable');
});

test('pilot: Fedora filters out Beta/test entries and keeps stable compose ISO with sha256 & size', async () => {
  const sha = 'd'.repeat(64);
  const http = new HttpClient({
    offlineOnly: true,
    fixtures: {
      'https://fedoraproject.org/releases.json': {
        contentType: 'application/json',
        body: JSON.stringify([
          { version: '45 Beta', variant: 'Workstation', arch: 'x86_64', link: 'https://download.fedoraproject.org/Fedora-Workstation-Live-45_Beta-1.1.x86_64.iso' },
          { version: '45', variant: 'Workstation', arch: 'x86_64', link: 'https://download.fedoraproject.org/pub/fedora/linux/releases/45/Workstation/x86_64/iso/Fedora-Workstation-Live-45-1.4.x86_64.iso', size: 2925092864, sha256: sha },
          { version: '45', variant: 'Server', arch: 'x86_64', link: 'https://download.fedoraproject.org/Fedora-Server-dvd-x86_64-45-1.4.iso' },
        ]),
      },
    },
  });

  const res = await ADAPTERS.fedora.discover({ http });
  assert.deepEqual(validateAdapterResult(res), []);
  const rel = res.tracks[0].releases[0];
  assert.equal(rel.versionKey, '45');
  assert.equal(rel.buildKey, '45-1.4');
  assert.equal(rel.artifacts.length, 1);
  assert.equal(rel.artifacts[0].sizeBytes, 2925092864);
  assert.equal(rel.artifacts[0].digests[0].digest, sha);
});

test('pilot: Linux Mint supports single-integer version 27 and keeps LMDE isolated', async () => {
  const http = new HttpClient({
    offlineOnly: true,
    fixtures: {
      'https://mirrors.edge.kernel.org/linuxmint/stable/': '<a href="27/">27/</a><a href="22.3/">22.3/</a>',
      'https://mirrors.edge.kernel.org/linuxmint/stable/27/': '<a href="linuxmint-27-cinnamon-64bit.iso">iso</a><a href="sha256sum.txt">sum</a>',
      'https://mirrors.edge.kernel.org/linuxmint/stable/27/sha256sum.txt': `${'e'.repeat(64)} *linuxmint-27-cinnamon-64bit.iso\n`,
      // LMDE missing -> isolated
    },
  });

  const res = await ADAPTERS['linux-mint'].discover({ http });
  assert.deepEqual(validateAdapterResult(res), []);
  const main = res.tracks.find((t) => t.code === 'mainline');
  const lmde = res.tracks.find((t) => t.code === 'lmde');
  assert.equal(main.status, 'partial');
  assert.equal(main.releases[0].versionKey, '27');
  assert.equal(lmde.status, 'unavailable');
});

test('pilot: NixOS requires explicit channel path segment and does not invent previous channel', async () => {
  const http = new HttpClient({
    offlineOnly: true,
    fixtures: {
      'https://nixos.org/download/': '<a href="https://channels.nixos.org/nixos-26.11/latest-nixos-graphical-x86_64-linux.iso">dl</a>',
    },
  });

  const res = await ADAPTERS.nixos.discover({ http });
  assert.deepEqual(validateAdapterResult(res), []);
  assert.equal(res.tracks[0].releases.length, 1);
  assert.equal(res.tracks[0].releases[0].versionKey, '26.11');
  assert.deepEqual(res.tracks[0].releases[0].artifacts[0].requiredPathSegments, ['nixos-26.11']);
});

test('pilot: Bazzite exposes selector entrypoint and zero fabricated artifacts', async () => {
  const http = new HttpClient({
    offlineOnly: true,
    fixtures: {
      'https://api.github.com/repos/ublue-os/bazzite/releases/latest': {
        contentType: 'application/json',
        body: JSON.stringify({ tag_name: '45.20261228', published_at: '2026-12-28T00:00:00Z', html_url: 'https://github.com/ublue-os/bazzite/releases/tag/45.20261228' }),
      },
    },
  });

  const res = await ADAPTERS.bazzite.discover({ http });
  assert.deepEqual(validateAdapterResult(res), []);
  assert.equal(res.tracks[0].releases[0].artifacts.length, 0);
  assert.equal(res.tracks[0].releases[0].entrypoints[0].kind, 'selector');
});

test('special adapters: Haiku preserves beta_public, ReactOS uses archive_zip, KaihongOS is manual login', async () => {
  const http = new HttpClient({
    offlineOnly: true,
    fixtures: {
      'https://www.haiku-os.org/get-haiku/': `<a href="https://example.org/r1beta6/haiku-r1beta6-x86_64-anyboot.iso">dl</a><pre>${'f'.repeat(64)}  haiku-r1beta6-x86_64-anyboot.iso</pre>`,
      'https://api.github.com/repos/reactos/reactos/releases/latest': {
        contentType: 'application/json',
        body: JSON.stringify({
          tag_name: '0.4.16-release',
          assets: [{ name: 'ReactOS-0.4.16-i386.zip', size: 123456, digest: `sha256:${'1'.repeat(64)}`, browser_download_url: 'https://github.com/reactos/reactos/releases/download/0.4.16-release/ReactOS-0.4.16-i386.zip' }],
        }),
      },
    },
  });

  const haiku = await ADAPTERS.haiku.discover({ http });
  assert.deepEqual(validateAdapterResult(haiku), []);
  assert.equal(haiku.tracks[0].releases[0].channel, 'beta_public');

  const reactos = await ADAPTERS.reactos.discover({ http });
  assert.deepEqual(validateAdapterResult(reactos), []);
  assert.equal(reactos.tracks[0].releases[0].artifacts[0].medium, 'archive_zip');

  const kaihong = await ADAPTERS.kaihongos.discover({ http });
  assert.deepEqual(validateAdapterResult(kaihong), []);
  assert.equal(kaihong.tracks[0].releases[0].artifacts.length, 0);
  assert.equal(kaihong.tracks[0].releases[0].entrypoints[0].requiresLogin, true);
});
