'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { Kokoro } = require('@pipedog/kokoro');
const { createNativeBackend } = require('@pipedog/onnx');
const { voiceMetadata } = require('./kokoro-speech');

const MODEL_FILE = path.join(workerData.modelDirectory, 'onnx', 'model.onnx');
const TOKENIZER_FILE = path.join(workerData.modelDirectory, 'tokenizer.json');
const VOICES_DIRECTORY = path.join(workerData.modelDirectory, 'voices');
const VOICE_DIMENSIONS = 256;

let runtimePromise = null;
let queue = Promise.resolve();

async function loadRuntime() {
  for (const [label, file] of [['modelo ONNX', MODEL_FILE], ['tokenizador', TOKENIZER_FILE]]) {
    if (!fs.existsSync(file)) {
      throw new Error(`No se encontró el ${label} local de Kokoro: ${file}`);
    }
  }

  const tokenizer = JSON.parse(fs.readFileSync(TOKENIZER_FILE, 'utf8'));
  const vocab = tokenizer?.model?.vocab;
  if (!vocab || typeof vocab !== 'object' || Array.isArray(vocab)) {
    throw new Error('El tokenizer.json de Kokoro no contiene un vocabulario válido.');
  }

  const voiceFiles = fs.readdirSync(VOICES_DIRECTORY)
    .filter((file) => file.endsWith('.bin'))
    .map((file) => voiceMetadata(path.basename(file, '.bin')));
  if (voiceFiles.length === 0) throw new Error('No hay voces Kokoro instaladas.');
  const voiceStyles = new Map();
  for (const voice of voiceFiles) {
    const file = path.join(VOICES_DIRECTORY, `${voice.id}.bin`);
    const bytes = fs.readFileSync(file);
    const bytesPerRow = Float32Array.BYTES_PER_ELEMENT * VOICE_DIMENSIONS;
    const rows = bytes.byteLength / bytesPerRow;
    if (!Number.isInteger(rows) || rows < 510) {
      throw new Error(`El archivo de voz de Kokoro está incompleto o dañado: ${file}`);
    }
    const data = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    voiceStyles.set(voice.id, { data, shape: [rows, 1, VOICE_DIMENSIONS] });
  }

  const backend = await createNativeBackend();
  const session = await backend.createSession(MODEL_FILE, {
    forceCpu: true,
    executionMode: 'sequential',
  });
  return { kokoro: new Kokoro(session, voiceStyles, { vocab }), session };
}

function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = loadRuntime().catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

async function generate(request) {
  const { text, voice, lang, speed } = request;
  const runtime = await getRuntime();
  const [audio, sampleRate] = await runtime.kokoro.create(text, { voice, lang, speed });
  if (!(audio instanceof Float32Array) || audio.length === 0 || sampleRate !== 24000) {
    throw new Error('Kokoro devolvió audio vacío o con un formato inesperado.');
  }
  const transferable = audio.byteOffset === 0 && audio.byteLength === audio.buffer.byteLength
    ? audio
    : audio.slice();
  parentPort.postMessage({
    id: request.id,
    ok: true,
    audio: transferable.buffer,
    sampleRate,
  }, [transferable.buffer]);
}

parentPort.on('message', (request) => {
  queue = queue.then(async () => {
    try {
      await generate(request);
    } catch (error) {
      parentPort.postMessage({
        id: request.id,
        ok: false,
        error: error.message || 'Falló la síntesis de Kokoro.',
      });
    }
  });
});
