// Generates assets/icon.ico, tray.png and tray@2x.png from assets/icon.svg. Run: node scripts/make-icons.mjs
// Outputs are committed, so packaging does not need this script.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';

const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const svg = await readFile(path.join(assets, 'icon.svg'));
const png = (size) => sharp(svg, { density: 384 }).resize(size, size).png().toBuffer();

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
await writeFile(path.join(assets, 'icon.ico'), await pngToIco(await Promise.all(icoSizes.map(png))));
await writeFile(path.join(assets, 'tray.png'), await png(16));
await writeFile(path.join(assets, 'tray@2x.png'), await png(32));
console.log('icons written');
