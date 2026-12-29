import { createHash } from 'node:crypto';

// Use one checked-out client in a caller-managed transaction. Only frozen
// publication payloads are written here, never probe health or live blocks.
export async function stageSnapshot(client, result, baseEpoch) {
  const {bundle, blocked, publicationId} = result;
  const {snapshot, manifest} = bundle;
  const hash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  if (blocked || hash !== manifest.manifestHash || publicationId !== snapshot.publicationId) {
    throw new Error('Refusing blocked or changed snapshot');
  }
  const parts = {};
  for (const d of snapshot.distros) {
    for (const track of d.tracks) parts[d.slug+'/'+track.code] = {...track, slug:d.slug};
  }
  const {rows} = await client.query(`
    INSERT INTO sync_runs(request_key,kind,parent_publication_id,base_epoch,schema_version,expected_parts,parts,state,report)
    VALUES ($1,'collect',(SELECT id FROM publications WHERE is_active),$2,$3,$4,$5,'sealed',$6)
    ON CONFLICT (request_key) DO UPDATE SET request_key=excluded.request_key
    WHERE sync_runs.report->>'manifestHash'=excluded.report->>'manifestHash'
    RETURNING id`,[publicationId,baseEpoch,snapshot.schemaVersion,Object.keys(parts).length,parts,
      {blocked:false,manifestHash:hash,metrics:result.report.metrics}]);
  if (!rows.length) throw new Error('Snapshot key reused with different content');
  return {runId:rows[0].id, hash, baseEpoch};
}

export async function publishSnapshot(client, stage, uri) {
  const {rows} = await client.query('SELECT publish_run($1,$2,$3,$4) AS result',
    [stage.runId,uri,stage.hash,stage.baseEpoch]);
  return rows[0].result;
}
