import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));

function resolveLeanBin() {
  const elanLean = '/root/.elan/bin/lean';
  if (process.env.HOME && existsSync(`${process.env.HOME}/.elan/bin/lean`)) {
    return `${process.env.HOME}/.elan/bin/lean`;
  }
  if (existsSync(elanLean)) {
    return elanLean;
  }
  return 'lean';
}

export function lean(...args) {
  const bin = resolveLeanBin();
  const result = spawnSync(bin, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, LEAN_PATH: `${root}.lean-build` },
  });
  if (result.error) throw result.error;
  if (result.status !== 0 || result.stderr || /\bwarning:/i.test(result.stdout)) {
    throw new Error(`Lean command failed (${result.status}).\n${result.stdout}${result.stderr}`);
  }
  return result.stdout.trimEnd();
}
