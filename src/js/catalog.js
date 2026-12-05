/**
 * Catalog loading helpers shared by models and agents.
 *
 * opencode 2.4.x answers /api/info before its catalogs are complete: the model
 * list first arrives without the internal `opencode` provider, and the agent
 * list first contains only the built-ins. Both fill in a few seconds later.
 */

export const CATALOG_RETRY_DELAYS = [500, 1000, 2000, 4000, 8000];

/** Keeps the newest copy of each entry while merging partial catalogs. */
export function mergeCatalog(current, incoming) {
  const byKey = new Map();
  for (const item of [...current, ...incoming]) {
    const key = `${item.providerID || ''}:${item.id || item.modelID || item.name || ''}`;
    byKey.set(key, item);
  }
  return [...byKey.values()];
}

/**
 * Polls `path` until the catalog stops growing, merging every partial result.
 *
 * `request`, `isCurrent`, `apply`, `delays` and `wait` are injected so the
 * behaviour can be tested without a running server.
 */
export async function pollCatalog({
  path,
  label,
  request,
  isCurrent = () => true,
  apply = () => {},
  delays = CATALOG_RETRY_DELAYS,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  let merged = [];
  let previousSize = -1;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    const delay = delays[attempt - 1];
    if (delay) await wait(delay);
    if (!isCurrent()) return merged;

    let result;
    try {
      result = await request(path);
    } catch (error) {
      if (attempt === delays.length) console.warn(`[${label}] No se pudo cargar el catálogo:`, error.message);
      continue;
    }
    if (!isCurrent()) return merged;
    if (!result.ok) {
      if (attempt === delays.length) console.warn(`[${label}] No se pudo cargar el catálogo:`, result.error);
      continue;
    }

    const list = Array.isArray(result.data)
      ? result.data
      : (Array.isArray(result.data?.data) ? result.data.data : null);
    if (!list) {
      console.warn(`[${label}] OpenCode devolvió un formato de catálogo inesperado.`);
      return merged;
    }
    merged = mergeCatalog(merged, list);
    apply(merged);
    if (list.length === previousSize) return merged;
    previousSize = list.length;
  }
  return merged;
}
