/**
 * Build dos arquivos estáticos:
 * 1. Extrai as fotos .jpg embutidas em base64 em assets-data.js (arquivo de
 *    texto — o repositório não carrega binários) para public/cliente/assets/.
 *    O arquivo é lido como TEXTO e interpretado por expressão regular;
 *    nenhum código dele é executado.
 * O visual do produto é o modelo 3D (three.js) com texturas
 * fotorrealistas embutidas em texto nos arquivos
 * public/cliente/visual-<segmento>.js (carregados sob demanda ao
 * abrir o produto). O build copia o three.module.min.js da
 * dependência para public/cliente/ (texto, carga preguiçosa).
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

/* O three.module.min.js importa ./three.core.min.js (build dividido
   das versões novas): os DOIS arquivos precisam ir para public/cliente/,
   senão o import() no navegador falha e o 3D nunca carrega. */
const threeFiles = ['three.module.min.js', 'three.core.min.js'];
if (threeFiles.every((f) => existsSync(path.join(root, 'node_modules', 'three', 'build', f)))) {
  for (const f of threeFiles) {
    await copyFile(path.join(root, 'node_modules', 'three', 'build', f), path.join(root, 'public', 'cliente', f));
    console.log(`${f} copiado para public/cliente/`);
  }
} else {
  console.error('three não instalado (npm install); modelo 3D ficaria sem biblioteca.');
  process.exit(1);
}
