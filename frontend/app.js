const API = ""; // same origin; set to "http://localhost:5000" if served elsewhere
const PAGE = 50;
let current = null;
let offset = 0;

const $ = (id) => document.getElementById(id);

async function api(path) {
  const res = await fetch(API + path);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || data.message || res.statusText);
  return data;
}

async function checkHealth() {
  const el = $("status");
  try {
    await api("/api/health");
    el.textContent = "DB connected";
    el.className = "status ok";
  } catch (e) {
    el.textContent = "DB error";
    el.className = "status error";
    el.title = e.message;
  }
}

async function loadTables() {
  const list = $("tables");
  try {
    const tables = await api("/api/tables");
    list.innerHTML = "";
    for (const t of tables) {
      const li = document.createElement("li");
      li.textContent = t;
      li.onclick = () => selectTable(t, li);
      list.appendChild(li);
    }
  } catch (e) {
    list.textContent = e.message;
  }
}

function selectTable(name, li) {
  document.querySelectorAll("li.active").forEach((n) => n.classList.remove("active"));
  li.classList.add("active");
  current = name;
  offset = 0;
  loadRows();
}

async function loadRows() {
  const grid = $("grid");
  $("title").textContent = current;
  try {
    const d = await api(`/api/tables/${encodeURIComponent(current)}?limit=${PAGE}&offset=${offset}`);
    grid.innerHTML = "";
    const head = grid.createTHead().insertRow();
    for (const c of d.columns) {
      const th = document.createElement("th");
      th.textContent = c;
      head.appendChild(th);
    }
    const body = grid.createTBody();
    for (const r of d.rows) {
      const tr = body.insertRow();
      for (const c of d.columns) {
        const v = r[c];
        tr.insertCell().textContent = v === null ? "" : typeof v === "object" ? JSON.stringify(v) : v;
      }
    }
    const end = Math.min(offset + PAGE, d.total);
    $("range").textContent = d.total ? `${offset + 1}-${end} of ${d.total}` : "empty";
    $("prev").disabled = offset === 0;
    $("next").disabled = end >= d.total;
  } catch (e) {
    grid.innerHTML = "";
    $("range").textContent = e.message;
  }
}

$("prev").onclick = () => { offset = Math.max(0, offset - PAGE); loadRows(); };
$("next").onclick = () => { offset += PAGE; loadRows(); };

// ---- Material IDs ----
const dirty = new Map();
let mOffset = 0;
let materialsSaving = false;
let materialsLoad = 0;
const key = (v, n) => JSON.stringify([v, n]);

function showTab(id) {
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== id));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === id));
  if (id === "materials-view") loadCombos();
}
document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => showTab(t.dataset.tab)));

function makeInput(value, onInput) {
  const i = document.createElement("input");
  i.value = value;
  i.oninput = () => onInput(i.value);
  return i;
}

async function loadCombos() {
  if (materialsSaving) return;
  const load = ++materialsLoad;
  const grid = $("m-grid");
  const p = new URLSearchParams({ limit: PAGE, offset: mOffset, q: $("m-q").value, status: $("m-status").value });
  try {
    const d = await api("/api/materials/combos?" + p);
    if (load !== materialsLoad) return;
    grid.innerHTML = "";
    const head = grid.createTHead().insertRow();
    for (const c of ["Vendor Name", "Item Name", "Unit", "# Bids", "Material ID", "Keywords (comma separated)"]) {
      const th = document.createElement("th");
      th.textContent = c;
      head.appendChild(th);
    }
    const body = grid.createTBody();
    for (const r of d.rows) {
      const k = key(r.vendor, r.name);
      const edit = dirty.get(k) || {
        vendor: r.vendor,
        name: r.name,
        assigned: Boolean(r.mat_id),
        originalMatId: r.mat_id || r.name,
        mat_id: r.mat_id || r.name,
        originalKeywords: (r.keywords || []).join(", "),
        keywords: (r.keywords || []).join(", "),
        confirmed: false,
      };
      const tr = body.insertRow();
      tr.insertCell().textContent = r.vendor;
      tr.insertCell().textContent = r.name;
      tr.insertCell().textContent = r.unit || "";
      tr.insertCell().textContent = r.bid_count;
      const materialCell = tr.insertCell();
      const materialInput = makeInput(edit.mat_id, (value) => {
        edit.mat_id = value;
        sync();
      });
      materialInput.setAttribute("aria-label", `Material ID for ${r.name}, ${r.vendor}`);
      materialCell.appendChild(materialInput);
      const meta = document.createElement("div");
      meta.className = "material-meta";
      materialCell.appendChild(meta);
      const status = document.createElement("span");
      status.className = "material-status";
      meta.appendChild(status);
      if (!edit.assigned) {
        const label = document.createElement("label");
        label.className = "material-confirm";
        const confirm = document.createElement("input");
        confirm.type = "checkbox";
        confirm.checked = edit.confirmed;
        confirm.setAttribute("aria-label", `Confirm Material ID for ${r.name}, ${r.vendor}`);
        confirm.onchange = () => { edit.confirmed = confirm.checked; sync(); };
        label.append(confirm, document.createTextNode(" Confirm"));
        meta.appendChild(label);
      }
      const keywordInput = makeInput(edit.keywords, (value) => {
        edit.keywords = value;
        sync();
      });
      keywordInput.setAttribute("aria-label", `Keywords for ${r.name}, ${r.vendor}`);
      tr.insertCell().appendChild(keywordInput);
      function sync() {
        const materialChanged = edit.mat_id !== edit.originalMatId || edit.confirmed;
        const keywordsChanged = edit.keywords !== edit.originalKeywords;
        if (materialChanged || keywordsChanged) dirty.set(k, edit);
        else dirty.delete(k);
        tr.classList.toggle("dirty", materialChanged || keywordsChanged);
        const state = materialChanged ? "pending" : edit.assigned ? "saved" : "suggested";
        materialInput.classList.toggle("material-saved", state === "saved");
        status.className = `material-status ${state}`;
        status.textContent = state[0].toUpperCase() + state.slice(1);
      }
      sync();
    }
    const end = Math.min(mOffset + PAGE, d.total);
    $("m-range").textContent = d.total ? `${mOffset + 1}-${end} of ${d.total}` : "no results";
    $("m-prev").disabled = mOffset === 0;
    $("m-next").disabled = end >= d.total;
  } catch (e) {
    if (load === materialsLoad) $("m-msg").textContent = e.message;
  }
}

async function saveMaterials() {
  if (materialsSaving) return;
  const entries = [...dirty.entries()].filter(([, edit]) =>
    edit.assigned || edit.mat_id !== edit.originalMatId || edit.confirmed
  );
  const excluded = dirty.size - entries.length;
  if (!entries.length) {
    $("m-msg").textContent = excluded
      ? "Confirm or modify the suggested Material ID before saving its keywords."
      : "Nothing to update.";
    return;
  }
  if (entries.some(([, edit]) => !edit.mat_id.trim())) {
    $("m-msg").textContent = "Material IDs cannot be empty. Enter a value before updating.";
    return;
  }
  const items = entries.map(([, edit]) => ({
    vendor: edit.vendor,
    name: edit.name,
    mat_id: edit.mat_id,
    keywords: edit.keywords.split(",").map((value) => value.trim()).filter(Boolean),
  }));
  materialsSaving = true;
  materialsLoad++;
  const controls = [...$("materials-view").querySelectorAll("input, select, button")];
  const disabled = controls.map((control) => control.disabled);
  controls.forEach((control) => { control.disabled = true; });
  try {
    const res = await fetch(API + "/api/materials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || res.statusText);
    entries.forEach(([entryKey]) => dirty.delete(entryKey));
    $("m-msg").textContent = `Saved: ${d.inserted} inserted, ${d.updated} updated.` +
      (excluded ? ` ${excluded} row(s) still need a Material ID confirmation or edit.` : "");
  } catch (e) {
    $("m-msg").textContent = "Save failed: " + e.message;
    return;
  } finally {
    controls.forEach((control, index) => { control.disabled = disabled[index]; });
    materialsSaving = false;
  }
  loadCombos();
}

$("m-prev").onclick = () => { mOffset = Math.max(0, mOffset - PAGE); loadCombos(); };
$("m-next").onclick = () => { mOffset += PAGE; loadCombos(); };
$("m-save").onclick = saveMaterials;
$("m-status").onchange = () => { mOffset = 0; loadCombos(); };
let timer;
$("m-q").oninput = () => { clearTimeout(timer); timer = setTimeout(() => { mOffset = 0; loadCombos(); }, 300); };


checkHealth();
loadTables();
