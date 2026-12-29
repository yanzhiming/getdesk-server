/**
 * Minimal .env loader with no external dependency.
 * Existing process environment variables always take precedence.
 */
import { existsSync, readFileSync } from 'node:fs';

export function parseEnvFile(content) {
  const out = {};
  for (const rawLine of String(content ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      // Strip inline comments only for unquoted values.
      const hash = value.indexOf(' #');
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

export function loadEnvFile(filePath, env = process.env) {
  if (!filePath || !existsSync(filePath)) return false;
  const parsed = parseEnvFile(readFileSync(filePath, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (env[key] === undefined || env[key] === '') env[key] = value;
  }
  return true;
}

export function loadLocalEnv({ cwd = process.cwd(), env = process.env } = {}) {
  const loaded = [];
  for (const name of ['.env.local', '.env']) {
    const file = `${cwd}/${name}`;
    if (loadEnvFile(file, env)) loaded.push(name);
  }
  return loaded;
}
