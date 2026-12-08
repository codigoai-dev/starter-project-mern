// Removes a feature: npm run remove -- <feature>
// Deletes its folder (routes, menu links and slot content go with it) Never touches the database.
import { access, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { imports, manifests, collections, prune, walk } from './project.mjs';
import { register } from './registry.mjs';

const fail = message => { console.error(message); process.exit(1); };
const [id] = process.argv.slice(2);
if (id === 'core') fail('Core is the foundation of the project and cannot be removed.');
const found = await manifests();
if (!id || !found.has(id)) fail(`Usage: npm run remove -- <feature>. Features: ${[...found.keys()].filter(k => k !== 'core').join(', ') || 'none'}`);

const dependents = [...found].filter(([, m]) => m?.requires.includes(id)).map(([name]) => name);
if (dependents.length) fail(`Not removed: ${dependents.join(', ')} depend(s) on "${id}". Remove or change them first.`);

const folder = join('features', id);
const successor = [...found].find(([, m]) => m?.replaces === id)?.[0];
const replaces = found.get(id)?.replaces;
if (successor && found.get(id).enabled !== false) fail(`Not removed: "${id}" is still live. First: npm run switch -- ${id} ${successor}`);
if (replaces && found.get(id).enabled !== false) fail(`Not removed: "${id}" is live. First: npm run switch -- ${id} ${replaces}`);
const hasDatabase = await access(join(folder, 'backend', 'db')).then(() => true, () => false);
if (successor && !hasDatabase) {
  // Nothing to keep: the new version takes over what this one replaced, and the folder goes entirely.
  const next = { ...found.get(successor), replaces }; // undefined is left out of the file
  await writeFile(join('features', successor, 'manifest.json'), JSON.stringify(next, null, 2) + '\n');
}
if (successor && hasDatabase) {
  // Retire: keep the migrations (the new version uses their collections) and whatever they import.
  // Worked out before anything is deleted.
  const database = `features/${id}/backend/db/`;
  const keep = new Set([`features/${id}/manifest.json`]);
  const queue = (await walk(database, /./)).map(file => file.replaceAll('\\', '/'));
  while (queue.length) {
    const file = queue.pop();
    if (keep.has(file)) continue;
    keep.add(file);
    if (!/\.(ts|tsx|mjs|js)$/.test(file)) continue;
    for (const target of await imports(file)) {
      for (const end of ['', '.ts', '.tsx', '/index.ts']) {
        const found = (target + end).replaceAll('\\', '/');
        if (found.startsWith(`features/${id}/`) && (await stat(found).then(s => s.isFile(), () => false))) queue.push(found);
      }
    }
  }
  await prune(folder, file => keep.has(file));
  const retired = { id, enabled: false, retired: true, requires: found.get(id).requires, pages: [] };
  await writeFile(join(folder, 'manifest.json'), JSON.stringify(retired, null, 2) + '\n');
  await register();
  await rm('dist', { recursive: true, force: true });
  console.log(`retired "${id}": code deleted; database migrations and what they import kept for "${successor}". Then: npm run build`);
  process.exit(0);
}
const pages = found.get(id)?.pages ?? [];
const owned = replaces ? [] : [...(await collections([id])).keys()]; // a replacement shares the old tables
await rm(folder, { recursive: true });
console.log(`deleted ${folder}/`);
await register();

if (!(await readdir('features')).length) await writeFile('features/.gitkeep', '');
await rm('dist', { recursive: true, force: true });

// What is left for you: references this script can't safely edit.
const left = [];
// A newer version may serve the same addresses; links to those are fine.
const served = new Set([...(await manifests()).values()].flatMap(m => (m?.pages ?? []).map(p => p.path)));
for (const file of [...(await walk('app')), ...(await walk('core')), ...(await walk('features'))]) {
  const text = await readFile(file, 'utf8');
  if (text.includes(`features/${id}/`) || (await imports(file)).some(t => `${t}/`.startsWith(`features/${id}/`))) {
    left.push(`${file}: imports "${id}"`);
  }
  for (const { path } of pages.filter(p => !served.has(p.path))) {
    if (path !== '/' && new RegExp(`['"\`]${path}(['"\`?#/])`).test(text)) left.push(`${file}: links to ${path}`);
  }
}
if (left.length) console.log(`\nEdit these by hand:\n  ${[...new Set(left)].join('\n  ')}`);
if (owned.length) {
  console.log(`\nThe database still has its data. To delete it, run in mongosh:`);
  for (const name of owned) console.log(`  db.getCollection('${name}').drop()`);
  console.log(`  db.schema_migrations.deleteMany({ _id: /^${id}\\// })`);
}
console.log('\nThen: npm run build');
