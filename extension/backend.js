"use strict";
/* How the page reaches SQLite in the browser extension: a worker that holds a
   copy of the file in memory. The file on disk is only ever read. */

const backend = (() => {
  const byId = (id) => document.getElementById(id);
  const worker = new Worker("worker.js", { type: "module" });
  const stopFlag = typeof SharedArrayBuffer === "undefined" ? null : new SharedArrayBuffer(4);
  if (stopFlag) worker.postMessage({ stopFlag });
  const waiting = new Map();
  let lastId = 0;
  let name = null;
  let unsaved = false;

  worker.onmessage = ({ data: { id, answer, error } }) => {
    const { resolve, reject } = waiting.get(id);
    waiting.delete(id);
    if (error) reject(new Error(error));
    else resolve(answer);
  };
  worker.onerror = () => {
    for (const { reject } of waiting.values()) reject(new Error("SQLite stopped working. Reload this page."));
    waiting.clear();
  };

  const ask = (action, request = {}) => new Promise((resolve, reject) => {
    const id = ++lastId;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, action, request });
  });

  /* The last file is remembered as a handle, so it can be opened again next time. */
  const lastFile = (mode, action) => new Promise((resolve) => {
    const request = indexedDB.open("console", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const done = action(request.result.transaction("files", mode).objectStore("files"));
      done.onsuccess = () => { request.result.close(); resolve(done.result ?? null); };
      done.onerror = () => { request.result.close(); resolve(null); };
    };
  });

  const note = document.createElement("p");
  note.className = "file-note";
  note.hidden = true;
  const saveButton = Object.assign(document.createElement("button"), { textContent: "Save a copy", hidden: true });

  function setUnsaved(value) {
    unsaved = value;
    if (value) saveButton.hidden = false;
    document.body.classList.toggle("unsaved", value);
  }

  const mayLeave = () => !unsaved || confirm("Open another file? Your changes are not saved yet.");

  async function load(file, handle = null) {
    const { usesWal } = await ask("open", { file });
    name = file.name;
    saveButton.hidden = true;
    setUnsaved(false);
    note.hidden = !usesWal;
    note.textContent = "If another program has this file open, its newest changes may be missing here. Close that program, then open the file again.";
    if (handle) await lastFile("readwrite", (store) => store.put(handle, "last"));
    return name;
  }

  async function save() {
    const url = URL.createObjectURL(await ask("save"));
    const link = Object.assign(document.createElement("a"), { href: url, download: name.replace(/(\.[^.]*)?$/, (end) => ` copy${end || ".db"}`) });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    setUnsaved(false);
  }

  document.body.classList.add("extension");
  byId("path").readOnly = true;
  byId("path").placeholder = "No file open. Drop a SQLite file here, or open one.";
  byId("open-form").querySelector("[type=submit]").hidden = true;
  byId("browse").textContent = "Open file…";
  byId("browse").after(saveButton);
  byId("write-label").title = "Changes are made to a copy in memory. Your file stays as it is until you save a copy over it.";
  document.querySelector("header").after(note);
  saveButton.onclick = () => save().catch(showProblem);
  addEventListener("beforeunload", (event) => { if (unsaved) event.preventDefault(); });
  addEventListener("dragover", (event) => event.preventDefault());
  addEventListener("drop", async (event) => {
    event.preventDefault();
    const item = [...event.dataTransfer.items].find((entry) => entry.kind === "file");
    if (!item || !mayLeave()) return;
    const file = item.getAsFile();
    const handle = await item.getAsFileSystemHandle?.();
    try {
      setWrite(false);
      await openFile(await load(file, handle));
    } catch (error) { showProblem(error); }
  });

  return {
    async pick() {
      if (!mayLeave()) return "";
      let handle;
      try {
        [handle] = await showOpenFilePicker({ id: "database" });
      } catch (error) {
        if (error.name === "AbortError") return "";
        throw error;
      }
      return load(await handle.getFile(), handle);
    },
    async schema() {
      return { path: name, name, tables: await ask("schema") };
    },
    async run({ path, sql, write, cursor }) {
      const { results, changed } = await ask("run", { sql, write, cursor });
      if (changed) setUnsaved(true);
      return results;
    },
    async cancel() {
      if (!stopFlag) throw new Error("This browser can't cancel a query. It stops by itself after 60 seconds.");
      Atomics.store(new Int32Array(stopFlag), 0, 1);
    },
    async exportCsv(path, sql) {
      if (path !== name) throw new Error(`open ${path} again first.`);
      return ask("exportCsv", { sql });
    },
    async start() {
      const handle = await lastFile("readonly", (store) => store.get("last"));
      if (!handle) return null;
      const options = { mode: "read" };
      const reopen = async () => load(await handle.getFile(), handle);
      try {
        if (await handle.queryPermission(options) === "granted") return await reopen();
      } catch { return null; } // moved or deleted since last time
      const button = Object.assign(document.createElement("button"), { textContent: `Open ${handle.name} again` });
      button.onclick = async () => {
        try {
          if (await handle.requestPermission(options) === "granted") await openFile(await reopen());
        } catch (error) {
          showProblem(error.name === "NotFoundError" ? new Error(`${handle.name} was moved or deleted.`) : error);
        }
      };
      const hint = document.createElement("p");
      hint.className = "hint";
      hint.append(button);
      byId("tables").replaceChildren(hint);
      return null;
    },
  };
})();
