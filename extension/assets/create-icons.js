// Run with Node and librsvg installed. Render each size from the canonical SVG.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
for (const size of [16, 32, 48, 128]) {
  execFileSync('rsvg-convert', [
    '--width', String(size), '--height', String(size),
    '--output', `icon${size}.png`, 'icon.svg',
  ], { cwd });
}
