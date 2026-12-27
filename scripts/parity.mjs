import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { runParityLines } from '../sdk/dist/index.js';
import { lean, root } from './lean-util.mjs';

mkdirSync(`${root}.lean-build`, { recursive: true });
lean('-DwarningAsError=true', '-o', '.lean-build/Sentinel.olean', 'lean/Sentinel.lean');
const leanRaw = lean('-DwarningAsError=true', '--run', 'lean/Parity.lean');
const leanLines = leanRaw.split('\n').map((l) => l.trim()).filter(Boolean);
const sdkLines = runParityLines();

assert.equal(leanLines.length, 12, `Expected 12 Lean parity lines, got ${leanLines.length}`);
assert.equal(sdkLines.length, 12, `Expected 12 SDK parity lines, got ${sdkLines.length}`);

for (let i = 0; i < 12; i += 1) {
  assert.equal(
    sdkLines[i],
    leanLines[i],
    `Parity mismatch at vector ${i + 1}:\nLean: ${leanLines[i]}\nSDK:  ${sdkLines[i]}`,
  );
}

const audit = JSON.parse(readFileSync(`${root}.lean-build/audit.json`, 'utf8'));
const evidence = {
  ...audit,
  parityCount: 12,
  parityStatus: '12/12 byte-exact',
  vectors: leanLines.map((line) => JSON.parse(line)),
};
writeFileSync(`${root}.lean-build/evidence.json`, JSON.stringify(evidence, null, 2));

console.log('Parity check: 12/12 vectors match byte-for-byte between Lean 4.30.0 and @coinstatssentinel/sdk.');
