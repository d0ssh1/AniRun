/** Сборка AniRun: шесть самостоятельных файлов и статика в dist/. */
import { build, context } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const at = (...parts) => resolve(ROOT, ...parts);
const base = { bundle: true, target: 'chrome120', charset: 'utf8', loader: { '.css': 'text' }, logLevel: 'info' };

if (process.argv.includes('--test')) {
  await build({ ...base, platform: 'node', target: 'node20', format: 'esm', entryPoints: [at('test/logic.test.ts')], outdir: at('test/out'), outExtension: { '.js': '.mjs' } });
} else {
  const watch = process.argv.includes('--watch');
  rmSync(at('dist'), { recursive: true, force: true });
  mkdirSync(at('dist'), { recursive: true });
  cpSync(at('static'), at('dist'), { recursive: true });
  const options = {
    ...base,
    format: 'iife',
    minify: !watch,
    sourcemap: watch ? 'inline' : false,
    entryPoints: { early: at('src/early.ts'), content: at('src/content.ts'), any: at('src/any.ts'), background: at('src/background.ts'), popup: at('src/popup.ts'), options: at('src/options.ts') },
    outdir: at('dist'),
  };
  if (watch) await (await context(options)).watch();
  else await build(options);
}
