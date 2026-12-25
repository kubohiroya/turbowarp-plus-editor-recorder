import {build} from 'esbuild';
import {readFile, rm, writeFile} from 'node:fs/promises';
await rm('dist', {recursive: true, force: true});
// The editor's webpack 4 cannot parse newer syntax.
for (const format of ['esm', 'cjs']) {
    await build({entryPoints: ['src/index.ts'], outdir: format === 'cjs' ? 'dist/cjs' : 'dist', bundle: true,
        platform: 'browser', format, target: 'es2017', outExtension: {'.js': format === 'esm' ? '.mjs' : '.js'}});
}
await writeFile('dist/cjs/package.json', '{"type":"commonjs"}\n');
const {version} = JSON.parse(await readFile('node_modules/gifenc/package.json', 'utf8'));
await writeFile('THIRD_PARTY_NOTICES.txt', `gifenc@${version}\n${await readFile('node_modules/gifenc/LICENSE.md', 'utf8')}`);
