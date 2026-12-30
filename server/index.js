import { createApp } from './app.js';
import { applySchema, createPool } from './db.js';

const port = Number(process.env.PORT ?? 3000);
// Local only unless told otherwise.
const host = process.env.HOST ?? '127.0.0.1';

const pool = createPool();
await applySchema(pool);

const server = createApp(pool).listen(port, host, (err) => {
  if (err) throw err;
  console.log(`API listening on http://${host}:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => pool.end()));
}
