import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CONSOLE_LIMIT,
  stripSqlComments,
  compactSql,
  splitSqlStatements,
  buildConsoleParts,
} from '../../scripts/build-sql.js';

const MIGRATIONS = fileURLToPath(new URL('../../src/db/migrations/', import.meta.url));
const read = (name) => readFileSync(MIGRATIONS + name, 'utf8');

test('SQL comment stripping preserves quotes and dollar-quoted function bodies', () => {
  const sql = `-- top comment
SELECT '-- not a comment' AS a; /* block */
CREATE FUNCTION f() RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  -- body comment
  RETURN 'x;y';
END;
$$;
`;
  const stripped = stripSqlComments(sql);
  assert.ok(stripped.includes("'-- not a comment'"));
  assert.ok(stripped.includes('-- body comment'));
  assert.ok(!stripped.includes('top comment'));
  assert.ok(!stripped.includes('block'));

  const stmts = splitSqlStatements(compactSql(sql));
  assert.equal(stmts.length, 2);
  assert.ok(stmts[0].startsWith('SELECT'));
  assert.ok(stmts[1].includes('CREATE FUNCTION'));
  assert.ok(stmts[1].endsWith('$$;'));
});

test('generated console SQL parts are complete, current, and within the 10,000 char limit', () => {
  const source = compactSql(read('001_init.sql') + '\n' + read('002_rpc_publish.sql'));
  const expectedParts = buildConsoleParts(source);
  const files = readdirSync(MIGRATIONS)
    .filter((name) => /^init\.console\.part\d+\.sql$/.test(name))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));

  assert.equal(files.length, expectedParts.length);
  assert.ok(files.length >= 2, 'combined migrations exceed the console limit and must be split');

  for (let i = 0; i < files.length; i += 1) {
    const content = read(files[i]);
    assert.equal(content, expectedParts[i], `${files[i]} is stale; run npm run sql:build`);
    assert.ok(content.length <= CONSOLE_LIMIT, `${files[i]} is ${content.length} chars`);
    assert.ok(!/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(content), `${files[i]} has a top-level transaction`);
    assert.ok(content.trimEnd().endsWith(';'), `${files[i]} must end with a complete statement`);
  }

  const all = files.map(read).join('\n');
  assert.ok(all.includes('CREATE TABLE distros'));
  assert.ok(all.includes('CREATE TABLE publication_items'));
  assert.ok(all.includes('CREATE OR REPLACE FUNCTION publish_run'));
  assert.ok(all.includes('GRANT EXECUTE ON FUNCTION publish_run'));
  assert.ok(all.includes('REVOKE ALL ON FUNCTION publish_run'));

  const expectedStatements = splitSqlStatements(source).length;
  const actualStatements = files.reduce((n, file) => {
    const body = read(file).split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
    return n + splitSqlStatements(body).length;
  }, 0);
  assert.equal(actualStatements, expectedStatements);
});

test('combined init.sql contains both migrations and no transaction wrapper', () => {
  const init = read('init.sql');
  assert.ok(init.includes('001_init.sql'));
  assert.ok(init.includes('002_rpc_publish.sql'));
  assert.ok(init.includes('CREATE TABLE distros'));
  assert.ok(init.includes('CREATE OR REPLACE FUNCTION publish_run'));
  assert.ok(init.includes('service_role'));
  assert.ok(!/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(init));
});
