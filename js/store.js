// Plans are kept only on this device (IndexedDB). Nothing is sent anywhere.
const DB = "planstudio", STORE = "projects";
let dbp = null;

function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode), s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => res(out && "result" in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}
export const all = () => tx("readonly", (s) => s.getAll());
export const get = (id) => tx("readonly", (s) => s.get(id));
export const put = (p) => tx("readwrite", (s) => s.put(p));
export const del = (id) => tx("readwrite", (s) => s.delete(id));

/** Ask the browser not to clear our storage when space runs low. */
export async function persist() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (e) { /* not supported */ }
  return false;
}
