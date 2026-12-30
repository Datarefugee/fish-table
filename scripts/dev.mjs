// `npm run dev`: installs what is missing, then runs the API and the game together.
import { execSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to a Postgres database first, e.g. postgres://user:password@localhost:5432/fish_cannon');
  process.exit(1);
}
for (const [dir, need] of [['.', 'node_modules/vite'], ['server', 'server/node_modules/express']]) {
  if (!existsSync(need)) execSync('npm install', { cwd: dir, stdio: 'inherit' });
}

const children = [
  spawn(process.execPath, ['index.js'], { cwd: 'server', stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', ...process.argv.slice(2)], { stdio: 'inherit' }),
];
const stop = (code) => {
  for (const c of children) c.kill();
  process.exitCode = code;
};
for (const c of children) c.on('exit', (code) => stop(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0));
