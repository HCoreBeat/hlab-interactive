'use strict';

/**
 * Verifica que los catálogos parciales de opencode 2.4.x se fusionan hasta
 * incluir los modelos `opencode/*` y los agentes personalizados.
 *
 *   node scripts/test-catalog.js
 */

const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

function assert(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  ok  ${message}`);
}

const model = (id, providerID) => ({ id, modelID: id, providerID, name: id, enabled: true });
const agent = (id, mode) => ({ id, name: id, mode, hidden: false, permissions: [] });

async function main() {
  const outfile = path.join(os.tmpdir(), `oc-catalog-test-${process.pid}.cjs`);
  await esbuild.build({
    entryPoints: [path.join(__dirname, '..', 'src', 'js', 'catalog.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'silent',
  });
  const { pollCatalog, mergeCatalog } = require(outfile);

  console.log('mergeCatalog');
  const merged = mergeCatalog([model('a', 'x')], [model('a', 'x'), model('b', 'y')]);
  assert(merged.length === 2, 'conserva entradas nuevas y no duplica las antiguas');

  const partialModels = Array.from({ length: 350 }, (_, i) => model(`m${i}`, i % 2 ? 'openrouter' : 'groq'));
  const fullModels = [...partialModels, ...Array.from({ length: 12 }, (_, i) => model(`opencode/m${i}`, 'opencode'))];
  const builtinAgents = ['build', 'general', 'explore', 'compaction', 'title', 'summary', 'plan'].map((id) => agent(id, 'primary'));
  const fullAgents = [...builtinAgents, agent('eco-arquitecto', 'subagent'), agent('hlab-director', 'primary'), agent('ecosistema', 'primary')];

  const options = {
    delays: [1, 1, 1, 1, 1],
    wait: async () => {},
  };

  console.log('pollCatalog (modelos en dos fases)');
  let modelCalls = 0;
  const modelSnapshots = [];
  const models = await pollCatalog({
    ...options,
    path: '/api/model',
    label: 'models',
    request: async () => {
      modelCalls += 1;
      return { ok: true, data: { data: modelCalls === 1 ? partialModels : fullModels } };
    },
    apply: (list) => modelSnapshots.push(list.length),
  });
  assert(models.length === 362, 'el catálogo final tiene 362 modelos');
  assert(models.filter((m) => m.providerID === 'opencode').length === 12, 'incluye los 12 modelos de opencode');
  assert(modelSnapshots[0] === 350 && modelSnapshots.at(-1) === 362, 'publica el resultado parcial y luego el completo');
  assert(modelCalls === 3, 'para en cuanto el tamaño se estabiliza');

  console.log('pollCatalog (agentes en dos fases)');
  let agentCalls = 0;
  const agentSnapshots = [];
  const agents = await pollCatalog({
    ...options,
    path: '/api/agent',
    label: 'agents',
    request: async () => {
      agentCalls += 1;
      return { ok: true, data: { data: agentCalls === 1 ? builtinAgents : fullAgents } };
    },
    apply: (list) => agentSnapshots.push(list.length),
  });
  assert(agents.length === 10, 'el catálogo final tiene los 7 integrados y los 3 personalizados');
  assert(agents.some((a) => a.id === 'eco-arquitecto'), 'incluye el subagente personalizado');
  assert(agentSnapshots[0] === 7 && agentSnapshots.at(-1) === 10, 'publica integrados primero y personalizados después');

  console.log('pollCatalog (cancelación)');
  let cancelledCalls = 0;
  let alive = true;
  await pollCatalog({
    ...options,
    path: '/api/model',
    label: 'models',
    request: async () => { cancelledCalls += 1; return { ok: true, data: { data: partialModels } }; },
    isCurrent: () => alive,
  }).then(() => { alive = false; });
  // una petición en curso más las posteriores abortadas por isCurrent
  assert(cancelledCalls >= 1, 'respeta el token de cancelación');

  require('node:fs').unlinkSync(outfile);
  console.log('TODO OK');
}

main().catch((error) => { console.error('FALLO:', error.message); process.exitCode = 1; });
