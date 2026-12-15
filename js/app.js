// App shell: settings store, rules bar, tab routing, shared UI helpers.
import { DEFAULT_RULES, DEFAULT_BETTING, rulesLabel } from "./engine.js";

/* ------------------------------------------------------------------ settings store */
const KEY = "ubt-settings-v1";
const defaults = {
  rules: { ...DEFAULT_RULES },
  betting: { ...DEFAULT_BETTING },
  tcMode: "floor",                       // how true counts are compared with indices
  devSets: { I18: true, Fab4: true, Ext: false },
};
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "{}");
    return { ...defaults, ...s, rules: { ...defaults.rules, ...(s.rules || {}) },
             betting: { ...defaults.betting, ...(s.betting || {}) }, devSets: { ...defaults.devSets, ...(s.devSets || {}) } };
  } catch { return structuredClone(defaults); }
}
export const settings = load();
const listeners = new Set();
export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage unavailable */ }
  for (const fn of listeners) fn(settings);
  renderSummary();
}
export function onSettings(fn) { listeners.add(fn); }

export function store(key, value) {           // small per-feature persistence (best times etc.)
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem("ubt-" + key) || "null");
    localStorage.setItem("ubt-" + key, JSON.stringify(value));
  } catch { return null; }
}

/* ------------------------------------------------------------------ helpers */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function h(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; }

export function cardHTML(card, opts = {}) {
  if (!card || opts.down) return `<div class="card back${opts.sm ? " sm" : ""}"></div>`;
  const red = card.suit === "♥" || card.suit === "♦";
  const fresh = !card._shown; card._shown = true;          // animate only the first time a card is drawn
  return `<div class="card${red ? " red" : ""}${opts.sm ? " sm" : ""}${fresh ? " fresh" : ""}"><span class="r">${card.rank}</span><span class="s1">${card.suit}</span><span class="s">${card.suit}</span></div>`;
}
export function cardsHTML(cards, opts = {}) {
  return `<div class="cards${opts.spread ? " spread" : ""}">${cards.map((c, i) => cardHTML(c, { ...opts, down: opts.downIdx === i })).join("")}</div>`;
}

/** Discard-tray picture: totalDecks in the shoe, decksDealt in the tray. */
export function trayHTML(totalDecks, decksDealt, height = 96) {
  const pct = Math.min(100, (decksDealt / totalDecks) * 100);
  let ticks = "", labels = "";
  for (let d = 0.5; d < totalDecks; d += 0.5) {
    const whole = Math.abs(d - Math.round(d)) < 0.01;
    const y = (d / totalDecks) * 100;
    ticks += `<div class="tick${whole ? "" : " half"}" style="bottom:${y}%"></div>`;
    if (whole && (totalDecks <= 8)) labels += `<span style="bottom:${y}%">${d}</span>`;
  }
  return `<div class="tray-wrap" title="Discard tray — decks dealt (marks every half deck)"><div class="tray" style="height:${height}px"><div class="fill" style="height:${pct}%"></div>${ticks}</div><div class="tray-labels" style="height:${height}px">${labels}<span style="bottom:100%">${totalDecks}</span></div></div>`;
}

export function fmtSigned(x, dp = 0) { const s = x.toFixed(dp); return x > 0 ? "+" + s : s; }
export function fmtTime(ms) { return (ms / 1000).toFixed(1) + "s"; }

/* ------------------------------------------------------------------ rules bar */
function renderRulesBar() {
  const r = settings.rules;
  const bar = $("#rules-bar");
  bar.innerHTML = `
    <label class="f">Decks
      <select id="rb-decks">${[1, 2, 4, 6, 8].map(d => `<option value="${d}" ${r.decks === d ? "selected" : ""}>${d}</option>`).join("")}</select>
    </label>
    <label class="f">Dealer
      <select id="rb-h17"><option value="0" ${!r.h17 ? "selected" : ""}>stands soft 17 (S17)</option><option value="1" ${r.h17 ? "selected" : ""}>hits soft 17 (H17)</option></select>
    </label>
    <label class="f"><input type="checkbox" id="rb-das" ${r.das ? "checked" : ""}> Double after split</label>
    <label class="f"><input type="checkbox" id="rb-sur" ${r.surrender ? "checked" : ""}> Late surrender</label>
    <label class="f">Penetration
      <select id="rb-pen">${[0.5, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85].map(p => `<option value="${p}" ${r.pen === p ? "selected" : ""}>${Math.round(p * 100)}%</option>`).join("")}</select>
    </label>`;
  const upd = () => {
    r.decks = Number($("#rb-decks").value); r.h17 = $("#rb-h17").value === "1";
    r.das = $("#rb-das").checked; r.surrender = $("#rb-sur").checked; r.pen = Number($("#rb-pen").value);
    saveSettings();
  };
  $$("select, input", bar).forEach(el => el.addEventListener("change", upd));
}
function renderSummary() {
  $("#rules-summary").textContent = rulesLabel(settings.rules) + " · dealer peeks · 3:2";
}

/* ------------------------------------------------------------------ routing */
const views = {
  strategy: () => import("./view-strategy.js"),
  hilo: () => import("./view-hilo.js"),
  deviations: () => import("./view-deviations.js"),
  play: () => import("./view-play.js"),
  count: () => import("./view-count.js"),
  bet: () => import("./view-bet.js"),
};
const loaded = {};

async function show(name) {
  if (!views[name]) name = "strategy";
  $$("#tabs a").forEach(a => a.classList.toggle("active", a.dataset.view === name));
  $$("section.view").forEach(s => s.classList.toggle("active", s.id === "view-" + name));
  const el = $("#view-" + name);
  if (!loaded[name]) {
    const mod = await views[name]();
    loaded[name] = mod;
    mod.init(el);
  }
  loaded[name].onShow?.();
}

window.addEventListener("hashchange", () => show(location.hash.slice(1)));
renderRulesBar();
renderSummary();
show(location.hash.slice(1) || "strategy");
