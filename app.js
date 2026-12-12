// Ultrium Agent Register — no framework, no build step.
history.scrollRestoration = "manual";
const $ = (s, el = document) => el.querySelector(s);
const state = { agents: [], current: null, threads: {}, busy: false, live: new Set(), server: "off" };
// The answer server's address lives in config.js. Empty = not deployed yet (page shows the AWS notice).
const API = (window.ULTRIUM_API || "").replace(/\/$/, "");
const ORDER = ["Core clinical", "Clinical specialty", "Biological foundation"];

const fmtDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function boot() {
  const r = await fetch("agents.json", { cache: "no-cache" });
  const data = await r.json();
  state.agents = data.agents.map((a) => ({ ...a, status: a.weights ? "trained" : "not_available" }));
  await checkServer();
  const trained = state.agents.filter((a) => a.status === "trained").length;
  $("#meta").textContent = `${data.agents.length} agents · ${trained} with weights · base ${data.base_model}`;
  renderIndex();
  const fromHash = location.hash.slice(1);
  const first = state.agents.find((a) => a.id === fromHash) || state.agents.find((a) => a.status === "trained") || state.agents[0];
  select(first.id, false);
}

async function checkServer() {
  if (!API) { state.server = "off"; return; }
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 6000);
    const h = await (await fetch(API + "/api/health", { signal: ctl.signal })).json();
    state.live = new Set(h.agents || []);
    state.server = "up";
  } catch { state.server = "down"; }
}

function renderIndex() {
  const box = $("#groups");
  box.innerHTML = "";
  let n = 0;
  for (const g of ORDER) {
    const list = state.agents.filter((a) => a.group === g);
    const sec = document.createElement("section");
    sec.className = "group";
    const ready = list.filter((a) => a.status === "trained").length;
    sec.innerHTML = `<h3><span>${esc(g)}</span><span>${ready}/${list.length}</span></h3><ol></ol>`;
    const ol = $("ol", sec);
    for (const a of list) {
      n += 1;
      const li = document.createElement("li");
      li.innerHTML = `<button class="entry ${a.status === "trained" ? "trained" : ""}" data-id="${a.id}" data-name="${esc(a.name.toLowerCase())}">
        <span class="no">${String(n).padStart(2, "0")}</span><span class="nm">${esc(a.name)}</span>
        <i class="dot ${a.status === "trained" ? "on" : ""}" title="${a.status === "trained" ? "Weights trained" : "Weights not available"}"></i></button>`;
      ol.append(li);
    }
    box.append(sec);
  }
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".entry");
    if (b) { select(b.dataset.id); toggleIndex(false); }
  });
}

$("#find").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  document.querySelectorAll(".entry").forEach((b) => { b.parentElement.hidden = q && !b.dataset.name.includes(q); });
});

function toggleIndex(open) {
  const idx = $("#index");
  const on = open ?? !idx.classList.contains("open");
  idx.classList.toggle("open", on);
  $("#indexToggle").setAttribute("aria-expanded", on);
}
$("#indexToggle").addEventListener("click", () => toggleIndex());

function select(id, push = true) {
  const a = state.agents.find((x) => x.id === id);
  if (!a) return;
  state.current = a;
  document.querySelectorAll(".entry").forEach((b) => b.setAttribute("aria-current", b.dataset.id === id));
  if (push) history.replaceState(null, "", "#" + id);
  document.title = `${a.name} — Ultrium Agent Register`;
  const sheet = $("#sheet");
  sheet.innerHTML = "";
  sheet.append($(a.status === "trained" ? "#tpl-trained" : "#tpl-empty").content.cloneNode(true));
  $(".kicker", sheet).textContent = `${a.group} · Tier ${a.tier}`;
  $(".title", sheet).textContent = a.name;
  const facts = [["Base", "BioMistral-7B"]];
  if (a.weights) {
    facts.push(["Version", a.weights.version], ["Trained", fmtDate(a.weights.trained)],
      ["Examples", a.weights.train_examples.toLocaleString("en-IN")]);
  } else {
    facts.push(["Stage", "Not started"]);
  }
  $(".facts", sheet).innerHTML = facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("");
  if (a.weights) mountTrained(a, sheet);
  sheet.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

function mountTrained(a, sheet) {
  const tb = $(".score-table tbody", sheet);
  tb.innerHTML = a.weights.scores.map((s) => {
    const d = +(s.agent - s.base).toFixed(1);
    const lo = Math.min(s.base, s.agent), hi = Math.max(s.base, s.agent);
    return `<tr>
      <td class="test">${esc(s.test)}</td>
      <td class="num mono">${s.n.toLocaleString("en-IN")}</td>
      <td><div class="bars" aria-label="base ${s.base}%, agent ${s.agent}%">
        <span class="track"></span>
        <span class="span ${d < 0 ? "down" : ""}" style="left:${lo}%;width:${hi - lo}%"></span>
        <span class="base" style="left:${s.base}%"></span><span class="val b" style="left:${s.base}%">${s.base}</span>
        <span class="agent" style="left:${s.agent}%"></span><span class="val a" style="left:${s.agent}%">${s.agent}</span>
      </div></td>
      <td class="num"><span class="delta ${d >= 0 ? "up" : "down"}">${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}</span></td>
    </tr>`;
  }).join("");

  const thread = $(".thread", sheet);
  (state.threads[a.id] ||= []).forEach((t) => thread.append(turnEl(t)));

  const prompts = $(".prompts", sheet);
  if (!state.threads[a.id].length && a.weights.examples?.length) {
    prompts.innerHTML = `<span class="try">Try</span>` + a.weights.examples.map((q) => `<button type="button">${esc(q)}</button>`).join("");
    prompts.addEventListener("click", (e) => { if (e.target.tagName === "BUTTON") ask(e.target.textContent); });
  }

  if (!state.live.has(a.id)) {               // weights trained, but no answer server running for it
    const off = $(".offline", sheet);
    off.hidden = false;
    $(".offline-title", off).textContent = state.server === "down" ? "The answer server is offline" : "Live answers need AWS credits";
    $(".offline-text", off).textContent = state.server === "down"
      ? "The server that runs this agent is not responding right now. Please try again later."
      : "This agent's weights are trained and ready. Answering questions needs a GPU server, which will run on AWS once credits are in place. The question box opens here, on this same page, as soon as it is live.";
    $(".composer", sheet).classList.add("locked");
    $(".composer textarea", sheet).disabled = true;
    $(".composer .ask", sheet).disabled = true;
    $(".composer .ask", sheet).textContent = "Not live yet";
    $(".composer .hint", sheet).textContent = "Answers switch on when the server is live";
    prompts.querySelectorAll("button").forEach((b) => (b.disabled = true));
    return;
  }
  const form = $(".composer", sheet), ta = $("textarea", form);
  const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 240) + "px"; };
  ta.addEventListener("input", grow);
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  form.addEventListener("submit", (e) => { e.preventDefault(); const q = ta.value.trim(); if (q) { ask(q); ta.value = ""; grow(); } });
  setBusy(state.busy);
}

function turnEl(t) {
  const li = document.createElement("li");
  li.className = "turn" + (t.error ? " error" : "");
  li.innerHTML = `<p class="q"></p><div class="body"></div>`;
  $(".q", li).textContent = t.q;
  paintTurn(li, t);
  return li;
}

function paintTurn(li, t) {
  const body = $(".body", li);
  li.classList.toggle("error", !!t.error);
  if (t.error) { body.innerHTML = `<p class="a"></p>`; $(".a", body).textContent = t.error; return; }
  if (!t.a && t.wait) {
    body.innerHTML = `<div class="wait"><span class="bar"></span><span></span></div>`;
    $(".wait span:last-child", body).textContent = t.wait;
    return;
  }
  body.innerHTML = `<p class="a"></p>${t.done ? `<p class="meta mono"></p>` : ""}`;
  $(".a", body).textContent = t.a;
  if (!t.done) $(".a", body).insertAdjacentHTML("beforeend", `<span class="caret" aria-hidden="true"></span>`);
  else $(".meta", body).textContent = `${state.current.name} agent · ${t.seconds}s · not medical advice`;
}

function setBusy(on) {
  state.busy = on;
  const btn = $(".ask"), ta = $(".composer textarea");
  if (btn) { btn.disabled = on; btn.textContent = on ? "Answering…" : "Ask"; }
  if (ta) ta.disabled = on;
  document.querySelectorAll(".prompts button").forEach((b) => (b.disabled = on));
}

async function ask(q) {
  if (state.busy) return;
  const a = state.current;
  const t = { q, a: "", wait: "Sending your question…", done: false };
  state.threads[a.id].push(t);
  $(".prompts").innerHTML = "";
  const li = turnEl(t);
  $(".thread").append(li);
  li.scrollIntoView({ behavior: "smooth", block: "nearest" });
  setBusy(true);
  const stillHere = () => state.current?.id === a.id;
  const repaint = () => { if (stillHere()) paintTurn(li, t); };
  try {
    const r = await fetch(API + "/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agent: a.id, question: q }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Request failed");
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = "";
    t.wait = "Thinking…"; repaint();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!line.startsWith("data: ")) continue;
        const ev = JSON.parse(line.slice(6));
        if (ev.type === "queue") t.wait = `${ev.ahead} ${ev.ahead === 1 ? "question" : "questions"} ahead of yours…`;
        else if (ev.type === "status") t.wait = ev.text;
        else if (ev.type === "token") t.a += ev.text;
        else if (ev.type === "done") { t.done = true; t.seconds = ev.seconds; t.a = t.a.trim(); }
        else if (ev.type === "error") t.error = ev.text;
        repaint();
      }
    }
    if (!t.done && !t.error) { t.done = true; t.seconds = "–"; repaint(); }
  } catch (err) {
    t.error = "Could not reach the model. Please try again in a minute.";
    repaint();
  } finally {
    setBusy(false);
  }
}

window.addEventListener("hashchange", () => { const id = location.hash.slice(1); if (id && id !== state.current?.id) select(id, false); });

boot().catch(() => { $("#meta").textContent = "Could not load the register."; });
