'use strict';

/**
 * Verifica la clasificación de adjuntos del chat, en especial los vídeos:
 * contenedores aceptados, precedencia sobre la clase de texto y derivación
 * de la clase desde los adjuntos que devuelve el servidor al recargar.
 *
 *   node scripts/test-attachments.js
 */

const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

function assert(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  ok  ${message}`);
}

async function main() {
  const outfile = path.join(os.tmpdir(), `oc-attachment-test-${process.pid}.cjs`);
  await esbuild.build({
    entryPoints: [path.join(__dirname, '..', 'src', 'js', 'util', 'attachment-types.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'silent',
  });
  const types = require(outfile);
  const { isImageFile, isVideoFile, isTextFile, kindForMime, ACCEPT } = types;

  console.log('isVideoFile');
  assert(isVideoFile({ name: 'clip.mp4', type: 'video/mp4' }), 'acepta mp4 por tipo');
  assert(isVideoFile({ name: 'clip.MP4', type: '' }), 'acepta mp4 por extensión (sin tipo)');
  assert(isVideoFile({ name: 'clip.webm', type: 'video/webm' }), 'acepta webm');
  assert(isVideoFile({ name: 'clip.mov', type: '' }), 'acepta mov por extensión');
  assert(isVideoFile({ name: 'clip.m4v', type: 'video/x-m4v' }), 'acepta m4v por extensión aunque el tipo varíe');
  assert(!isVideoFile({ name: 'clip.avi', type: 'video/x-msvideo' }), 'rechaza avi');
  assert(!isVideoFile({ name: 'foto.png', type: 'image/png' }), 'una imagen no es vídeo');
  assert(ACCEPT.includes('video/mp4') && ACCEPT.includes('.mp4'), 'el selector incluye vídeo');

  console.log('precedencia imagen/vídeo/texto');
  assert(isImageFile({ name: 'foto.png', type: 'image/png' }) && !isTextFile({ name: 'foto.png', type: 'image/png' }), 'png es imagen, no texto');
  assert(!isTextFile({ name: 'clip.mp4', type: 'video/mp4' }), 'mp4 no cuenta como texto');
  assert(isTextFile({ name: 'notas.md', type: 'text/markdown' }), 'md sigue siendo texto');
  assert(!isVideoFile({ name: 'notas.md', type: 'text/markdown' }), 'md no es vídeo');

  console.log('kindForMime (formas del servidor)');
  assert(kindForMime('video/mp4', '') === 'video', 'base64 del servidor con mime video/mp4 es vídeo');
  assert(kindForMime('', 'data:video/webm;base64,AAAA') === 'video', 'data URL de vídeo sin mime es vídeo');
  assert(kindForMime('image/png', 'data:image/png;base64,AAAA') === 'image', 'imagen sigue siendo imagen');
  assert(kindForMime('text/plain', 'data:text/plain;base64,AAAA') === 'text', 'texto sigue siendo texto');
  assert(kindForMime('video/quicktime', 'data:video/quicktime;base64,AAAA') === 'video', 'mov del servidor es vídeo');

  require('node:fs').unlinkSync(outfile);
  console.log('TODO OK');
}

main().catch((error) => { console.error('FALLO:', error.message); process.exitCode = 1; });
