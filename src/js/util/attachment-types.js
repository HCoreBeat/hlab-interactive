/**
 * Clasificación pura de adjuntos del chat (sin DOM): qué formatos se aceptan
 * en el selector de archivos y a qué clase (`image` | `video` | `text`)
 * pertenece cada archivo o cada adjunto devuelto por el servidor.
 */

export const ACCEPT = [
  'image/png,image/jpeg,image/webp,image/gif',
  'video/mp4,video/webm,video/quicktime,video/mpeg',
  '.txt,.md,.markdown,.mdx,.js,.mjs,.cjs,.jsx,.ts,.tsx,.html,.htm,.css,.scss,.less',
  '.json,.jsonc,.xml,.svg,.yml,.yaml,.toml,.ini,.csv,.log,.py,.cs,.java,.go,.rs,.mp4,.m4v,.webm,.mov,.mpg,.mpeg',
  '.sh,.ps1,.sql,.php,.rb,.vue,.svelte,.astro,.env,.gitignore,.dockerfile',
].join(',');

export const IMAGE_MIME_BY_EXTENSION = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
};

/** Vídeo: solo los contenedores que los proveedores con visión suelen aceptar. */
export const VIDEO_MIME_BY_EXTENSION = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mpg: 'video/mpeg', mpeg: 'video/mpeg',
};

/** Extensiones de texto del ACCEPT (sin las de vídeo, que van aparte). */
export const TEXT_EXTENSIONS = new Set(
  ACCEPT.split(',')
    .filter((item) => item.startsWith('.'))
    .map((item) => item.slice(1))
    .filter((ext) => !Object.hasOwn(VIDEO_MIME_BY_EXTENSION, ext)),
);

export const VIDEO_MIMES = new Set(Object.values(VIDEO_MIME_BY_EXTENSION));

export const TEXT_MIME_BY_EXTENSION = {
  js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', jsx: 'text/jsx',
  ts: 'text/typescript', tsx: 'text/typescript', html: 'text/html', htm: 'text/html',
  md: 'text/markdown', markdown: 'text/markdown', mdx: 'text/markdown',
  json: 'application/json', jsonc: 'application/json', xml: 'application/xml', svg: 'image/svg+xml',
};

export function extensionOf(file) {
  const name = typeof file === 'string' ? file : String(file?.name || '');
  return name.split(/[\\/]/).pop()?.split('.').pop()?.toLowerCase() || '';
}

export function isImageFile(file) {
  return /^image\/(png|jpe?g|webp|gif)$/i.test(file?.type || '')
    || Object.hasOwn(IMAGE_MIME_BY_EXTENSION, extensionOf(file));
}

export function isVideoFile(file) {
  return VIDEO_MIMES.has(String(file?.type || '').toLowerCase())
    || Object.hasOwn(VIDEO_MIME_BY_EXTENSION, extensionOf(file));
}

export function isTextFile(file) {
  return TEXT_EXTENSIONS.has(extensionOf(file));
}

/**
 * Clase de un adjunto a partir de su mime (o del prefijo de su data URL).
 * El servidor devuelve los archivos como `{data: base64, mime, source, name}`,
 * así que el mime manda sobre el contenido.
 */
export function kindForMime(mime, dataUrl = '') {
  const source = String(dataUrl || '');
  const dataMime = /^data:([^;,]+)/i.exec(source)?.[1] || '';
  const value = (String(mime || '') || dataMime).toLowerCase();
  if (value.startsWith('video/') || /^data:video\//i.test(source)) return 'video';
  if (value.startsWith('image/') || /^data:image\//i.test(source)) return 'image';
  return 'text';
}
