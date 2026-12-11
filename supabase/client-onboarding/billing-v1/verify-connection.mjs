// Run locally from project root: node --env-file=.env.local /path/to/verify-connection.mjs
// Requires psql (Homebrew libpq) in PATH. No OpenAI requests or persistent test rows.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
const sql = fileURLToPath(new URL('./03-verify-writer.sql', import.meta.url));
const clients = ['hollobiz', 'cheongmaek'];
function config(id) {
  const suffix = id.toUpperCase();
  const project = new URL(process.env[`SUPABASE_URL_${suffix}`] || '');
  const ref = /^([a-z0-9]+)\.supabase\.co$/.exec(project.hostname)?.[1];
  if (!ref || project.href !== `https://${ref}.supabase.co/`) throw Error('Invalid project URL');
  const uri = new URL(process.env[`SUPABASE_DB_URL_${suffix}`] || '');
  const role = `${id}_billing_writer`;
  const user = `${role}.${ref}`;
  if (!['postgres:', 'postgresql:'].includes(uri.protocol) ||
      !/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(uri.hostname) || uri.port !== '5432' ||
      decodeURIComponent(uri.username) !== user || uri.pathname !== '/postgres' || uri.hash ||
      !uri.password || uri.searchParams.get('sslmode') !== 'verify-full' ||
      [...uri.searchParams.keys()].sort().join(',') !== 'sslmode,sslrootcert') throw Error('Invalid Session Pooler URI / project / role / TLS configuration');
  const ca = uri.searchParams.get('sslrootcert');
  if (!ca || !isAbsolute(ca) || !existsSync(ca) || !statSync(ca).isFile()) throw Error('CA certificate file not found at an absolute path');
  const password = decodeURIComponent(uri.password);
  if (!/^[a-fA-F0-9]{64}$/.test(password)) throw Error('Use a 64-character hex password generated with openssl rand -hex 32');
  return { id, ref, role, user, host: uri.hostname, ca, password };
}
const configs = [];
for (const id of clients) {
  try { configs.push(config(id)); }
  catch (e) {
    // URL constructor errors can contain input; never print their original messages.
    const known = ['Invalid project URL','Invalid Session Pooler URI / project / role / TLS configuration','CA certificate file not found at an absolute path','Use a 64-character hex password generated with openssl rand -hex 32'];
    console.error(`${id}: FAIL — ${known.includes(e.message) ? e.message : 'Invalid or missing environment value'}`);
    process.exitCode = 1;
  }
}
if (configs.length !== clients.length) process.exit(1);
if (configs[0].ref === configs[1].ref || configs[0].password === configs[1].password) {
  console.error('FAIL: separate client projects and separate writer passwords are required');
  process.exit(1);
}
for (const c of configs) {
  const env = { PATH: process.env.PATH || '', HOME: process.env.HOME || '', LANG: 'C', LC_ALL: 'C',
    PGHOST: c.host, PGPORT: '5432', PGDATABASE: 'postgres', PGUSER: c.user, PGPASSWORD: c.password,
    PGSSLMODE: 'verify-full', PGSSLROOTCERT: c.ca, PGCONNECT_TIMEOUT: '10', PGAPPNAME: 'hollobiz-billing-verify' };
  const result = spawnSync('psql', ['-X', '-w', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-f', sql], { env, encoding: 'utf8', timeout: 35000, maxBuffer: 1024*1024 });
  if (result.status === 0 && result.stderr.includes(`PASS: ${c.role} |`) && result.stdout.includes('ROLLBACK')) {
    console.log(`${c.id}: PASS — TLS verified, restricted role, own insert/read, cross-client insert denied, finalization, immutable final row, delete denied, rollback`);
  } else {
    const sqlstate = result.stderr?.match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1];
    const reason = result.error?.code === 'ENOENT' ? 'psql not found' : result.error?.code === 'ETIMEDOUT' ? 'connection/test timeout' : `psql exit ${result.status ?? 'unknown'}`;
    console.error(`${c.id}: FAIL — ${reason}${sqlstate ? `; SQLSTATE ${sqlstate}` : ''}. Raw stderr withheld to protect credentials.`);
    process.exitCode = 1;
  }
}
console.log('No OpenAI requests made. Test writes are transaction-scoped and rolled back.');
