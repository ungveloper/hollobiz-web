// Local-only credential preparation. No database or OpenAI network requests.
import { randomBytes, pbkdf2Sync, createHmac, createHash, X509Certificate } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { parseEnv } from 'node:util';

function requireCondition(value, message) {
  if (!value) throw new Error(message);
}
function git(args) {
  return spawnSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function regular(path) {
  const stat = lstatSync(path);
  return stat.isFile() && !stat.isSymbolicLink();
}
function uniqueValue(source, key) {
  const matches = source.match(new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`, 'gm')) ?? [];
  requireCondition(matches.length <= 1, `Duplicate variable: ${key}`);
  return parseEnv(source)[key];
}
function scram(password) {
  const salt = randomBytes(16);
  const iterations = 4096;
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest('base64');
  const serverKey = createHmac('sha256', salted).update('Server Key').digest('base64');
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey}:${serverKey}`;
}
function main() {
  const [client, hostArg, certArg] = process.argv.slice(2);
  requireCondition(process.argv.length === 5 && ['hollobiz', 'cheongmaek'].includes(client), 'Usage: node 04-prepare-server-connection.mjs <hollobiz|cheongmaek> <pooler-host> <certificate-path>');
  requireCondition(/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(hostArg), 'Use the exact shared Session pooler hostname from Connect (no URL, user, port or password).');
  const root = git(['rev-parse', '--show-toplevel']);
  requireCondition(root.status === 0 && realpathSync(root.stdout.trim()) === realpathSync(process.cwd()), 'Run from the project root.');
  const envPath = resolve('.env.local');
  requireCondition(regular(envPath), '.env.local must be a regular file.');
  requireCondition(git(['check-ignore', '-q', '.env.local']).status === 0 && git(['ls-files', '--error-unmatch', '.env.local']).status === 1, '.env.local must be ignored and untracked.');
  const certPath = realpathSync(resolve(certArg));
  requireCondition(regular(certPath) && !certPath.startsWith(`${realpathSync(process.cwd())}/`), 'Keep the CA certificate outside the repository.');
  const pem = readFileSync(certPath, 'utf8');
  requireCondition(pem.includes('-----BEGIN CERTIFICATE-----'), 'Use the PEM-format certificate downloaded from Supabase.');
  const cert = new X509Certificate(pem);
  requireCondition(cert.ca && Date.parse(cert.validFrom) <= Date.now() && Date.parse(cert.validTo) > Date.now(), 'The CA certificate is not currently valid.');
  const source = readFileSync(envPath, 'utf8');
  const suffix = client.toUpperCase();
  const projectUrl = uniqueValue(source, `SUPABASE_URL_${suffix}`)?.trim();
  const match = /^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/.exec(projectUrl ?? '');
  requireCondition(match, `Invalid SUPABASE_URL_${suffix}.`);
  const projectRef = match[1];
  const other = client === 'hollobiz' ? 'CHEONGMAEK' : 'HOLLOBIZ';
  const otherUrl = uniqueValue(source, `SUPABASE_URL_${other}`)?.trim().replace(/\/$/, '');
  requireCondition(otherUrl && otherUrl !== projectUrl.replace(/\/$/, ''), 'The two client Supabase projects must be distinct.');
  const central = uniqueValue(source, 'NEXT_PUBLIC_SUPABASE_URL')?.trim().replace(/\/$/, '');
  requireCondition(central && (client === 'hollobiz' ? central === projectUrl.replace(/\/$/, '') : central !== projectUrl.replace(/\/$/, '')), 'Central project mapping does not match the confirmed deployment.');
  const role = `${client}_billing_writer`;
  const envKey = `SUPABASE_DB_URL_${suffix}`;
  const previous = uniqueValue(source, envKey);
  const password = previous ? decodeURIComponent(new URL(previous).password) : randomBytes(32).toString('hex');
  requireCondition(/^[a-f0-9]{64}$/.test(password), 'Existing credential format differs; stop without changing it.');
  const uri = new URL(`postgresql://${role}.${projectRef}:${password}@${hostArg}:5432/postgres`);
  uri.searchParams.set('sslmode', 'verify-full');
  uri.searchParams.set('sslrootcert', certPath);
  const value = uri.toString();
  requireCondition(previous === undefined || previous === '' || previous === value, 'Existing DB URL differs; no overwrite.');
  requireCondition(previous !== '', `Remove the empty ${envKey} line manually, then rerun.`);
  const otherDb = uniqueValue(source, `SUPABASE_DB_URL_${other}`);
  if (otherDb) requireCondition(decodeURIComponent(new URL(otherDb).password) !== password, 'The two DB passwords must be distinct.');
  const verifier = scram(password);
  const sql = `-- Execute only in ${client}'s Supabase SQL Editor. Sensitive SCRAM verifier; do not save/share.\nbegin;\ndo $$\nbegin\n  if not exists (select 1 from pg_roles where rolname = '${role}' and not rolcanlogin and not rolsuper and not rolcreatedb and not rolcreaterole and not rolinherit and not rolreplication and not rolbypassrls) then\n    raise exception 'Expected restricted NOLOGIN role not found; stop';\n  end if;\n  if to_regclass('ai_billing.requests') is null or (select count(*) from pg_policies where schemaname = 'ai_billing' and tablename = 'requests' and '${role}' = any(roles)) <> 3 then\n    raise exception 'Expected billing policies not found; stop';\n  end if;\n  alter role ${role} login password '${verifier}';\nend;\n$$;\ncommit;\nselect rolname as role_name, rolcanlogin as can_login, rolbypassrls as bypass_rls from pg_roles where rolname = '${role}';\n`;
  if (previous === undefined) {
    // Only append, retaining all existing bytes. Backups outside the Git tree.
    const backupRoot = join(homedir(), '.config', 'hollobiz', 'env-backups');
    mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
    const backup = mkdtempSync(join(backupRoot, 'before-db-'));
    writeFileSync(join(backup, '.env.local'), source, { mode: 0o600, flag: 'wx' });
    const temp = mkdtempSync(join(dirname(envPath), '.env-db-'));
    try {
      const tempFile = join(temp, 'env');
      writeFileSync(tempFile, `${source}${source.endsWith('\n') ? '' : '\n'}\n# ${client} billing PostgreSQL (server only)\n${envKey}=${value}\n`, { mode: 0o600, flag: 'wx' });
      requireCondition(regular(envPath) && readFileSync(envPath, 'utf8') === source, 'Environment changed during preparation; stop.');
      renameSync(tempFile, envPath);
    } finally { rmSync(temp, { recursive: true, force: true }); }
    console.log(`Added ${envKey} (secret not displayed). Private backup: ${backup}`);
  } else {
    console.log(`Reusing existing ${envKey}; no environment change.`);
  }
  const copied = spawnSync('pbcopy', [], { input: sql, stdio: ['pipe', 'ignore', 'ignore'] });
  requireCondition(copied.status === 0, 'Clipboard copy failed. Rerun the same command to reuse the existing password.');
  console.log(`Project ref: ${projectRef}; role: ${role}`);
  console.log('Role activation SQL copied. Execute ONLY in the matching project, then clear clipboard.');
  console.log('No database connection or OpenAI request made.');
}
try { main(); } catch (error) {
  // Avoid printing raw URI parsing errors (they may contain secrets).
  console.error(error?.code ? `STOP: ${error.code}` : `STOP: ${error instanceof TypeError ? 'Invalid input or certificate/URI format.' : error.message}`);
  process.exitCode = 1;
}
