'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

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
    this.voiceList = null;
    this.worker = null;
    this.requestId = 0;
    this.pending = new Map();
  }

  voices() {
    if (this.voiceList) return this.voiceList.slice();
    if (!fs.existsSync(this.voicesDirectory)) {
      throw new Error(`No se encontró la carpeta de voces de Kokoro: ${this.voicesDirectory}`);
    }

    this.voiceList = fs.readdirSync(this.voicesDirectory)
      .filter((file) => file.endsWith('.bin'))
      .map((file) => voiceMetadata(path.basename(file, '.bin')))
      .sort((a, b) => a.label.localeCompare(b.label));
    return this.voiceList.slice();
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

    const result = await this.#request({ text, voice: selected.id, lang: selected.lang, speed });
    if (!(result.audio instanceof Float32Array) || result.audio.length === 0 || result.sampleRate !== 24000) {
      throw new Error('Kokoro devolvió audio vacío o con un formato inesperado.');
    }
    return result;
  }

  #getWorker() {
    if (this.worker) return this.worker;
    const worker = new Worker(path.join(__dirname, 'kokoro-speech-worker.js'), {
      workerData: { modelDirectory: this.modelDirectory },
    });
    worker.on('message', (message) => this.#onMessage(message));
    worker.on('error', (error) => this.#failWorker(worker, error));
    worker.on('exit', (code) => {
      if (this.worker === worker && code !== 0) {
        this.#failWorker(worker, new Error(`El worker de Kokoro terminó inesperadamente (código ${code}).`));
      } else if (this.worker === worker) {
        this.worker = null;
        this.#rejectPending(new Error('El worker de Kokoro se cerró antes de completar la solicitud.'));
      }
    });
    this.worker = worker;
    return worker;
  }

  #request(request) {
    const worker = this.#getWorker();
    const id = ++this.requestId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ id, ...request });
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  #onMessage(message) {
    const pending = this.pending.get(message?.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (!message.ok) {
      pending.reject(new Error(message.error || 'Falló la síntesis de Kokoro.'));
      return;
    }
    pending.resolve({
      audio: new Float32Array(message.audio),
      sampleRate: message.sampleRate,
    });
  }

  #rejectPending(error) {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  #failWorker(worker, error) {
    if (this.worker !== worker) return;
    this.worker = null;
    this.#rejectPending(error);
    void worker.terminate();
  }

  async dispose() {
    const worker = this.worker;
    this.worker = null;
    this.#rejectPending(new Error('El motor de voz se está cerrando.'));
    if (worker) await worker.terminate();
  }
}

module.exports = { KokoroSpeech, voiceMetadata };
