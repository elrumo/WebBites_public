#!/usr/bin/env node
// Parse opens a class to everyone the first time something is saved to it, so every class the servers use
// has to have its permissions decided: in apps/parse/src/schema.js or apps/parse/src/classAccess.js.
// This finds the class names in the code and fails when one is in neither.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const root = new URL('..', import.meta.url).pathname;
const require = createRequire(import.meta.url);
const access = require('../apps/parse/src/classAccess.js');
const decided = new Set([
  ...access.SERVER_CLASSES, ...access.LEGACY_SERVER_CLASSES, ...Object.keys(access.CLIENT_ACCESS),
  ...require('../apps/parse/src/schema.js').definitions.map((d) => d.className),
]);

const SKIP = new Set(['node_modules', '.output', '.nuxt', 'dist', 'test', 'tests']);
function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (/\.(ts|js|mjs|vue)$/.test(entry.name) && !/\.test\./.test(entry.name)) yield path;
  }
}

// A literal class name, or a constant declared in the same file with one.
const USE = /(?:Parse\.Query|Parse\.Object|Object\.extend|createWithoutData|Parse\.Schema)(?:<[^>]*>)?\(\s*(['"]?)([A-Za-z_]\w*)\1\s*[,)]/g;
const CONSTANT = /const\s+(\w+)(?::\s*\w+)?\s*=\s*['"]([A-Za-z]\w*)['"]/g;
const EXTENDED = /const\s+\w*CLASS\w*(?::\s*\w+)?\s*=\s*['"]([A-Za-z]\w*)['"]/g;

const undecided = new Map();
let seen = 0;
for (const dir of ['apps/api/server', 'apps/parse/src', 'apps/web/server', 'apps/web/app']) {
  for (const path of files(join(root, dir))) {
    const code = readFileSync(path, 'utf8');
    if (!code.includes('Parse')) continue;
    const constants = new Map([...code.matchAll(CONSTANT)].map((m) => [m[1], m[2]]));
    const names = [...code.matchAll(USE)].map((m) => (m[1] ? m[2] : constants.get(m[2])));
    names.push(...[...code.matchAll(EXTENDED)].map((m) => m[1]));
    for (const name of names) {
      // Parse's own classes start with an underscore; `User` is `_User` to the SDK.
      if (!name || name.startsWith('_') || name === 'User') continue;
      seen += 1;
      if (!decided.has(name)) undecided.set(name, path.slice(root.length));
    }
  }
}

if (undecided.size) {
  console.error('Parse classes whose client permissions nobody decided (add them to apps/parse/src/classAccess.js):');
  for (const [name, path] of undecided) console.error(`  ${name}  (${path})`);
  process.exit(1);
}
console.log(`ok: every Parse class used by the servers has its permissions decided (${seen} uses, ${decided.size} classes)`);
