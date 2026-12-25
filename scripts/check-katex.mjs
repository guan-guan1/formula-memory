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
const TEXT_FIELDS = ['symbols', 'conditions', 'intuition', 'equivNotes', 'derivation', 'commonMistakes', 'example', 'memoryTip'];
const notation = [];
let textSegments = 0, slashCandidates = 0;
for (const f of SEED_FORMULAS) {
  for (const key of TEXT_FIELDS) {
    const text = String(f[key] || '');
    for (const m of text.matchAll(/\$([^$]+)\$/g)) {
      const seg = m[1];
      if (!seg.trim()) continue;
      textSegments++;
      try { katex.renderToString(seg, { throwOnError: true, strict: 'ignore', displayMode: false }); }
      catch (e) { bad.push([f.id + ':' + key, seg.slice(0, 100), String(e.message).split('\n')[0].slice(0, 160)]); }
      if (seg.includes('^{circ}')) notation.push([f.id, key, '^{circ} 缺少反斜杠', seg.slice(0, 80)]);
      if (/\\ddot/.test(seg)) notation.push([f.id, key, '建议改用显示的二阶导 d^2/dt^2', seg.slice(0, 80)]);
      let stripped = seg.replace(/\\mathrm\{[^}]*\}/g, 'U').replace(/\\text\{[^}]*\}/g, 'T').replace(/\\[A-Za-z]+/g, '');
      if (/[A-Za-z0-9\u0370-\u03ff}]+\/[A-Za-z0-9\u0370-\u03ff{]+/.test(stripped)) slashCandidates++;
    }
  }
}
console.log(JSON.stringify({ version: katex.version, formulas: SEED_FORMULAS.length, checked, textSegments, bad: bad.length, notationViolations: notation.length, slashFractionCandidates: slashCandidates }));
for (const x of bad.slice(0, 30)) console.log(x.join(' | '));
for (const x of notation.slice(0, 30)) console.log(x.join(' | '));
if (bad.length || notation.length || slashCandidates > 0) process.exitCode = 1;
