'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MODEL_DIRECTORY = 'Kokoro-82M-v1.0-ONNX';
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
const VOICE_DIMENSIONS = 256;
const VOICE_PREFIX_LENGTH = 2;

function voiceMetadata(id) {
  const prefix = id.slice(0, VOICE_PREFIX_LENGTH);
  const lang = VOICE_LANGUAGES[prefix];
  if (!lang) throw new Error(`El modelo contiene una voz sin idioma compatible: ${id}`);

  const name = id.slice(3).replace(/(?:^|_)([a-z])/g, (_match, letter) => ` ${letter.toUpperCase()}`).trim()
    || id.toUpperCase();
  const gender = prefix[1] === 'f' ? 'Femenina' : 'Masculina';
  const language = LANGUAGE_NAMES[lang];
  return {
    id,
    name,
    lang,
    language,
    gender,
    label: `${language} · ${name} (${gender.toLowerCase()})`,
  };
}

class KokoroSpeech {
  constructor({ app }) {
    this.modelDirectory = app.isPackaged
      ? path.join(process.resourcesPath, 'model', MODEL_DIRECTORY)
      : path.join(app.getAppPath(), 'model', MODEL_DIRECTORY);
    this.modelPath = path.join(this.modelDirectory, 'onnx', 'model.onnx');
    this.voicesDirectory = path.join(this.modelDirectory, 'voices');
    this.loading = null;
    this.runtime = null;
  }

  voices() {
    if (!fs.existsSync(this.voicesDirectory)) {
      throw new Error(`No se encontró la carpeta de voces de Kokoro: ${this.voicesDirectory}`);
    }

    return fs.readdirSync(this.voicesDirectory)
      .filter((file) => file.endsWith('.bin'))
      .map((file) => voiceMetadata(path.basename(file, '.bin')))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  async generate({ text, voice, speed }) {
    const selected = this.voices().find((item) => item.id === voice);
    if (!selected) throw new Error(`La voz de Kokoro no está disponible: ${voice}`);
    if (typeof text !== 'string' || !text.trim() || text.length > 3000) {
      throw new Error('El texto para voz no es válido.');
    }
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) {
      throw new Error('La velocidad de voz debe estar entre 0.5 y 2.');
    }

    const runtime = await this.#getRuntime();
    const [audio, sampleRate] = await runtime.kokoro.create(text, {
      voice: selected.id,
      lang: selected.lang,
      speed,
    });
    if (!(audio instanceof Float32Array) || audio.length === 0 || sampleRate !== 24000) {
      throw new Error('Kokoro devolvió audio vacío o con un formato inesperado.');
    }
    return { audio, sampleRate };
  }

  async #getRuntime() {
    if (this.runtime) return this.runtime;
    if (!this.loading) {
      this.loading = this.#loadRuntime().then((runtime) => {
        this.runtime = runtime;
        return runtime;
      }).catch((error) => {
        this.loading = null;
        throw error;
      });
    }
    return this.loading;
  }

  async #loadRuntime() {
    const tokenizerPath = path.join(this.modelDirectory, 'tokenizer.json');
    for (const [label, file] of [['modelo ONNX', this.modelPath], ['tokenizador', tokenizerPath]]) {
      if (!fs.existsSync(file)) {
        throw new Error(`No se encontró el ${label} local de Kokoro: ${file}`);
      }
    }

    const [{ Kokoro }, { createWebBackend }] = await Promise.all([
      import('@pipedog/kokoro'),
      import('@pipedog/onnx'),
    ]);
    const tokenizer = JSON.parse(fs.readFileSync(tokenizerPath, 'utf8'));
    const vocab = tokenizer?.model?.vocab;
    if (!vocab || typeof vocab !== 'object' || Array.isArray(vocab)) {
      throw new Error('El tokenizer.json de Kokoro no contiene un vocabulario válido.');
    }

    const voiceFiles = this.voices();
    if (voiceFiles.length === 0) throw new Error('No hay voces Kokoro instaladas.');
    const voiceStyles = new Map();
    for (const voice of voiceFiles) {
      const file = path.join(this.voicesDirectory, `${voice.id}.bin`);
      const bytes = fs.readFileSync(file);
      const bytesPerRow = Float32Array.BYTES_PER_ELEMENT * VOICE_DIMENSIONS;
      const rows = bytes.byteLength / bytesPerRow;
      if (!Number.isInteger(rows) || rows < 510) {
        throw new Error(`El archivo de voz de Kokoro está incompleto o dañado: ${file}`);
      }
      const data = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      voiceStyles.set(voice.id, { data, shape: [rows, 1, VOICE_DIMENSIONS] });
    }

    const backend = await createWebBackend();
    const session = await backend.createSession(this.modelPath, {
      forceCpu: true,
      executionMode: 'sequential',
    });
    return {
      kokoro: new Kokoro(session, voiceStyles, { vocab }),
      session,
    };
  }

  async dispose() {
    const runtime = this.runtime || (this.loading ? await this.loading : null);
    this.runtime = null;
    this.loading = null;
    if (runtime?.session) await runtime.session.dispose();
  }
}

module.exports = { KokoroSpeech, voiceMetadata };
