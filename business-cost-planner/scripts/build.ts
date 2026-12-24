/**
 * Bundles the app into one HTML file that needs nothing else: no network, no
 * other files. The same source also builds the variant that runs inside a
 * Claude artifact, whose host sets its own content security policy.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));

type Target = 'standalone' | 'artifact';

const hash = (content: string): string => `'sha256-${createHash('sha256').update(content).digest('base64')}'`;

/** Everything is inline and identified by its hash, so nothing else can run or load. */
function policy(script: string, style: string): string {
  return [
    "default-src 'none'",
    `script-src ${hash(script)}`,
    `style-src ${hash(style)}`,
    'font-src data:',
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    // Browsers that know these refuse to turn any text into HTML or code.
    "require-trusted-types-for 'script'",
    "trusted-types 'none'",
  ].join('; ');
}

/** The licences of the code and the font in the page, which ask to travel with every copy of it. */
function notices(files: readonly string[]): string {
  const packages = new Set(files.map((file) => /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1]).filter((name) => name !== undefined));
  const byText = new Map<string, string[]>();
  for (const name of [...packages].toSorted()) {
    const folder = join(root, 'node_modules', name);
    const file = readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry));
    if (file === undefined) throw new Error(`${name} is part of the page but has no licence file`);
    const text = readFileSync(join(folder, file), 'utf8').trim();
    byText.set(text, [...(byText.get(text) ?? []), name]);
  }
  const all = [...byText].map(([text, names]) => `${names.join(', ')}\n\n${text}`).join('\n\n\n');
  // Two hyphens in a row could end the comment.
  return `<!--\n${all.replaceAll(/-{2,}/g, '-')}\n-->\n`;
}

interface Bundle {
  readonly script: string;
  readonly style: string;
  readonly licences: string;
}

async function bundle(target: Target): Promise<Bundle> {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['src/ui/main.tsx'],
    outdir: 'dist',
    bundle: true,
    write: false,
    minify: true,
    format: 'iife',
    target: ['chrome111', 'firefox115', 'safari16.4'],
    jsx: 'automatic',
    loader: { '.woff2': 'dataurl' },
    define: { __TARGET__: JSON.stringify(target), 'process.env.NODE_ENV': '"production"' },
    legalComments: 'none',
    metafile: true,
    charset: 'utf8',
  });
  const text = (extension: string): string => result.outputFiles.find((file) => file.path.endsWith(extension))?.text ?? '';
  // Inside a script element only this sequence ends the script, whatever the string it is in.
  const script = text('.js').replaceAll('</script', '<\\/script');
  // After this one the parser would look for the end elsewhere.
  if (script.includes('<!--')) throw new Error('The bundle contains <!--, which breaks an inline script');
  return {
    script,
    style: text('.css').trim(),
    licences: notices(Object.keys(result.metafile.inputs)),
  };
}

const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#00606b"/><path d="M8 10h16M13 16h11M18 22h6" stroke="#fff" stroke-width="3"/></svg>';

const SEARCH_TEXT =
  'מחשבון עלות פתיחת עסק לפי מיקום: עלות פתיחה חד-פעמית (CAPEX), הוצאות חודשיות (OPEX), מדד אמינות, מעמד מס, רזרבות והשוואה בין מיקומים. בית קפה, חנות, משרד או עסק אחר.';

function page(target: Target, { script, style, licences }: Bundle): string {
  const template = readFileSync(new URL('../src/ui/index.html', import.meta.url), 'utf8');
  const head =
    target === 'standalone'
      ? [
          `<meta http-equiv="Content-Security-Policy" content="${policy(script, style)}">`,
          '<meta name="app-config" content="">',
          '<meta name="referrer" content="no-referrer">',
          `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(ICON)}">`,
        ]
      : [];
  const search = target === 'artifact' ? `</title>\n<meta name="claude:search" content="${SEARCH_TEXT}">` : '</title>';
  // Replacer functions keep `$` sequences in the bundle from being read as patterns.
  const filled = template
    .replace('</title>', () => search)
    .replace('<!--head-->', () => [...head, `<style>${style}</style>`].join('\n'))
    .replace('<!--script-->', () => `<script>${script}</script>`);
  return filled + licences;
}

mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
await Promise.all(
  (['standalone', 'artifact'] as const).map(async (target) => {
    const html = page(target, await bundle(target));
    const name = target === 'standalone' ? 'index.html' : 'artifact.html';
    writeFileSync(new URL(`../dist/${name}`, import.meta.url), html);
    console.log(`dist/${name}  ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
  }),
);
