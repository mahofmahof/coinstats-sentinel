import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { lean, root } from './lean-util.mjs';

assert.match(lean('--version'), /\bversion 4\.30\.0\b/);
mkdirSync(`${root}.lean-build`, { recursive: true });

for (const file of ['Sentinel', 'Parity', 'Audit']) {
  const src = readFileSync(`${root}lean/${file}.lean`, 'utf8');
  assert.doesNotMatch(src, /\b(?:sorry|sorryAx|admit|axiom)\b/, `Forbidden axiom/sorry in lean/${file}.lean`);
}

lean('-DwarningAsError=true', '-o', '.lean-build/Sentinel.olean', 'lean/Sentinel.lean');
const audit = lean('-DwarningAsError=true', 'lean/Audit.lean');

const source = readFileSync(`${root}lean/Sentinel.lean`, 'utf8');
const theorems = [...source.matchAll(/^theorem (\w+)/gm)].map((match) => match[1]).sort();
const seen = [];
const axiomMap = {};

for (const line of audit.split('\n').filter(Boolean)) {
  const match = /^'Sentinel\.(\w+)' (?:does not depend on any axioms|depends on axioms: \[([^\]]+)\])$/.exec(line);
  assert.ok(match, `Unexpected axiom report line: ${line}`);
  const axioms = match[2] ? match[2].split(', ') : [];
  for (const axiom of axioms) {
    assert.ok(['propext', 'Classical.choice', 'Quot.sound'].includes(axiom), `Unexpected axiom: ${axiom}`);
  }
  seen.push(match[1]);
  axiomMap[match[1]] = axioms;
}

assert.equal(theorems.length, 10, `Expected 10 theorems, found ${theorems.length}`);
assert.deepEqual(seen.sort(), theorems);

writeFileSync(
  `${root}.lean-build/audit.json`,
  JSON.stringify(
    {
      leanVersion: '4.30.0',
      theoremCount: theorems.length,
      theorems: theorems.map((name) => ({ name, axioms: axiomMap[name] ?? [] })),
    },
    null,
    2,
  ),
);

console.log(`Lean 4.30.0: ${theorems.length}/10 theorems audited; 0 sorry, 0 warnings, standard axioms only.`);
