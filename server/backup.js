// Daily pg_dump to S3-compatible object storage. Restoring is described in the README.
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const HOUR = 60 * 60 * 1000;
const REQUIRED = ['BACKUP_ENDPOINT', 'BACKUP_BUCKET', 'BACKUP_ACCESS_KEY_ID', 'BACKUP_SECRET_ACCESS_KEY'];

/** Reads the BACKUP_* settings. Null if there are none; throws if only some are there. */
export function backupConfig(env = process.env) {
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length === REQUIRED.length) return null;
  if (missing.length) throw new Error(`Backups are half configured. Also set: ${missing.join(', ')}`);
  return {
    bucket: env.BACKUP_BUCKET,
    client: new S3Client({
      endpoint: env.BACKUP_ENDPOINT,
      region: env.BACKUP_REGION || 'auto',
      credentials: { accessKeyId: env.BACKUP_ACCESS_KEY_ID, secretAccessKey: env.BACKUP_SECRET_ACCESS_KEY },
      // The newer default checksums are not understood by every S3-compatible store.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    }),
  };
}

/** Dumps to a file first, so a dump that fails half way is never uploaded. */
async function dump(databaseUrl, file, signal) {
  // The password goes in the environment, as arguments show up in the process list.
  const url = new URL(databaseUrl);
  const password = decodeURIComponent(url.password);
  url.password = '';
  const child = spawn('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--file=${file}`, `--dbname=${url}`], {
    env: { PATH: process.env.PATH, PGCONNECT_TIMEOUT: '10', ...(password && { PGPASSWORD: password }) },
    stdio: ['ignore', 'ignore', 'pipe'],
    signal,
  });
  let errors = '';
  child.stderr.on('data', (chunk) => { errors += chunk; });
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  if (code !== 0) throw new Error(`pg_dump failed: ${errors.trim() || `exit code ${code}`}`);
}

/** Stores today's (UTC) backup unless it is already there. Returns its key and size, or null. */
export async function backupIfDue({ bucket, client }, databaseUrl, { now = new Date(), signal } = {}) {
  const Key = `fish-cannon/${now.toISOString().slice(0, 10)}.dump`;
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key }), { abortSignal: signal });
    return null;
  } catch (err) {
    if (err.$metadata?.httpStatusCode !== 404) throw err;
  }
  const dir = await mkdtemp(join(tmpdir(), 'backup-'));
  try {
    const file = join(dir, 'db.dump');
    await dump(databaseUrl, file, signal);
    const { size } = await stat(file);
    await client.send(new PutObjectCommand({ Bucket: bucket, Key, Body: createReadStream(file), ContentLength: size }), { abortSignal: signal });
    return { key: Key, size };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Checks now and every hour. Asking the bucket what is there, instead of counting
 * 24 hours, means restarts neither skip a day nor repeat one, and a failure is
 * retried within the hour. Returns a function that stops it.
 */
export function startDailyBackup(config, databaseUrl) {
  const stop = new AbortController();
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const done = await backupIfDue(config, databaseUrl, { signal: stop.signal });
      if (done) console.log(`Backup: stored ${done.key} (${done.size} bytes)`);
    } catch (err) {
      // A refused HEAD has no message, only a status: 403 means wrong keys.
      const status = err.$metadata?.httpStatusCode ? ` (HTTP ${err.$metadata.httpStatusCode} from the bucket)` : '';
      if (!stop.signal.aborted) console.error(`BACKUP FAILED, will retry in an hour: ${err.message}${status}`);
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(run, HOUR);
  return () => {
    clearInterval(timer);
    stop.abort();
  };
}
