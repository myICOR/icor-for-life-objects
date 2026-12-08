/* Build ICOR Objects into one CommonJS main.js for Obsidian, and its styles.css: INKLINE's plugin kit first
 * (vendor/ik-kit.css, copied from icor-for-life-inkline kit/ik-kit.css and never edited here), then the ICOR kit's
 * settings page (src/icor-kit/settings.css, copied from kit/ by kit/sync.mjs), then Objects' own (src/objects.css).
 * `obsidian` comes from the host; everything else is this plugin's own code. */
import esbuild from 'esbuild';
import process from 'node:process';
import { readFileSync, writeFileSync, watch } from 'node:fs';

const styles = () => {
  const kit = readFileSync('vendor/ik-kit.css', 'utf8');
  const settings = readFileSync('src/icor-kit/settings.css', 'utf8');
  const own = readFileSync('src/objects.css', 'utf8');
  const inline = readFileSync('src/inline/inline.css', 'utf8');
  writeFileSync('styles.css', `${kit.trimEnd()}\n\n${settings.trimEnd()}\n\n${own.trimEnd()}\n\n${inline}`);
};
styles();

const production = process.argv[2] === 'production';
const context = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  outfile: 'main.js',
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  logLevel: 'info',
  treeShaking: true,
  sourcemap: production ? false : 'inline',
  minify: production,
  external: ['obsidian', '@codemirror/view', '@codemirror/state', '@codemirror/commands', '@codemirror/autocomplete', '@codemirror/language'],
});
if (production) { await context.rebuild(); await context.dispose(); } else { await context.watch(); watch('src/objects.css', styles); watch('src/inline/inline.css', styles); watch('src/icor-kit/settings.css', styles); }
