/**
 * Local read-only connectivity check for EdgeOne Makers PostgreSQL.
 *
 * Usage:
 *   npm run check:makers
 *   npm run check:makers -- --prefix GETDESK_TOP
 *
 * Reads GETDESK_TOP_URL / GETDESK_TOP_SECRET_KEY from the process environment,
 * falling back to .env.local and .env. Never prints key values.
 */
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from '../src/db/env.js';
import { checkMakersHealth, getMakersConfig, maskSecret, DEFAULT_ENV_PREFIX } from '../src/db/makers.js';

function argValue(args, name, fallback) {
  const idx = args.indexOf(name);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const inline = args.find((a) => a.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  return fallback;
}

export async function runCheckMakers({ env = process.env, prefix = DEFAULT_ENV_PREFIX } = {}) {
  const config = getMakersConfig(env, { prefix });
  const result = await checkMakersHealth({ env, prefix });
  return {
    prefix,
    config: {
      url: config.url,
      publishableKey: maskSecret(config.publishableKey),
      secretKey: maskSecret(config.secretKey),
      missing: config.missing,
    },
    status: result.status,
    ...result.body,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const prefix = argValue(args, '--prefix', DEFAULT_ENV_PREFIX);
  const loaded = loadLocalEnv({ cwd: fileURLToPath(new URL('..', import.meta.url)), env: process.env });
  if (loaded.length) console.error(`Loaded environment files: ${loaded.join(', ')}`);
  const report = await runCheckMakers({ env: process.env, prefix });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
