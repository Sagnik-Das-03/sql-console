"use strict";
/* How the page reaches SQLite: through the local server (app.py). The browser
   extension has its own version of this file, extension/backend.js. */

const backend = (() => {
  const token = document.querySelector("meta[name=console-token]").content;

  async function call(url, body = {}) {
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Console-Token": token },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("The console is not running. Start it again, then reload this page.");
    }
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw new Error(typeof problem.detail === "string" ? problem.detail : `Request failed (${response.status}).`);
    }
    return response;
  }

  const post = async (url, body) => (await call(url, body)).json();

  return {
    pick: async () => (await post("/api/pick")).path,
    schema: (path) => post("/api/schema", { path }),
    // The server counts characters, JavaScript counts UTF-16 units.
    run: async ({ path, sql, write, cursor, runId }) => (await post("/api/run", {
      path, sql, write, run_id: runId, cursor: cursor === null ? null : [...sql.slice(0, cursor)].length,
    })).results,
    cancel: (runId) => post(`/api/cancel/${runId}`),
    exportCsv: async (path, sql) => (await call("/api/export", { path, sql })).blob(),
    start: async (recent) => decodeURIComponent(location.hash.slice(1)) || recent,
  };
})();
