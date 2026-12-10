/**
 * Build dos arquivos estáticos:
 * 1. Extrai as fotos .jpg embutidas em base64 em assets-data.js (arquivo de
 *    texto — o repositório não carrega binários) para public/cliente/assets/.
 *    O arquivo é lido como TEXTO e interpretado por expressão regular;
 *    nenhum código dele é executado.
 * 2. Copia o three.module.min.js do pacote `three` (npm) para
 *    public/cliente/ (o 3D carrega sob demanda, só ao abrir um burger).
 *
 * Procura o assets-data.js em: ./src/, ../src/ (mesmo repositório da versão
 * Node) e ../cardapio-digital-externo/src/ (workspace local).
 */
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidates = [
  path.join(root, 'src', 'assets-data.js'),
  path.join(root, '..', 'src', 'assets-data.js'),
  path.join(root, '..', 'cardapio-digital-externo', 'src', 'assets-data.js'),
];
const sourcePath = candidates.find((p) => existsSync(p));
if (!sourcePath) {
  console.error('assets-data.js não encontrado. Procurei em:\n' + candidates.join('\n'));
  process.exit(1);
}

const text = await readFile(sourcePath, 'utf8');
const entryRe = /"([\w.-]+\.jpg)":\s*((?:"[^"]*"\s*\+?\s*)+)/g;
const chunkRe = /"([^"]*)"/g;
const outDir = path.join(root, 'public', 'cliente', 'assets');
await mkdir(outDir, { recursive: true });

let count = 0;
let totalBytes = 0;
for (const match of text.matchAll(entryRe)) {
  const [, name, chunksText] = match;
  const b64 = [...chunksText.matchAll(chunkRe)].map((c) => c[1]).join('');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 3 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    console.error(`Foto ${name} não parece um JPEG válido; build interrompido.`);
    process.exit(1);
  }
  await writeFile(path.join(outDir, name), buf);
  count++;
  totalBytes += buf.length;
  console.log(`foto ${name}: ${buf.length} bytes`);
}
if (!count) {
  console.error('Nenhuma foto extraída de ' + sourcePath);
  process.exit(1);
}
console.log(`${count} fotos extraídas (${totalBytes} bytes) de ${sourcePath}`);

const threeSrc = path.join(root, 'node_modules', 'three', 'build', 'three.module.min.js');
if (!existsSync(threeSrc)) {
  console.error('three.module.min.js não encontrado. Rode `npm install` antes do build.');
  process.exit(1);
}
await copyFile(threeSrc, path.join(root, 'public', 'cliente', 'three.module.min.js'));
console.log('three.module.min.js copiado para public/cliente/');
