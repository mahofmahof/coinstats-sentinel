import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const at = (name) => new URL(`../${name}`, import.meta.url);
const evidence = JSON.parse(readFileSync(at('.lean-build/evidence.json'), 'utf8'));

rmSync(at('dist'), { recursive: true, force: true });
mkdirSync(at('dist'), { recursive: true });

for (const asset of ['index.html', 'icon.svg', 'src']) {
  cpSync(at(`app/${asset}`), at(`dist/${asset}`), { recursive: true });
}

mkdirSync(at('dist/vendor'), { recursive: true });
for (const file of ['index.js', 'risk.js', 'coinstats.js', 'mcp-core.js']) {
  cpSync(at(`sdk/dist/${file}`), at(`dist/vendor/${file}`));
}
writeFileSync(at('dist/vendor/evidence.mjs'), `export default ${JSON.stringify(evidence, null, 2)};\n`);
writeFileSync(at('dist/.nojekyll'), '');
console.log('Static cockpit built into dist/.');
