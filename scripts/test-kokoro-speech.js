'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { KokoroSpeech } = require('../electron/kokoro-speech');

const root = path.resolve(__dirname, '..');
const speech = new KokoroSpeech({
  app: {
    isPackaged: false,
    getAppPath: () => root,
  },
});

async function main() {
  const voices = speech.voices();
  const examples = [
    ['af_heart', 'en-us', 'Hello, this is a voice test.'],
    ['bf_emma', 'en-gb', 'Hello, this is a voice test.'],
    ['ef_dora', 'es', 'Hola, esta es una prueba de voz.'],
    ['ff_siwis', 'fr-fr', 'Bonjour, ceci est un test vocal.'],
    ['hf_alpha', 'hi', 'नमस्ते, यह आवाज़ की जाँच है।'],
    ['if_sara', 'it', 'Ciao, questa è una prova vocale.'],
    ['jf_alpha', 'ja', 'こんにちは、音声テストです。'],
    ['pf_dora', 'pt-br', 'Olá, este é um teste de voz.'],
    ['zf_xiaobei', 'cmn', '你好，这是语音测试。'],
  ];
  for (const [voice, language] of examples) {
    assert.ok(voices.some((item) => item.id === voice && item.lang === language), `falta ${voice} (${language})`);
  }

  const modelDirectory = path.join(root, 'model', 'Kokoro-82M-v1.0-ONNX');
  const tokenizerData = JSON.parse(fs.readFileSync(path.join(modelDirectory, 'tokenizer.json'), 'utf8'));
  const { Tokenizer } = await import('@pipedog/kokoro');
  const tokenizer = new Tokenizer({ vocab: tokenizerData.model.vocab });
  for (const [voice, language, text] of examples) {
    const phonemes = await tokenizer.phonemize(text, language);
    assert.ok(tokenizer.tokenize(phonemes).length > 0, `fonemización vacía para ${voice}`);
  }

  let eventLoopTicks = 0;
  const heartbeat = setInterval(() => { eventLoopTicks += 1; }, 25);
  let result;
  try {
    result = await speech.generate({
      text: 'Hola, esta es una prueba de voz en español.',
      voice: 'ef_dora',
      speed: 1,
    });
  } finally {
    clearInterval(heartbeat);
  }
  assert.ok(eventLoopTicks >= 2, 'la síntesis bloqueó el hilo principal');
  assert.equal(result.sampleRate, 24000);
  assert.ok(result.audio.length > 24000);
  assert.ok(result.audio.some((sample) => Number.isFinite(sample) && sample !== 0));
  console.log(`[speech] Fonemización en ${examples.length} combinaciones y ${result.audio.length} muestras en español.`);
}

main()
  .catch((error) => {
    console.error(`[speech] ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await speech.dispose();
  });
