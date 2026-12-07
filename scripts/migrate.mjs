// Runs each migration once: core, then every feature's backend/db/migrations/*.ts (required features first), then
// every backend/db/seed.ts. Each file exports `default async function (db)`. Applied files are recorded in the
// schema_migrations collection. MongoDB can't undo a half-run migration, so write them safe to run again.
import { access, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';

try { process.loadEnvFile('.env'); } catch { /* no .env file: use the environment */ }

const url = process.env.MONGODB_URL ?? 'mongodb://localhost:27017/app';
const exists = path => access(path).then(() => true, () => false);

async function migrations(dir, prefix) {
  const names = await readdir(dir).catch(() => []);
  return names.filter(n => n.endsWith('.ts') && !n.endsWith('.test.ts')).sort()
    .map(n => ({ id: `${prefix}/${n.slice(0, -3)}`, file: join(dir, n) }));
}

// Feature ids, required ones first.
async function features() {
  const manifests = [];
  for (const entry of await readdir('features', { withFileTypes: true })) {
    if (entry.isDirectory()) manifests.push(JSON.parse(await readFile(join('features', entry.name, 'manifest.json'), 'utf8')));
  }
  const ordered = [];
  const visit = (m, seen = new Set()) => {
    if (!m || ordered.includes(m.id) || seen.has(m.id)) return;
    seen.add(m.id);
    for (const need of [...m.requires, ...(m.replaces ? [m.replaces] : [])]) visit(manifests.find(o => o.id === need), seen);
    ordered.push(m.id);
  };
  manifests.sort((a, b) => a.id.localeCompare(b.id)).forEach(m => visit(m));
  return ordered;
}


const ids = await features();
const modules = [['core', 'core'], ...ids.map(id => [id, join('features', id)])];
const list = [];
const seed = async (id, dir) => {
  const file = join(dir, 'backend/db/seed.ts');
  if (await exists(file)) list.push({ id: `${id}/seed`, file });
};
list.push(...(await migrations('core/backend/db/migrations', 'core')));
await seed('core', 'core');
for (const [id, dir] of modules.slice(1)) list.push(...(await migrations(join(dir, 'backend/db/migrations'), id)));
for (const [id, dir] of modules.slice(1)) await seed(id, dir);

const client = new MongoClient(url, { serverSelectionTimeoutMS: 5000 });
await client.connect();
const db = client.db();
const applied = db.collection('schema_migrations');
const lock = db.collection('schema_lock');
let locked = false;
try {
  // A second run waits here until the first finishes.
  for (let tries = 0; !locked; tries++) {
    try {
      await lock.insertOne({ _id: 'migrate', at: new Date() });
      locked = true;
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (tries > 300) throw new Error('Another migration holds the lock. If none is running: db.schema_lock.drop()');
      await new Promise(done => setTimeout(done, 1000));
    }
  }
  const done = new Set((await applied.find().toArray()).map(m => m._id));
  let count = 0;
  for (const m of list) {
    if (done.has(m.id)) continue;
    try {
      const { default: run } = await import(pathToFileURL(resolve(m.file)).href);
      await run(db);
    } catch (error) {
      throw new Error(`${m.id} failed: ${error.message}`);
    }
    await applied.insertOne({ _id: m.id, at: new Date() });
    console.log(`applied ${m.id}`);
    count++;
  }
  console.log(count ? `Done: ${count} applied.` : 'Up to date.');
} finally {
  if (locked) await lock.deleteOne({ _id: 'migrate' });
  await client.close();
}
