// Count Drill: timed table snapshots and card-by-card deck drills.
import { settings, store, $, $$, cardsHTML, cardHTML, trayHTML, fmtSigned, fmtTime } from "./app.js";
import { Shoe, handValue, hiLo, tcForIndex, upLabel } from "./engine.js";

const C = Object.assign({ mode: "table", players: 4, startRC: true, showDecks: false, flashN: 20, flashMs: 600, pace: "auto" }, store("count") || {});
let root, cur = null, timer = null, t0 = 0;
const history = store("count-history") || [];

export function init(el) {
  root = el;
  el.innerHTML = `
    <div class="panel">
      <h2>Count drill</h2>
      <div class="row">
        <label class="f">Drill <select id="cd-mode">
          <option value="table">Table snapshot (running + true count)</option>
          <option value="flash">Card by card (running count)</option></select></label>
        <span id="cd-table-opts" class="row">
          <label class="f">Players <select id="cd-players">${[1, 2, 3, 4, 5, 6, 7].map(n => `<option>${n}</option>`).join("")}</select></label>
          <label class="f"><input type="checkbox" id="cd-startrc"> Carry over a running count from earlier rounds</label>
          <label class="f"><input type="checkbox" id="cd-showdecks"> Show decks remaining as a number</label>
        </span>
        <span id="cd-flash-opts" class="row">
          <label class="f">Cards <select id="cd-n">${[10, 20, 30, 52].map(n => `<option>${n}</option>`).join("")}</select></label>
          <label class="f">Pace <select id="cd-pace"><option value="auto">automatic</option><option value="self">self-paced (Space)</option></select></label>
          <label class="f" id="cd-ms-w">Speed <input type="range" id="cd-ms" min="150" max="1500" step="50"> <span id="cd-ms-v"></span></label>
        </span>
      </div>
      <p class="muted" id="cd-help"></p>
    </div>
    <div class="felt" id="cd-felt" style="min-height:260px"></div>
    <div class="controls" id="cd-ctrl"></div>
    <div class="feedback" id="cd-fb"></div>
    <div class="grid2" style="margin-top:14px">
      <div class="panel"><h3>Personal bests</h3><div class="stats" id="cd-best"></div></div>
      <div class="panel"><h3>Recent attempts</h3><div class="log" id="cd-hist"></div></div>
    </div>`;
  const bind = (id, key, conv = v => v) => {
    const e = $(id, root);
    if (e.type === "checkbox") e.checked = !!C[key]; else e.value = C[key];
    e.addEventListener(e.type === "range" ? "input" : "change", () => { C[key] = conv(e.type === "checkbox" ? e.checked : e.value); store("count", C); sync(); if (id !== "#cd-ms") ready(); });
  };
  bind("#cd-mode", "mode"); bind("#cd-players", "players", Number); bind("#cd-startrc", "startRC");
  bind("#cd-showdecks", "showDecks"); bind("#cd-n", "flashN", Number); bind("#cd-pace", "pace"); bind("#cd-ms", "flashMs", Number);
  document.addEventListener("keydown", onKey);
  sync(); ready(); renderHistory();
}
export function onShow() {}

function sync() {
  $("#cd-table-opts", root).style.display = C.mode === "table" ? "" : "none";
  $("#cd-flash-opts", root).style.display = C.mode === "flash" ? "" : "none";
  $("#cd-ms-w", root).style.display = C.pace === "auto" ? "" : "none";
  $("#cd-ms-v", root).textContent = C.flashMs + " ms/card";
  $("#cd-help", root).textContent = C.mode === "table"
    ? `A mid-shoe table from a ${settings.rules.decks}-deck shoe. The timer starts when the cards appear. Add up every visible card (plus the carried-over count, if shown), then divide by the decks left in the shoe (read the discard tray: each mark is half a deck).`
    : `Cards appear one at a time. Keep a running count and enter it at the end. Self-paced mode times how fast you get through them — the classic goal is a full deck in under 30 seconds.`;
}

function onKey(e) {
  if (!root.classList.contains("active")) return;
  if (e.key === "Enter") { const b = $("#cd-go", root) || $("#cd-submit", root) || $("#cd-again", root); if (b) { e.preventDefault(); b.click(); } }
  if (e.key === " " && cur?.flashing && C.pace === "self" && e.target.tagName !== "INPUT") { e.preventDefault(); nextFlash(); }
}

function ready() {
  clearInterval(timer); cur = null;
  $("#cd-felt", root).innerHTML = `<div class="felt-msg" style="padding-top:90px">Press Start (Enter) when ready.</div>`;
  $("#cd-ctrl", root).innerHTML = `<button class="primary" id="cd-go">Start ⏎</button>`;
  $("#cd-fb", root).innerHTML = "";
  $("#cd-go", root).addEventListener("click", C.mode === "table" ? startTable : startFlash);
}

/* ------------------------------------------------------------------ table snapshot */
function startTable() {
  const decks = settings.rules.decks;
  const shoe = new Shoe(decks, 0.99);
  // burn through a random part of the shoe so the tray shows a realistic depth
  const maxBefore = Math.floor(decks * 52 * 0.7) - 30;
  const before = Math.max(0, Math.floor(Math.random() * Math.max(1, maxBefore)));
  let carried = 0;
  for (let i = 0; i < before; i++) carried += hiLo(shoe.draw().rank);
  if (!C.startRC) { /* start from a fresh shoe position but count nothing earlier */ }
  const hands = [];
  for (let p = 0; p < C.players; p++) {
    const cards = [shoe.draw(), shoe.draw()];
    const stop = 12 + Math.floor(Math.random() * 6);
    while (handValue(cards).total < stop && Math.random() < 0.85) cards.push(shoe.draw());
    hands.push(cards);
  }
  const dealer = [shoe.draw(), shoe.draw()];
  while (handValue(dealer).total < 17) dealer.push(shoe.draw());
  const tableCards = [...dealer, ...hands.flat()];
  const tableRC = tableCards.reduce((s, c) => s + hiLo(c.rank), 0);
  const startRC = C.startRC ? carried : 0;
  const dealt = C.startRC ? shoe.pos : shoe.pos;          // cards out of the shoe (tray + table)
  const decksLeft = (decks * 52 - dealt) / 52;
  const rc = startRC + tableRC;
  cur = { rc, tc: rc / decksLeft, decksLeft, startRC, n: tableCards.length };

  $("#cd-felt", root).innerHTML = `
    <div class="shoe-info">${trayHTML(decks, Math.min(decks, dealt / 52), 110)}<div>discard tray${C.showDecks ? `<br><b>${decksLeft.toFixed(1)}</b> decks left` : ""}</div></div>
    ${C.startRC ? `<div class="felt-msg">Running count before this round: <b>${fmtSigned(startRC)}</b></div>` : `<div class="felt-msg">Fresh count — but the shoe is part-dealt (look at the tray).</div>`}
    <div class="dealer-area"><div class="label">Dealer</div>${cardsHTML(dealer)}</div>
    <div class="seats">${hands.map((h, i) => `<div class="seat"><div class="label">Player ${i + 1}</div>${cardsHTML(h)}</div>`).join("")}</div>
    <div class="timer" id="cd-timer" style="text-align:center;margin-top:8px">0.0s</div>`;
  $("#cd-ctrl", root).innerHTML = `
    <label class="f" style="font-size:1rem">Running count <input type="number" id="cd-rc" class="big"></label>
    <label class="f" style="font-size:1rem">True count <input type="number" step="0.5" id="cd-tc" class="big"></label>
    <button class="primary" id="cd-submit">Check ⏎</button>`;
  $("#cd-rc", root).focus();
  $("#cd-submit", root).addEventListener("click", checkTable);
  startTimer();
}

function startTimer() {
  t0 = performance.now(); clearInterval(timer);
  timer = setInterval(() => { const e = $("#cd-timer", root); if (e) e.textContent = fmtTime(performance.now() - t0); }, 100);
}

function checkTable() {
  if (!cur || cur.done) return;
  const ms = performance.now() - t0; clearInterval(timer); cur.done = true;
  const rc = Number($("#cd-rc", root).value), tc = Number($("#cd-tc", root).value);
  const halfDecks = Math.max(0.5, Math.round(cur.decksLeft * 2) / 2);
  const tcHalf = cur.rc / halfDecks;
  const rcOk = $("#cd-rc", root).value !== "" && rc === cur.rc;
  const tcOk = $("#cd-tc", root).value !== "" && [cur.tc, tcHalf].some(x => Math.abs(tc - x) <= 0.5 || tc === tcForIndex(x, settings.tcMode));
  $("#cd-fb", root).innerHTML = `${rcOk ? '<span class="good">✓ Running count</span>' : `<span class="bad">✗ Running count is ${fmtSigned(cur.rc)}</span>`}
    · ${tcOk ? '<span class="good">✓ True count</span>' : `<span class="bad">✗ True count ≈ ${fmtSigned(cur.tc, 2)}</span>`}
    <span class="detail">— ${fmtTime(ms)}. ${cur.n} cards on the table, ${cur.decksLeft.toFixed(2)} decks left (≈ ${halfDecks} by the tray → TC ${fmtSigned(tcHalf, 2)}).</span>`;
  record("table", ms, rcOk && tcOk, `${C.players}p, ${cur.n} cards`);
  $("#cd-ctrl", root).innerHTML = `<button class="primary" id="cd-again">Next table ⏎</button>`;
  $("#cd-again", root).addEventListener("click", startTable);
}

/* ------------------------------------------------------------------ flash */
function startFlash() {
  const shoe = new Shoe(1, 0.99);
  const cards = Array.from({ length: Math.min(C.flashN, 52) }, () => shoe.draw());
  cur = { cards, i: 0, rc: cards.reduce((s, c) => s + hiLo(c.rank), 0), flashing: true };
  $("#cd-felt", root).innerHTML = `<div class="flash-card" id="cd-card"></div><div style="text-align:center"><span class="muted" id="cd-progress"></span> · <span class="timer" id="cd-timer">0.0s</span></div>`;
  $("#cd-ctrl", root).innerHTML = C.pace === "self" ? `<button id="cd-nextcard">Next card (Space)</button>` : "";
  if (C.pace === "self") $("#cd-nextcard", root).addEventListener("click", nextFlash);
  startTimer();
  nextFlash();
  if (C.pace === "auto") {
    const step = () => { if (!cur?.flashing) return; nextFlash(); if (cur.flashing) cur.to = setTimeout(step, C.flashMs); };
    cur.to = setTimeout(step, C.flashMs);
  }
}

function nextFlash() {
  if (!cur?.flashing) return;
  if (cur.i >= cur.cards.length) return endFlash();
  $("#cd-card", root).innerHTML = cardHTML(cur.cards[cur.i]);
  cur.i++;
  $("#cd-progress", root).textContent = `${cur.i} / ${cur.cards.length}`;
}

function endFlash() {
  cur.flashing = false; const ms = performance.now() - t0; clearInterval(timer); cur.ms = ms;
  $("#cd-card", root).innerHTML = `<div class="card back" style="width:100px;height:140px"></div>`;
  $("#cd-ctrl", root).innerHTML = `<label class="f" style="font-size:1rem">Running count <input type="number" id="cd-rc" class="big"></label><button class="primary" id="cd-submit">Check ⏎</button>`;
  $("#cd-rc", root).focus();
  $("#cd-submit", root).addEventListener("click", () => {
    if (cur.done) return; cur.done = true;
    const rc = Number($("#cd-rc", root).value), ok = $("#cd-rc", root).value !== "" && rc === cur.rc;
    $("#cd-fb", root).innerHTML = `${ok ? '<span class="good">✓ Correct</span>' : `<span class="bad">✗ Running count was ${fmtSigned(cur.rc)}</span>`}
      <span class="detail">— ${cur.cards.length} cards in ${fmtTime(cur.ms)} (${(cur.ms / cur.cards.length / 1000).toFixed(2)} s/card).</span>
      <div class="cards spread" style="margin-top:8px;flex-wrap:wrap">${cur.cards.map(c => `<div style="text-align:center">${cardHTML(c, { sm: true })}<div class="muted" style="font-size:.7rem">${fmtSigned(hiLo(c.rank))}</div></div>`).join("")}</div>`;
    record(C.pace === "self" ? "deck-self" : "deck-auto", cur.ms, ok, `${cur.cards.length} cards${C.pace === "auto" ? " @" + C.flashMs + "ms" : ""}`);
    $("#cd-ctrl", root).innerHTML = `<button class="primary" id="cd-again">Again ⏎</button>`;
    $("#cd-again", root).addEventListener("click", startFlash);
  });
}

/* ------------------------------------------------------------------ history */
function record(kind, ms, ok, detail) {
  history.unshift({ kind, ms, ok, detail, at: Date.now() });
  history.splice(30);
  store("count-history", history);
  if (ok) {
    const bests = store("count-best") || {};
    const key = kind + ":" + detail;
    if (!bests[key] || ms < bests[key]) bests[key] = ms;
    store("count-best", bests);
  }
  renderHistory();
}
function renderHistory() {
  const names = { table: "Table", "deck-self": "Self-paced", "deck-auto": "Auto" };
  $("#cd-hist", root).innerHTML = history.length ? history.map(h =>
    `<div>${h.ok ? '<span class="good">✓</span>' : '<span class="bad">✗</span>'} ${names[h.kind]} · ${h.detail} · <b>${fmtTime(h.ms)}</b></div>`).join("") : '<span class="muted">No attempts yet.</span>';
  const bests = store("count-best") || {};
  const entries = Object.entries(bests).sort((a, b) => a[0].localeCompare(b[0])).slice(0, 8);
  $("#cd-best", root).innerHTML = entries.length ? entries.map(([k, ms]) => {
    const [kind, detail] = k.split(":");
    return `<div class="stat"><b>${fmtTime(ms)}</b><span>${names[kind]} · ${detail}</span></div>`;
  }).join("") : '<span class="muted">Correct answers set your best times.</span>';
}
