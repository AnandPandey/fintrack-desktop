import { build } from 'esbuild';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/renderer', { recursive: true });
const common = { bundle: true, sourcemap: true, logLevel: 'warning' };
await build({ ...common, entryPoints: ['src/main/main.ts', 'src/main/preload.ts'], outdir: 'dist', platform: 'node', external: ['electron'] });
await build({ ...common, entryPoints: ['src/renderer/app.ts', 'src/renderer/quick.ts'], outdir: 'dist/renderer', platform: 'browser', minify: true });
for (const f of ['index.html', 'quick.html', 'style.css']) copyFileSync(`src/renderer/${f}`, `dist/renderer/${f}`);
copyFileSync('build/icon.png', 'dist/icon.png');
