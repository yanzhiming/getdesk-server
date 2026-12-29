/**
 * Snapshot generator: produces immutable v2 snapshot, lightweight search index,
 * and backward-compatible legacy distros.json projection.
 *
 * Applies live 4-level withdrawal blocks (`track`, `release`, `artifact`, `binding`)
 * directly during static export so withdrawn targets never leak into static JSON.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION, archSearchAliases } from '../core/schema.js';

import { fileId, releaseId, locationId, selectVersions, compareRelease } from '../core/identity.js';

function isBlockedIn(blocks, targetType, targetId) {
  return (blocks ?? []).some((b) => !b.liftedAt && b.targetType === targetType && b.targetId === targetId);
}

export function buildSnapshot({ publicationId, generatedAt, registryDistros, mergedState, blocks = [] }) {
  const bySlug = new Map(registryDistros.map((d) => [d.slug, d]));
  const items = [];
  const legacyDistros = [];
  const searchIndex = [];

  for (const [slug, distroState] of Object.entries(mergedState)) {
    const meta = bySlug.get(slug) ?? { slug, name: slug, tags: [], rolling: false };
    const rawTracks = Object.values(distroState.tracks ?? {});

    const filteredTracks = [];
    const allReleases = [];
    const legacyVersions = [];
    const arches = new Set();

    for (const track of rawTracks) {
      if (track.status === 'withdrawn') continue;
      if (isBlockedIn(blocks, 'track', `${slug}/${track.code}`)) continue;

      const filteredReleases = [];
      for (const rel of [...(track.releases ?? [])].sort((a,b)=>compareRelease(slug,b,a))) {
        const relId = releaseId(slug,track.code,rel);
        if (isBlockedIn(blocks, 'release', relId)) continue;

        const filteredArtifacts = [];
        for (const a of rel.artifacts ?? []) {
          const artId = fileId(slug,track.code,rel,a);
          if (isBlockedIn(blocks, 'artifact', artId)) continue;

          const filteredLocations = (a.locations ?? []).map(loc => ({...loc,bindingId:loc.bindingId ?? locationId(artId,loc.url)})).filter(loc => {
            const bindingId = loc.bindingId;
            return !isBlockedIn(blocks, 'binding', bindingId) && !isBlockedIn(blocks, 'binding', loc.url);
          });

          if (!filteredLocations.length) continue;
          filteredArtifacts.push({ ...a, id: artId, locations: filteredLocations });
        }

        const cleanRel = { ...rel, id: relId, artifacts: filteredArtifacts };
        filteredReleases.push(cleanRel);
        allReleases.push({ trackCode: track.code, trackLabel: track.label, ...cleanRel });

        const legacyFiles = filteredArtifacts.map((a) => {
          arches.add(a.arch);
          return {
            id: a.id,
            variant: a.variant,
            arch: a.archRaw || a.arch,
            filename: a.filename,
            medium: a.medium,
            format: a.format,
            sizeBytes: a.sizeBytes,
            mirrors: (a.locations ?? []).map((loc) => ({
              name: loc.mirrorCode || '官方源',
              url: loc.url,
              linkKind: loc.linkKind,
            })),
            torrent: a.auxLinks?.torrentUrl ?? null,
            checksumUrl: a.auxLinks?.checksumUrl ?? null,
            digests: a.digests ?? [],
          };
        });

        legacyVersions.push({
          version: rel.versionRaw,
          lts: rel.supportKind === 'lts',
          edition: track.label || undefined,
          files: legacyFiles,
          entrypoints: rel.entrypoints ?? [],
        });

        searchIndex.push({
          slug,
          name: meta.name,
          track: track.code,
          version: rel.versionKey,
          versionRaw: rel.versionRaw,
          supportKind: rel.supportKind,
          arches: [...new Set(filteredArtifacts.flatMap((a) => archSearchAliases(a.arch)))],
          tags: meta.tags ?? [],
        });
      }

      const {history, ...publicTrack} = track;
      filteredTracks.push({ ...publicTrack, releases: filteredReleases });
    }

    items.push({
      slug,
      name: meta.name,
      homepage: meta.homepage ?? null,
      description: meta.description ?? null,
      releaseModel: meta.releaseModel ?? null,
      rolling: !!meta.rolling,
      tags: meta.tags ?? [],
      logo: meta.logo ?? null,
      ...selectVersions(slug,allReleases,Date.parse(generatedAt)),
      tracks: filteredTracks,
      releases: allReleases,
    });

    legacyDistros.push({
      slug,
      name: meta.name,
      rating: meta.rating ?? null,
      ratingNote: meta.ratingNote ?? null,
      country: meta.country ?? null,
      homepage: meta.homepage ?? null,
      description: meta.description ?? null,
      releaseModel: meta.releaseModel ?? null,
      rolling: !!meta.rolling,
      tags: meta.tags ?? [],
      logo: meta.logo ?? null,
      specs: meta.editorial?.specs ?? null,
      versions: legacyVersions,
      arches: [...arches],
    });
  }

  const payload = {
    schemaVersion: SCHEMA_VERSION,
    publicationId,
    generatedAt,
    distroCount: items.length,
    distros: items,
  };
  const manifestHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');

  return {
    manifest: {
      schemaVersion: SCHEMA_VERSION,
      publicationId,
      generatedAt,
      manifestHash,
      distroCount: items.length,
      searchEntries: searchIndex.length,
    },
    snapshot: payload,
    searchIndex,
    legacyDistros,
  };
}

export function writeSnapshotFiles(bundle, outDir) {
  mkdirSync(join(outDir, 'distros'), { recursive: true });
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(bundle.manifest, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'snapshot.json'), JSON.stringify(bundle.snapshot, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'search-index.json'), JSON.stringify(bundle.searchIndex, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'distros.json'), JSON.stringify(bundle.legacyDistros, null, 2) + '\n', 'utf8');
  for (const d of bundle.snapshot.distros) {
    writeFileSync(join(outDir, 'distros', `${d.slug}.json`), JSON.stringify(d, null, 2) + '\n', 'utf8');
  }
  return bundle.manifest;
}
