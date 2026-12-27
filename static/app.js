"use strict";

const $ = (id) => document.getElementById(id);
const token = document.querySelector("meta[name=console-token]").content;
const isMac = navigator.platform.startsWith("Mac");

let openPath = null;
let runId = null;

/* ---------- helpers ---------- */

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
}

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
const quoteName = (name) => /^[A-Za-z_]\w*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`;
const codePoints = (text) => [...text].length;
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/* ---------- editor ---------- */

const editor = CodeMirror($("editor"), {
  mode: "text/x-sqlite",
  lineNumbers: true,
  matchBrackets: true,
  autoCloseBrackets: true,
  indentUnit: 2,
  extraKeys: {
    "Ctrl-Space": "autocomplete",
    [isMac ? "Cmd-Enter" : "Ctrl-Enter"]: () => run(false),
    [isMac ? "Shift-Cmd-Enter" : "Shift-Ctrl-Enter"]: () => run(true),
    Tab: (cm) => cm.somethingSelected() ? cm.indentSelection("add") : cm.replaceSelection("  "),
    Esc: (cm) => cm.getInputField().blur(),
  },
  hintOptions: { completeSingle: false, tables: {} },
});
new ResizeObserver(() => editor.refresh()).observe($("editor"));
editor.on("change", () => { clearFailedLine(active); saveTabs(); });
editor.on("inputRead", (cm, change) => {
  if (/[\w.]$/.test(change.text.at(-1)) && !cm.state.completionActive) cm.showHint();
});

function clearFailedLine(tab) {
  if (tab.failedLine) tab.doc.removeLineClass(tab.failedLine, "background", "failed-line");
  tab.failedLine = null;
}

function insert(text) {
  editor.replaceSelection(text);
  editor.focus();
}

/* ---------- query tabs ---------- */

const EXAMPLE = "SELECT name, type\nFROM sqlite_master\nORDER BY type, name;\n";
const tabs = [];
let active = null;

function addTab(sql = "", name = null) {
  if (!name) {
    let number = 1;
    while (tabs.some((tab) => tab.name === `Query ${number}`)) number++;
    name = `Query ${number}`;
  }
  const view = el("div", { className: "view" }, el("p", { className: "hint",
    textContent: "Results appear here. Press Ctrl+Space in the editor to complete table and column names." }));
  const tab = { name, view, doc: CodeMirror.Doc(sql, "text/x-sqlite"), failedLine: null };
  tabs.push(tab);
  return tab;
}

function selectTab(tab) {
  active = tab;
  editor.swapDoc(tab.doc);
  $("results").replaceChildren(tab.view);
  saveTabs();
  showTabs();
  editor.focus();
}

function closeTab(tab) {
  if (tab.doc.getValue().trim() && !confirm(`Close "${tab.name}" and discard its query?`)) return;
  const index = tabs.indexOf(tab);
  tabs.splice(index, 1);
  if (!tabs.length) addTab();
  if (tab === active) selectTab(tabs[Math.min(index, tabs.length - 1)]);
  else { saveTabs(); showTabs(); }
}

function renameTab(tab) {
  const name = prompt("Name this query", tab.name)?.trim();
  if (name) { tab.name = name; saveTabs(); showTabs(); }
}

function saveTabs() {
  save("tabs", { active: tabs.indexOf(active), list: tabs.map((tab) => ({ name: tab.name, sql: tab.doc.getValue() })) });
}

function showTabs() {
  $("query-tabs").replaceChildren(...tabs.map((tab) => {
    const pick = el("button", { textContent: tab.name, title: "Double-click to rename" });
    pick.setAttribute("aria-pressed", tab === active);
    pick.onclick = () => { if (tab !== active) selectTab(tab); };
    pick.ondblclick = () => renameTab(tab);
    const close = el("button", { className: "close", textContent: "×", title: `Close ${tab.name}` });
    close.onclick = () => closeTab(tab);
    return el("div", { className: `query-tab${tab === active ? " active" : ""}` }, pick, close);
  }), Object.assign(el("button", { id: "new-tab", textContent: "+ New query" }), { onclick: () => selectTab(addTab()) }));
}

/* ---------- opening files ---------- */

async function openFile(path) {
  try {
    const file = await post("/api/schema", { path });
    if (file.path !== openPath) setWrite(false);
    openPath = file.path;
    $("path").value = file.path;
    document.title = `${file.name} · SQL console`;
    save("recent", [file.path, ...load("recent", []).filter((p) => p !== file.path)].slice(0, 10));
    showRecent();
    showTables(file.tables);
    $("status").textContent = "";
  } catch (error) {
    $("status").textContent = "";
    showProblem(error);
  }
}

function showRecent() {
  $("recent").replaceChildren(...load("recent", []).map((path) => el("option", { value: path })));
}

function showTables(tables) {
  const names = Object.fromEntries(tables.map((t) => [t.name, t.columns.map((c) => c.name)]));
  editor.setOption("hintOptions", { completeSingle: false, tables: names });
  const wasOpen = new Set([...document.querySelectorAll("#tables details[open]")].map((d) => d.dataset.name));
  $("tables").replaceChildren(...tables.map((table) => {
    const look = el("button", { textContent: "View", title: "Show the first 100 rows" });
    look.onclick = (event) => {
      event.preventDefault();
      runSql(`SELECT * FROM ${quoteName(table.name)} LIMIT 100;`);
    };
    const summary = el("summary", { title: table.sql || "" }, el("span", { className: "name", textContent: table.name }));
    if (table.kind === "view") summary.append(el("span", { className: "kind", textContent: "view" }));
    summary.append(look);
    const details = el("details", { open: wasOpen.has(table.name) }, summary, ...table.columns.map((column) => {
      const button = el("button", { className: "column", title: "Insert into the query" },
        column.name, el("small", { textContent: `${column.type}${column.pk ? " key" : ""}` }));
      button.onclick = () => insert(quoteName(column.name));
      return button;
    }));
    details.dataset.name = table.name;
    return details;
  }));
  if (!tables.length) $("tables").append(el("p", { className: "hint", textContent: "This file has no tables yet." }));
}

function setWrite(on) {
  $("write").checked = on;
  document.body.classList.toggle("writing", on);
}

/* ---------- running ---------- */

function run(all) {
  if (!all && editor.somethingSelected()) {
    return runSql(editor.getSelection(), { firstLine: editor.getCursor("from").line });
  }
  const sql = editor.getValue();
  const cursor = all ? null : codePoints(sql.slice(0, editor.indexFromPos(editor.getCursor())));
  return runSql(sql, { cursor, firstLine: 0 });
}

async function runSql(sql, { cursor = null, firstLine = null } = {}) {
  if (runId) return;
  if (!openPath) return showProblem(new Error("Open a SQLite file first."));
  const path = openPath;
  const write = $("write").checked;
  const tab = active;
  runId = crypto.randomUUID();
  clearFailedLine(tab);
  setBusy(true);
  try {
    const { results } = await post("/api/run", { path, sql, write, cursor, run_id: runId });
    remember(results.map((r) => r.sql).join("\n"), path);
    showResults(results, path, tab);
    const failed = results.find((r) => r.error);
    if (failed && firstLine !== null) {
      tab.failedLine = tab.doc.addLineClass(firstLine + failed.line - 1, "background", "failed-line");
    }
    if (write && path === openPath) showTables((await post("/api/schema", { path })).tables);
  } catch (error) {
    showProblem(error, tab);
  } finally {
    runId = null;
    setBusy(false);
  }
}

function setBusy(busy) {
  $("run").disabled = $("run-all").disabled = busy;
  $("cancel").hidden = !busy;
  $("status").textContent = busy ? "Running…" : "";
}

/* ---------- results ---------- */

function showProblem(error, tab = active) {
  tab.view.replaceChildren(el("div", { className: "result" }, el("p", { className: "error", textContent: error.message })));
}

function showResults(results, path, tab) {
  tab.view.classList.toggle("only", results.length === 1);
  tab.view.replaceChildren(...results.map((result) => showResult(result, path)));
  if (tab === active) $("results").scrollTop = 0;
}

function describe(result) {
  const parts = [];
  if (result.columns) parts.push(result.truncated ? `First ${plural(result.rows.length, "row")}` : plural(result.rows.length, "row"));
  if (result.changed !== undefined) parts.push(`${plural(result.changed, "row")} changed`);
  if (!parts.length) parts.push(result.error ? "Failed" : "Done");
  return `${parts.join(", ")} · ${result.ms} ms`;
}

function showResult(result, path) {
  const head = el("div", { className: "result-head" },
    el("code", { textContent: result.sql.replace(/\s+/g, " "), title: result.sql }),
    el("span", { textContent: describe(result) }));
  const box = el("div", { className: "result" }, head);
  if (result.error) box.append(el("p", { className: "error", textContent: `Line ${result.line}: ${result.error}` }));
  if (result.columns) {
    const button = el("button", { textContent: "Export CSV", title: "Runs the query again and saves every row" });
    button.onclick = () => exportCsv(button, result.sql, path);
    const table = grid(result);
    if (canChart(result)) {
      const toggle = el("button", { textContent: "Chart" });
      let chart = null;
      toggle.onclick = () => {
        if (!chart) box.append(chart = chartView(result));
        else chart.hidden = !chart.hidden;
        table.hidden = !chart.hidden;
        toggle.textContent = chart.hidden ? "Chart" : "Table";
      };
      head.append(toggle);
    }
    head.append(button);
    box.append(table);
  }
  if (result.notice) box.append(el("p", { className: "notice", textContent: result.notice }));
  return box;
}

function showCell(value) {
  const cell = el("td", { textContent: label(value) });
  if (value === null) cell.className = "null";
  else if (typeof value === "number") cell.className = "number";
  else if (typeof value === "object") {
    cell.className = value.type;
    if (value.type === "blob") {
      cell.textContent = `binary, ${plural(value.size, "byte")}`;
      cell.dataset.full = value.text + (value.size > 256 ? "…" : "");
    }
  }
  return cell;
}

function compare(a, b) {
  if (a === null || b === null) return (a !== null) - (b !== null);
  const x = numeric(a), y = numeric(b);
  if (x !== null && y !== null) return x - y;
  if (x !== null || y !== null) return x !== null ? -1 : 1;
  return label(a).localeCompare(label(b));
}

function grid({ columns, rows, truncated }) {
  const body = el("tbody");
  let sorted = null, direction = 1;
  const fill = () => {
    const order = sorted === null ? rows : [...rows].sort((a, b) => direction * compare(a[sorted], b[sorted]));
    body.replaceChildren(...order.map((row, i) => el("tr", {},
      el("th", { className: "row-number", textContent: i + 1 }), ...row.map(showCell))));
  };
  const heads = columns.map((name, i) => {
    const button = el("button", { textContent: name, title: truncated ? "Sort the rows shown. Use ORDER BY to sort them all." : "Sort" });
    const head = el("th", {}, button);
    button.onclick = () => {
      // Each click moves on: ascending, descending, then the original order.
      if (sorted !== i) [sorted, direction] = [i, 1];
      else if (direction === 1) direction = -1;
      else sorted = null;
      heads.forEach((other) => other.removeAttribute("aria-sort"));
      if (sorted !== null) head.setAttribute("aria-sort", direction === 1 ? "ascending" : "descending");
      fill();
    };
    return head;
  });
  fill();
  body.onclick = (event) => {
    const cell = event.target.closest("td");
    if (!cell || String(getSelection())) return;
    $("cell").querySelector("pre").textContent = cell.dataset.full ?? cell.textContent;
    $("cell").showModal();
  };
  return el("div", { className: "grid" }, el("table", {},
    el("thead", {}, el("tr", {}, el("th", { className: "row-number" }), ...heads)), body));
}

async function exportCsv(button, sql, path) {
  button.disabled = true;
  try {
    const url = URL.createObjectURL(await (await call("/api/export", { path, sql })).blob());
    el("a", { href: url, download: "query.csv" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (error) {
    $("status").textContent = `Export failed: ${error.message}`;
  } finally {
    button.disabled = false;
  }
}

/* ---------- history ---------- */

function remember(sql, path) {
  const past = load("history", []).filter((h) => h.sql !== sql || h.path !== path);
  save("history", [{ sql, path, at: Date.now() }, ...past].slice(0, 100));
  showHistory();
}

function showHistory() {
  const past = load("history", []);
  $("history").replaceChildren(...past.map(({ sql, path, at }) => {
    const button = el("button", { className: "past", title: `${sql}\n\n${path}` },
      el("code", { textContent: sql.replace(/\s+/g, " ") }),
      el("small", { textContent: `${path.split(/[\\/]/).pop()} · ${new Date(at).toLocaleString()}` }));
    // Opens in its own tab, so whatever is being written is never lost.
    button.onclick = () => selectTab(addTab(sql));
    return button;
  }));
  if (!past.length) $("history").append(el("p", { className: "hint", textContent: "Queries you run are listed here." }));
}

function showTab(name) {
  for (const tab of ["tables", "history"]) {
    $(tab).hidden = tab !== name;
    $(`tab-${tab}`).setAttribute("aria-pressed", tab === name);
  }
}

/* ---------- wiring ---------- */

$("open-form").onsubmit = (event) => { event.preventDefault(); openFile($("path").value); };
$("browse").onclick = async () => {
  $("browse").disabled = true;
  try {
    const { path } = await post("/api/pick");
    if (path) await openFile(path);
  } catch (error) {
    showProblem(error);
  } finally {
    $("browse").disabled = false;
  }
};
$("write").onchange = () => setWrite($("write").checked);
$("run").onclick = () => run(false);
$("run-all").onclick = () => run(true);
$("cancel").onclick = () => runId && post(`/api/cancel/${runId}`).catch(showProblem);
$("tab-tables").onclick = () => showTab("tables");
$("tab-history").onclick = () => showTab("history");
$("copy-cell").onclick = () => navigator.clipboard.writeText($("cell").querySelector("pre").textContent);

const savedTabs = load("tabs", null);
if (savedTabs?.list?.length) savedTabs.list.forEach((tab) => addTab(tab.sql, tab.name));
else addTab(EXAMPLE);
selectTab(tabs[savedTabs?.active] ?? tabs[0]);

setWrite(false);
showRecent();
showHistory();
const startFile = decodeURIComponent(location.hash.slice(1)) || load("recent", [])[0];
if (startFile) openFile(startFile);
editor.focus();
