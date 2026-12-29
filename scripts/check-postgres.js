import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runFullPipeline } from '../src/pipeline/run.js';
import { stageSnapshot, publishSnapshot } from '../src/db/publication.js';

const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8');

export async function checkDatabase(client) {
  const schema = 'getdesk_test_'+randomUUID().replaceAll('-','');
  const fixtures = JSON.parse(read('tests/fixtures/official-32.json'));
  const build = publicationId => runFullPipeline({fixtures,offlineOnly:true,publicationId});
  const first = await build('first');
  assert.equal(first.blocked,false);
  await client.query('BEGIN');
  try {
    await client.query('CREATE SCHEMA '+schema);
    await client.query('SET LOCAL search_path TO '+schema+', pg_temp');
    for (const name of ['001_init','002_rpc_publish']) {
      await client.query(read('src/db/migrations/'+name+'.sql'));
    }
    // Seed registry in the isolated schema, without changing existing data.
    const rows = JSON.stringify(first.bundle.snapshot.distros);
    await client.query(`INSERT INTO distros(slug,name)
      SELECT d->>'slug',d->>'name' FROM jsonb_array_elements($1::jsonb) d`,[rows]);
    await client.query(`INSERT INTO tracks(distro_id,code,label,model)
      SELECT d.id,t->>'code',coalesce(t->>'label',t->>'code'),'fixed'
      FROM jsonb_array_elements($1::jsonb) src
      JOIN distros d ON d.slug=src->>'slug'
      CROSS JOIN LATERAL jsonb_array_elements(src->'tracks') t`,[rows]);
    const stage = await stageSnapshot(client,first,0);
    const stale = await stageSnapshot(client,await build('stale'),0);
    assert.equal((await publishSnapshot(client,stage,'test:first')).epoch,1);
    assert.equal((await publishSnapshot(client,stage,'test:first')).status,'already_published');
    await client.query('SAVEPOINT stale_writer');
    await assert.rejects(publishSnapshot(client,stale,'test:stale'),{code:'40001'});
    await client.query('ROLLBACK TO stale_writer');
    const second = await stageSnapshot(client,await build('second'),1);
    assert.equal((await publishSnapshot(client,second,'test:second')).epoch,2);
    const result = await client.query(`SELECT epoch,count(*)::int AS tracks,
      count(DISTINCT distro_slug)::int AS distros FROM publications p
      JOIN publication_items i ON p.id=i.publication_id WHERE is_active GROUP BY epoch`);
    assert.deepEqual(result.rows,[{epoch:'2',tracks:first.report.metrics.trackCount,distros:32}]);
    console.log('PostgreSQL snapshot publication, idempotency and stale writer OK',result.rows);
  } finally {
    await client.query('ROLLBACK');
  }
  const check = await client.query('SELECT to_regnamespace($1) IS NULL AS clean',[schema]);
  assert.equal(check.rows[0].clean,true);
  console.log('Temporary schema rolled back');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {default:pg} = await import('pg');
  if (!process.env.GETDESK_TEST_DATABASE_URL) throw new Error('Set GETDESK_TEST_DATABASE_URL');
  const client = new pg.Client({connectionString:process.env.GETDESK_TEST_DATABASE_URL,connectionTimeoutMillis:5000});
  try { await client.connect(); await checkDatabase(client); } finally { await client.end(); }
}
