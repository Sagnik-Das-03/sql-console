/* SQLite runs here, away from the page, so a slow query never freezes it. */
import { t as sqlite3InitModule } from "./sqlite/sqlite3.mjs";
import { createEngine } from "./engine.js";

// Files are held in memory, so SQLite's own browser storage isn't needed.
globalThis.sqlite3ApiConfig = { disable: { vfs: { opfs: true, "opfs-wl": true, "opfs-sahpool": true } } };

let stop = null; // shared with the page, because a busy worker can't receive messages
const ready = sqlite3InitModule().then((sqlite3) => createEngine(sqlite3, () => stop !== null && Atomics.load(stop, 0) === 1));

const actions = {
  open: async (engine, { file }) => engine.open(new Uint8Array(await file.arrayBuffer())),
  run: (engine, request) => engine.run(request),
  schema: (engine) => engine.schema(),
  exportCsv: (engine, { sql }) => new Blob([engine.exportCsv(sql)], { type: "text/csv" }),
  save: (engine) => new Blob([engine.save()], { type: "application/vnd.sqlite3" }),
};

let queue = Promise.resolve();
onmessage = ({ data: { id, action, request, stopFlag } }) => {
  if (stopFlag) { stop = new Int32Array(stopFlag); return; }
  queue = queue.then(async () => {
    try {
      const engine = await ready;
      if (stop) Atomics.store(stop, 0, 0);
      postMessage({ id, answer: await actions[action](engine, request) });
    } catch (error) {
      postMessage({ id, error: error.message || String(error) });
    }
  });
};
