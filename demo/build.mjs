// node build.mjs <web export of Yaya 2.0> <web export of Yaya Agent> <output folder>
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const [appDir, agentDir, out] = process.argv.slice(2).map((p) => resolve(p));
if (!out) throw new Error('build.mjs <webapp> <agentapp> <out>');
const here = fileURLToPath(new URL('.', import.meta.url)).replaceAll('\\', '/');
const SRC = resolve(here, '../server/src').replaceAll('\\', '/');
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });

const misc = 'shim/node/misc.js';
const MAP = { 'better-sqlite3': 'shim/sqlite.js', fastify: 'shim/fastify.js', '@fastify/jwt': 'shim/misc.js', '@fastify/static': 'shim/static.js', exceljs: 'shim/node/excel.js',
  'node:crypto': 'shim/node/crypto.js', crypto: 'shim/node/crypto.js', 'node:zlib': misc, 'node:fs': misc, fs: misc, 'node:path': misc, path: misc, 'node:url': misc };
const sample = gunzipSync(readFileSync(`${here}sample.gz`));
const result = await build({
  absWorkingDir: here, entryPoints: ['backend.js'], bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false, minify: true, legalComments: 'none',
  nodePaths: [`${here}node_modules`],
  define: { __BUILD__: JSON.stringify(createHash('sha256').update(sample).digest('hex').slice(0, 12)), 'process.env': '{}', 'import.meta.url': '"file:///x/y/z.js"' },
  plugins: [{ name: 'shims', setup(b) {
    b.onResolve({ filter: /^yaya\// }, (a) => ({ path: `${SRC}/${a.path.slice(5)}` }));
    b.onResolve({ filter: /^[@a-z]/ }, (a) => (MAP[a.path] ? { path: here + MAP[a.path] } : undefined));
  } }],
});
writeFileSync(`${out}/server.js`, result.outputFiles[0].text);
writeFileSync(`${out}/sample.js`, `export default "${sample.toString('base64')}";\n`);
cpSync(`${here}page`, out, { recursive: true });

const must = (ok, what) => { if (!ok) throw new Error(`the app's bundle changed: ${what}`); };
for (const [dir, name] of [[appDir, 'app'], [agentDir, 'agent']]) {
  const js = `${dir}/_expo/static/js/web`;
  let t = readFileSync(`${js}/${readdirSync(js).find((f) => f.endsWith('.js'))}`, 'utf8');
  // the app's questions, messages and receipts open inside the page (bridge.js)
  let asks = 0;
  t = t.replace(/globalThis\.confirm\((`[^`]*`)\)&&(\w+)\(\)/g, (_, m, f) => { asks += 1; return `globalThis.__ask(${m},${f})`; });
  t = t.replaceAll('globalThis.alert(', 'globalThis.__tell(');
  must(!/(globalThis|window)\.confirm\(/.test(t), 'confirm');
  if (name === 'app') {
    must(asks, 'confirm');
    const end = t.search(/\w+\.srcdoc=\w+\}/); must(end > 0, 'print');
    const from = t.lastIndexOf('function ', end); const stop = t.indexOf('}', end) + 1;
    const fn = /^function ([\w$]+)\((\w+)\)/.exec(t.slice(from, stop)); must(fn && stop - from < 900, 'print');
    t = `${t.slice(0, from)}function ${fn[1]}(${fn[2]}){globalThis.__print(${fn[2]})}${t.slice(stop)}`;
  }
  t = t.replaceAll(`/${name}/assets/`, 'assets/');
  if (existsSync(`${dir}/assets`)) cpSync(`${dir}/assets`, `${out}/assets`, { recursive: true });
  writeFileSync(`${out}/${name}.js`, t);
}
console.log('demo built', readdirSync(out).join(' '));
