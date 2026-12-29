/**
 * Builds combined SQL init scripts from the ordered migrations.
 *
 * Outputs:
 *   src/db/migrations/init.sql                 full script (psql / CI / local PG)
 *   src/db/migrations/init.console.partN.sql   chunks <= 10,000 chars for the
 *                                              EdgeOne Makers SQL editor
 *
 * The Makers SQL editor limits a single execution to 10,000 characters and
 * rejects top-level BEGIN/COMMIT/ROLLBACK, so console parts contain statements
 * only (no transaction wrapper).
 */
import { readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '../src/db/migrations');
const SOURCES = ['001_init.sql', '002_rpc_publish.sql'];
export const CONSOLE_LIMIT = 10_000;

/** Remove SQL comments outside string/dollar-quoted literals. */
export function stripSqlComments(sql) {
  const text = String(sql ?? '');
  let out = '';
  let i = 0;
  let state = 'normal';
  let dollarTag = '';
  let blockDepth = 0;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (state === 'normal') {
      if (ch === '-' && next === '-') {
        state = 'line_comment';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'block_comment';
        blockDepth = 1;
        i += 2;
        continue;
      }
      if (ch === "'") {
        state = 'single';
        out += ch;
        i += 1;
        continue;
      }
      if (ch === '"') {
        state = 'double';
        out += ch;
        i += 1;
        continue;
      }
      if (ch === '$') {
        const rest = text.slice(i);
        const m = rest.match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/);
        if (m) {
          dollarTag = m[0];
          state = 'dollar';
          out += dollarTag;
          i += dollarTag.length;
          continue;
        }
      }
      out += ch;
      i += 1;
      continue;
    }

    if (state === 'single') {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") state = 'normal';
      i += 1;
      continue;
    }

    if (state === 'double') {
      out += ch;
      if (ch === '"' && next === '"') {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') state = 'normal';
      i += 1;
      continue;
    }

    if (state === 'dollar') {
      if (text.startsWith(dollarTag, i)) {
        out += dollarTag;
        i += dollarTag.length;
        state = 'normal';
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }

    if (state === 'line_comment') {
      if (ch === '\n') {
        out += '\n';
        state = 'normal';
      }
      i += 1;
      continue;
    }

    if (state === 'block_comment') {
      if (ch === '/' && next === '*') {
        blockDepth += 1;
        i += 2;
        continue;
      }
      if (ch === '*' && next === '/') {
        blockDepth -= 1;
        i += 2;
        if (blockDepth === 0) state = 'normal';
        continue;
      }
      if (ch === '\n') out += '\n';
      i += 1;
      continue;
    }
  }

  return out;
}

export function compactSql(sql) {
  return stripSqlComments(sql)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

/** Split SQL into complete statements on top-level semicolons. */
export function splitSqlStatements(sql) {
  const text = String(sql ?? '');
  const statements = [];
  let current = '';
  let i = 0;
  let state = 'normal';
  let dollarTag = '';

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (state === 'normal') {
      if (ch === "'") state = 'single';
      else if (ch === '"') state = 'double';
      else if (ch === '$') {
        const m = text.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/);
        if (m) {
          dollarTag = m[0];
          state = 'dollar';
          current += dollarTag;
          i += dollarTag.length;
          continue;
        }
      } else if (ch === ';') {
        current += ch;
        const stmt = current.trim();
        if (stmt) statements.push(stmt);
        current = '';
        i += 1;
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }

    if (state === 'single') {
      current += ch;
      if (ch === "'" && next === "'") {
        current += next;
        i += 2;
        continue;
      }
      if (ch === "'") state = 'normal';
      i += 1;
      continue;
    }

    if (state === 'double') {
      current += ch;
      if (ch === '"' && next === '"') {
        current += next;
        i += 2;
        continue;
      }
      if (ch === '"') state = 'normal';
      i += 1;
      continue;
    }

    if (state === 'dollar') {
      if (text.startsWith(dollarTag, i)) {
        current += dollarTag;
        i += dollarTag.length;
        state = 'normal';
        continue;
      }
      current += ch;
      i += 1;
    }
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

export function buildConsoleParts(compact, { limit = CONSOLE_LIMIT } = {}) {
  const statements = splitSqlStatements(compact);
  const header = (index, total) =>
    `-- GetDesk init script for EdgeOne Makers SQL editor (part ${index} of ${total})\n` +
    `-- Generated from 001_init.sql + 002_rpc_publish.sql. Run parts in order on a fresh database.\n` +
    `-- Do not wrap in BEGIN/COMMIT. Each part is <= ${limit} characters.\n`;

  const groups = [];
  let current = [];
  const maxHeaderGuess = header(99, 99).length + 1;
  let currentLen = maxHeaderGuess;
  for (const stmt of statements) {
    const add = stmt.length + 1;
    if (maxHeaderGuess + add > limit) {
      throw new Error(`A single SQL statement exceeds the ${limit} character console limit (${stmt.length} chars)`);
    }
    if (current.length && currentLen + add > limit) {
      groups.push(current);
      current = [];
      currentLen = maxHeaderGuess;
    }
    current.push(stmt);
    currentLen += add;
  }
  if (current.length) groups.push(current);

  const total = groups.length;
  return groups.map((group, idx) => {
    const body = group.join('\n');
    const text = `${header(idx + 1, total)}${body}\n`;
    if (text.length > limit) {
      throw new Error(`Generated console part ${idx + 1} exceeds ${limit} characters (${text.length})`);
    }
    return text;
  });
}

export function buildSqlFiles({ dir = MIGRATIONS_DIR } = {}) {
  const sources = SOURCES.map((name) => {
    const content = readFileSync(join(dir, name), 'utf8').trim();
    return { name, content };
  });

  const combined =
    '-- GetDesk Backend v2 — combined PostgreSQL initialization script (generated)\n' +
    '-- Sources: ' + SOURCES.join(' + ') + '\n' +
    '-- Run with psql or in CI. For the EdgeOne Makers SQL editor use init.console.partN.sql.\n\n' +
    sources.map((s) => `-- ── ${s.name} ──\n${s.content}`).join('\n\n') +
    '\n';

  const compact = compactSql(sources.map((s) => s.content).join('\n'));
  const parts = buildConsoleParts(compact);

  writeFileSync(join(dir, 'init.sql'), combined, 'utf8');
  for (const entry of readdirSync(dir)) {
    if (/^init\.console\.part\d+\.sql$/.test(entry)) unlinkSync(join(dir, entry));
  }
  parts.forEach((part, idx) => {
    writeFileSync(join(dir, `init.console.part${idx + 1}.sql`), part, 'utf8');
  });

  return {
    init: { file: 'init.sql', chars: combined.length },
    parts: parts.map((text, idx) => ({ file: `init.console.part${idx + 1}.sql`, chars: text.length })),
    statements: splitSqlStatements(compact).length,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const summary = buildSqlFiles();
  console.log(JSON.stringify(summary, null, 2));
}
