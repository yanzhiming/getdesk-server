/**
 * Full offline end-to-end collection pipeline runner:
 * Collect -> Parse -> Identity Match -> Mirror Merge -> Quality Validate
 * -> Incremental Update -> Snapshot Generate -> Simulated Publish (MemoryRepository)
 *
 * Also handles `npm run update` compatibility cleanly without accidentally
 * launching uncontrolled live mirror scans.
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RateLimiter } from '../core/rate-limiter.js';
import { HttpClient } from '../core/http.js';
import { matchMirrorCandidate } from '../core/matcher.js';
import { runCollectors } from './collect.js';
import { mergeDistroResults } from './merge.js';
import { enrichCatalog } from './catalog.js';
import { validateBatch, validatePublication } from './validate.js';
import { buildSnapshot, writeSnapshotFiles } from './snapshot.js';
import { buildQualityReport, formatQualityReportMarkdown } from './report.js';
import { MemoryRepository } from '../db/repository.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../..');

export async function runFullPipeline({
  slugs = null,
  fixtures = null,
  offlineOnly = true,
  prevState = null,
  blocks = [],
  outDir = null,
  rateLimitStateFile = offlineOnly ? null : join(ROOT,'.collector/ledger.json'),
  catalogPath = join(ROOT,'../Sync-Mirror-ISO/catalog.json'),
  minIntervalMs = 60_000,
  dailyLimit = 10,
  now = () => Date.now(),
  publicationId = null,
} = {}) {
  const generatedAt = new Date(now()).toISOString();
  const pubId = publicationId ?? `pub-${generatedAt.replace(/[:.]/g, '-')}`;

  const registryDistros = JSON.parse(readFileSync(join(ROOT, 'src/registry/distros.json'), 'utf8'));
  const mirrorsConfig = JSON.parse(readFileSync(join(ROOT, 'src/registry/mirrors.json'), 'utf8'));

  const baselineState = prevState ?? (() => {
    const p = join(ROOT, 'data/v2-baseline.json');
    if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8')).state ?? {};
    return {};
  })();

  const rateLimiter = new RateLimiter({
    stateFile: rateLimitStateFile,
    minIntervalMs,
    dailyLimit,
    operatorAliases: mirrorsConfig.operatorAliases ?? {},
    now,
  });

  const http = new HttpClient({
    rateLimiter,
    fixtures,
    cacheDir:rateLimitStateFile ? join(dirname(rateLimitStateFile),"cache") : null,
    offlineOnly,
    now,
  });

  // 1. Collect & Parse
  const { results, observations, rateLimiterState } = await runCollectors({ slugs, http, rateLimiter, now });

  // 2. Identity Match filter on artifact locations
  let matchedLocations = 0;
  let rejectedLocations = 0;
  for (const res of results) {
    for (const track of res.tracks ?? []) {
      for (const rel of track.releases ?? []) {
        for (const art of rel.artifacts ?? []) {
          const kept = [];
          for (const loc of art.locations ?? []) {
            if (loc.linkKind !== 'direct_file' && loc.linkKind !== 'compressed_archive') {
              kept.push(loc);
              continue;
            }
            const m = matchMirrorCandidate(art, rel, loc, { requiredPathSegments: art.requiredPathSegments ?? [] });
            if (m.matched) {
              matchedLocations += 1;
              kept.push({ ...loc, matchVerdict: m.verdict });
            } else {
              rejectedLocations += 1;
            }
          }
          art.locations = kept;
        }
      }
    }
  }

  // 3. Quality Check
  const validation = validateBatch(results, { prevState: baselineState, nowMs: now() });

  // 4. Filter out quarantined tracks before merging
  const quarantinedSet = new Set(validation.quarantinedTracks ?? []);
  const safeResults = validation.blocked
    ? []
    : results.map((res) => ({
        ...res,
        tracks: (res.tracks ?? []).filter((t) => !quarantinedSet.has(`${res.slug}/${t.code}`)),
      }));

  // 5. Fine-grained Incremental Merge
  const { state: mergedState, decisions: mergeDecisions } = mergeDistroResults(baselineState, safeResults);

  const catalog = catalogPath && existsSync(catalogPath) ? JSON.parse(readFileSync(catalogPath,'utf8')) : null;
  const enrichment = enrichCatalog(mergedState,catalog,mirrorsConfig.mirrors);
  const collected = safeResults.flatMap(d => d.tracks.filter(t=>['complete','partial'].includes(t.status) && t.releases.length)
    .map(t=>({...t,slug:d.slug})));
  // 6. Snapshot Generation (with live blocks stripped)
  const bundle = buildSnapshot({
    publicationId: pubId,
    generatedAt,
    registryDistros,
    mergedState,
    blocks,
  });

  const counts = validatePublication(validation,{snapshot:bundle.snapshot,baseline:baselineState,collected});
  const visible = Object.fromEntries(bundle.snapshot.distros.map(d=>[d.slug,{tracks:d.tracks}]));
  // 7. Quality Report
  const report = buildQualityReport({
    publicationId: pubId,
    generatedAt,
    mergedState:visible,
    mergeDecisions,
    validation,
  });

  report.catalog = enrichment;
  report.historyCount = Object.values(mergedState).flatMap(d=>Object.values(d.tracks)).reduce((n,t)=>n+(t.history?.length ?? 0),0);
  report.changes = bundle.snapshot.distros.map(d=>{
    const versions = tracks=>Object.values(tracks).flatMap(t=>t.releases.map(r=>t.code+'@'+r.versionKey+'#'+r.buildKey));
    return {slug:d.slug,before:versions(baselineState[d.slug]?.tracks ?? {}),after:versions(d.tracks),
      latest:d.latestVersion,recommended:d.recommendedVersion};
  });
  report.collection = results.flatMap(d=>d.tracks.map(t=>({slug:d.slug,code:t.code,status:t.status,errors:t.errors})));
  report.excludedFiles = Object.values(mergedState).flatMap(d=>Object.values(d.tracks).flatMap(t=>t.releases.flatMap(r=>
      r.artifacts.filter(a=>!a.locations.length).map(a=>({slug:d.slug,track:t.code,filename:a.filename})))));
  Object.assign(report.metrics,counts,{
    collectedDistros:new Set(collected.filter(t=>t.slug!=='kaihongos').map(t=>t.slug)).size,
    collectedTracks:collected.filter(t=>t.slug!=='kaihongos').length,
    manualTracks:collected.filter(t=>t.slug==='kaihongos').length,
    retainedTracks:mergeDecisions.filter(d=>d.action.startsWith('kept_previous')).length,
    catalogMatches:enrichment.catalogMatches,catalogAdded:enrichment.catalogAdded,
    duplicateIds:report.metrics.artifactCount-counts.uniqueFiles,
    missingLocations:report.excludedFiles.length
  });
  // 8. Simulated Atomic Publish (MemoryRepository — does NOT touch production DB)
  const repo = new MemoryRepository();
  if (!validation.blocked) repo.seedSnapshot(bundle.snapshot);
  for (const b of blocks) repo.addBlock(b);

  let simulatedPublication = null;
  if (!validation.blocked) {
    const runRes = repo.createRun({ requestKey: pubId, kind: 'collect', expectedParts: 1 });
    const runId = runRes.run.id;
    repo.putPart(runId, 'all', { records: results.map((r) => r.slug) });
    repo.sealRun(runId);
    const pubRes = repo.publishRun(runId, {
      manifestUri: outDir ? join(outDir, 'manifest.json') : null,
      manifestHash: bundle.manifest.manifestHash,
      expectedEpoch: 0,
    });
    simulatedPublication = pubRes.publication ?? null;
  }

  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    if (!validation.blocked) writeSnapshotFiles(bundle, outDir);
    writeFileSync(join(outDir, 'quality-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    writeFileSync(join(outDir, 'quality-report.md'), formatQualityReportMarkdown(report), 'utf8');
  }

  return {
    publicationId: pubId,
    generatedAt,
    blocked: validation.blocked,
    observationsCount: observations.length,
    deferredCount: results.flatMap((r) => r.tracks ?? []).filter((t) => t.status === 'deferred').length,
    matchedLocations,
    rejectedLocations,
    validation,
    mergeDecisions,
    report,
    manifest: bundle.manifest,
    simulatedPublication,
    rateLimiterState,
    mergedState,
    bundle,
    repo,
  };
}

// CLI entry point
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const fixturesIdx = args.indexOf('--fixtures');
  const outIdx = args.indexOf('--out');
  const fixturesPath = fixturesIdx >= 0 ? args[fixturesIdx + 1] : null;
  const outDir = outIdx >= 0 ? args[outIdx + 1] : join(ROOT, 'data/pipeline-out');

  const fixtures = fixturesPath && existsSync(fixturesPath)
    ? JSON.parse(readFileSync(fixturesPath, 'utf8'))
    : {};

  const summary = await runFullPipeline({
    fixtures,
    offlineOnly: true, // Always safe by default; never triggers live scans accidentally
    outDir,
  });

  if (summary.blocked) process.exitCode = 1;
  console.log(JSON.stringify({
    publicationId: summary.publicationId,
    blocked: summary.blocked,
    deferredTracks: summary.deferredCount,
    matchedLocations: summary.matchedLocations,
    rejectedLocations: summary.rejectedLocations,
    metrics: summary.report.metrics,
    manifestHash: summary.manifest.manifestHash,
    simulatedEpoch: summary.simulatedPublication?.epoch ?? null,
    outDir,
  }, null, 2));
}
