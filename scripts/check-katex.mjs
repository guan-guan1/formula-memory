import fs from 'node:fs';
import vm from 'node:vm';
import { SEED_FORMULAS } from '../src/data/seed.js';
const code = fs.readFileSync(new URL('../vendor/katex/katex.min.js', import.meta.url), 'utf8');
const sandbox = { module: { exports: {} }, exports: {} };
vm.runInNewContext(code, sandbox);
const katex = sandbox.module.exports;
const bad = [];
let checked = 0;
for (const f of SEED_FORMULAS) {
  const list = [f.latex, ...(f.acceptedLatex || [])];
  for (const tex of list) {
    if (typeof tex !== 'string' || !tex.trim()) continue;
    checked++;
    try { katex.renderToString(tex, { throwOnError: true, strict: 'ignore', displayMode: false }); }
    catch (e) { bad.push([f.id, tex.slice(0, 100), String(e.message).split('\n')[0].slice(0, 160)]); }
  }
}
console.log(JSON.stringify({ version: katex.version, formulas: SEED_FORMULAS.length, checked, bad: bad.length }));
for (const x of bad.slice(0, 30)) console.log(x.join(' | '));
