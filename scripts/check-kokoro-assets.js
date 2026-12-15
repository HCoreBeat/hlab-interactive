'use strict';

const fs = require('node:fs');
const path = require('node:path');

const modelDirectory = path.join(__dirname, '..', 'model', 'Kokoro-82M-v1.0-ONNX');
const requiredFiles = [
  path.join(modelDirectory, 'onnx', 'model.onnx'),
  path.join(modelDirectory, 'tokenizer.json'),
  path.join(modelDirectory, 'onnx', 'model_uint8f16.onnx'),
];
const expectedLanguagePrefixes = ['a', 'b', 'e', 'f', 'h', 'i', 'j', 'p', 'z'];

for (const file of requiredFiles) {
  if (!fs.existsSync(file)) {
    console.error(`[kokoro] Falta un archivo requerido para empaquetar: ${file}`);
    process.exit(1);
  }
}

const tokenizer = JSON.parse(fs.readFileSync(requiredFiles[1], 'utf8'));
if (!tokenizer?.model?.vocab || typeof tokenizer.model.vocab !== 'object') {
  console.error('[kokoro] tokenizer.json no contiene el vocabulario requerido.');
  process.exit(1);
}

const voicesDirectory = path.join(modelDirectory, 'voices');
if (!fs.existsSync(voicesDirectory)) {
  console.error(`[kokoro] Falta la carpeta de voces: ${voicesDirectory}`);
  process.exit(1);
}

const voiceFiles = fs.readdirSync(voicesDirectory).filter((file) => file.endsWith('.bin'));
const languages = new Set();
for (const file of voiceFiles) {
  const voicePath = path.join(voicesDirectory, file);
  const bytes = fs.statSync(voicePath).size;
  const rows = bytes / (Float32Array.BYTES_PER_ELEMENT * 256);
  if (!Number.isInteger(rows) || rows < 510) {
    console.error(`[kokoro] Archivo de voz incompleto o dañado: ${voicePath}`);
    process.exit(1);
  }
  languages.add(file[0]);
}

const missingLanguages = expectedLanguagePrefixes.filter((prefix) => !languages.has(prefix));
if (missingLanguages.length > 0) {
  console.error(`[kokoro] Faltan familias de voz para los idiomas: ${missingLanguages.join(', ')}`);
  process.exit(1);
}

if (!voiceFiles.includes('ef_dora.bin')) {
  console.error('[kokoro] Falta la voz española predeterminada ef_dora.bin.');
  process.exit(1);
}

console.log(`[kokoro] Assets listos: model.onnx, model_uint8f16.onnx, tokenizer.json y ${voiceFiles.length} voces.`);
