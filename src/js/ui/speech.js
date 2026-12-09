'use strict';

/**
 * Kokoro playback. The model runs in Electron's main process; only generated
 * PCM crosses the isolated preload bridge.
 */

const DEFAULT_VOICE_ID = 'ef_dora';
const VOICE_LANGUAGES = Object.freeze({
  af: 'en-us',
  am: 'en-us',
  bf: 'en-gb',
  bm: 'en-gb',
  ef: 'es',
  em: 'es',
  ff: 'fr-fr',
  hf: 'hi',
  hm: 'hi',
  if: 'it',
  im: 'it',
  jf: 'ja',
  jm: 'ja',
  pf: 'pt-br',
  pm: 'pt-br',
  zf: 'cmn',
  zm: 'cmn',
});
const LANGUAGE_NAMES = Object.freeze({
  'en-us': 'English (US)',
  'en-gb': 'English (UK)',
  es: 'Español',
  'fr-fr': 'Français',
  hi: 'हिन्दी',
  it: 'Italiano',
  ja: '日本語',
  'pt-br': 'Português (Brasil)',
  cmn: '中文',
});
const DEFAULT_VOICE = Object.freeze({
  id: DEFAULT_VOICE_ID,
  name: 'Dora',
  lang: 'es',
  language: 'Español',
  gender: 'Femenina',
  label: 'Español · Dora (femenina)',
});

let availableVoices = [DEFAULT_VOICE];
let audioContext = null;

/** Convierte Markdown/código en texto que suene bien al leerse. */
export function cleanSpeechText(text) {
  let value = String(text || '');
  value = value.replace(/```[\s\S]*?```/g, ' [fragmento de código] ');
  value = value.replace(/`([^`]+)`/g, '$1');
  value = value.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  value = value.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  value = value.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  value = value.replace(/^\s{0,3}[-*+]\s+/gm, '');
  value = value.replace(/^\s{0,3}>\s+/gm, '');
  value = value.replace(/(\*\*|__|\*|_|~~)/g, '');
  value = value.replace(/\|/g, ' ');
  value = value.replace(/\b(https?:\/\/\S+)/g, ' enlace ');
  value = value.replace(/[<>/{}[\]]/g, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  return value;
}

/** Parte el texto en frases de tamaño seguro para el motor de voz. */
export function speechChunks(text, maxLength = 180) {
  const clean = cleanSpeechText(text);
  if (!clean) return [];
  const pieces = clean.match(/[^.!?。！？\n]+[.!?。！？]?/g) || [clean];
  const chunks = [];
  let current = '';
  const push = () => {
    const value = current.trim();
    if (value) chunks.push(value);
    current = '';
  };
  for (const piece of pieces) {
    let sentence = piece.trim();
    while (sentence.length > maxLength) {
      const cut = sentence.lastIndexOf(',', maxLength);
      const point = cut > maxLength / 2 ? cut : sentence.lastIndexOf(' ', maxLength);
      if (point <= 0) break;
      current += `${sentence.slice(0, point + 1).trim()} `;
      push();
      sentence = sentence.slice(point + 1).trim();
    }
    if ((`${current} ${sentence}`).trim().length > maxLength) push();
    current += `${sentence} `;
  }
  push();
  return chunks;
}

export function speechVoices() {
  return availableVoices.slice();
}

export async function loadSpeechVoices() {
  const voices = await window.oc.speech.voices();
  if (!Array.isArray(voices) || !voices.some((voice) => voice.id === DEFAULT_VOICE_ID)) {
    throw new Error('No se encontró la voz española predeterminada de Kokoro.');
  }
  availableVoices = voices;
  return speechVoices();
}

function voiceFromId(id) {
  const lang = VOICE_LANGUAGES[id.slice(0, 2)];
  if (!lang) return null;
  const name = id.slice(3).replace(/(?:^|_)([a-z])/g, (_match, letter) => ` ${letter.toUpperCase()}`).trim()
    || id.toUpperCase();
  const gender = id[1] === 'f' ? 'Femenina' : 'Masculina';
  return {
    id,
    name,
    lang,
    language: LANGUAGE_NAMES[lang],
    gender,
    label: `${LANGUAGE_NAMES[lang]} · ${name} (${gender.toLowerCase()})`,
  };
}

export function pickVoice(lang = 'es', voiceId = '') {
  if (voiceId) {
    const selected = availableVoices.find((voice) => voice.id === voiceId);
    if (selected) return selected;
    const known = voiceFromId(voiceId);
    if (known) return known;
  }
  const wanted = String(lang || '').toLowerCase().split(/[-_]/)[0];
  return availableVoices.find((voice) => voice.lang === wanted)
    || availableVoices.find((voice) => voice.id === DEFAULT_VOICE_ID)
    || DEFAULT_VOICE;
}

function getAudioContext() {
  if (!audioContext || audioContext.state === 'closed') {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) throw new Error('La reproducción de audio no está disponible en este sistema.');
    audioContext = new Context();
  }
  return audioContext;
}

/**
 * Generates and plays each chunk in sequence. Returns a controller immediately
 * so callers can stop playback even while the first inference is running.
 */
export function speakText(text, options = {}) {
  const {
    lang = 'es',
    voiceURI = '',
    rate = 1.02,
    onStart,
    onEnd,
    onError,
    onProgress,
  } = options;
  const chunks = speechChunks(text);
  if (chunks.length === 0 || !window.oc?.speech?.generate) return null;

  const voice = pickVoice(lang, voiceURI);
  let index = 0;
  let cancelled = false;
  let source = null;
  let timer = null;
  let token = 0;
  let context;

  const cancel = () => {
    cancelled = true;
    token += 1;
    clearTimeout(timer);
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* ya terminó */ }
      source = null;
    }
  };

  const fail = (error) => {
    if (cancelled) return;
    cancelled = true;
    token += 1;
    clearTimeout(timer);
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* ya terminó */ }
      source = null;
    }
    onError?.(error);
    onEnd?.();
  };

  const playNext = async () => {
    if (cancelled || index >= chunks.length) {
      if (!cancelled) onEnd?.();
      return;
    }

    const currentToken = token;
    const chunkIndex = index++;
    onProgress?.(chunkIndex + 1, chunks.length);

    try {
      const result = await window.oc.speech.generate(chunks[chunkIndex], voice.id, rate);
      if (cancelled || token !== currentToken) return;
      if (!(result?.audio instanceof Float32Array) || result.audio.length === 0) {
        throw new Error('Kokoro devolvió audio vacío.');
      }

      const buffer = context.createBuffer(1, result.audio.length, result.sampleRate);
      buffer.copyToChannel(result.audio, 0);
      source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => {
        source = null;
        if (cancelled || token !== currentToken) return;
        timer = setTimeout(() => { void playNext(); }, 110);
      };
      source.start();
    } catch (error) {
      if (cancelled || token !== currentToken) return;
      fail(error);
    }
  };

  try {
    context = getAudioContext();
    void context.resume().catch(fail);
  } catch (error) {
    queueMicrotask(() => fail(error));
    return { cancel, chunks: chunks.length };
  }

  onStart?.();
  void playNext();
  return { cancel, chunks: chunks.length };
}
