// Deviations tab: Hi-Lo index plays + index quiz.
import { settings, onSettings, saveSettings, $, $$, cardsHTML, fmtSigned } from "./app.js";
import { DEVIATIONS, indexFor, fmtIdx, ACTION_NAMES, upLabel, makeCard, SUITS, rand, countDecision,
         handText, allowedActions, tcForIndex, basicDecision } from "./engine.js";

let root, q = { n: 0, ok: 0, streak: 0, cur: null };
const SET_NAMES = { I18: "Illustrious 18", Fab4: "Fab 4 surrenders", Ext: "Extended set" };

export function init(el) {
  root = el;
  el.innerHTML = `
    <div class="panel">
      <h2>Count-based deviations (index plays)</h2>
      <p>Basic strategy is right for a <i>neutral</i> shoe. As the true count changes, a handful of close decisions flip.
      Each has an <b>index</b>: make the deviation when the true count is <b>at or above</b> the index, otherwise play the "below" action.
      Negative indices work the same way — e.g. 13 vs 2 has index −1: stand at −1 or higher, hit when the count drops below it.</p>
      <div class="row">
        ${Object.entries(SET_NAMES).map(([k, v]) => `<label class="f"><input type="checkbox" data-set="${k}" ${settings.devSets[k] ? "checked" : ""}> Use ${v}</label>`).join("")}
      </div>
      <p class="muted">The active sets are used to grade the Play Trainer in count mode and are marked with a red dot on the Basic Strategy charts.
      Values shown are for multi-deck (4–8 decks) Hi-Lo. Single- and double-deck indices are similar but not identical.</p>
      <div class="callout" id="dv-ruleinfo"></div>
    </div>
    <div id="dv-tables"></div>
    <div class="panel">
      <h2>Index quiz</h2>
      <p class="muted">A hand from the active sets with a true count near its index. Keys: <kbd>H</kbd> <kbd>S</kbd> <kbd>D</kbd> <kbd>P</kbd> <kbd>R</kbd>, insurance <kbd>Y</kbd>/<kbd>N</kbd>.</p>
      <div class="felt" style="padding:12px"><div class="tc-big" id="dv-q-tc"></div><div class="quiz-hand" id="dv-q-hand"></div></div>
      <div class="controls" id="dv-q-btns"></div>
      <div class="feedback" id="dv-q-fb"></div>
      <div class="stats" id="dv-q-stats"></div>
    </div>
    <div class="panel sources">
      <h3>Sources & notes</h3>
      <ul class="tight">
        <li>Illustrious 18 and Fab 4: Don Schlesinger, <i>Blackjack Attack</i>, as republished by
          <a href="https://wizardofodds.com/games/blackjack/card-counting/high-low/" target="_blank" rel="noopener">Wizard of Odds</a> (6 decks, S17, DAS).</li>
        <li>H17 values and the extended set: <a href="https://www.blackjacktrainer.fyi/charts/deviations" target="_blank" rel="noopener">blackjacktrainer.fyi deviation chart</a>
          (6 decks, H17 with S17 alongside). Published H17 values for 11 vs A vary slightly between sources (−1 to 0).</li>
        <li>Deviations that only exist when surrender is <i>not</i> offered (e.g. stand 16 vs 10 at 0) switch off when late surrender is on — with surrender
          you just surrender those hands, and the Fab 4 tell you when to surrender 14 and 15.</li>
        <li>Indices compare with the true count using the convention set on the Hi-Lo tab (default: rounded down).</li>
      </ul>
    </div>`;
  $$("input[data-set]", el).forEach(cb => cb.addEventListener("change", () => { settings.devSets[cb.dataset.set] = cb.checked; saveSettings(); }));
  document.addEventListener("keydown", e => {
    if (!root.classList.contains("active") || e.target.tagName === "INPUT") return;
    const k = e.key.toUpperCase();
    const b = $(`#dv-q-btns button[data-a="${k}"]`, root);
    if (b && !b.disabled) b.click();
    if (e.key === "Enter" || e.key === " ") { const n = $("#dv-q-next", root); if (n) { e.preventDefault(); n.click(); } }
  });
  onSettings(() => { render(); newQ(); });
  render(); newQ();
}

function applies(d) {
  const r = settings.rules;
  if (indexFor(d, r) === null) return false;
  if (d.cond === "surr") return r.surrender;
  if (d.cond === "nosurr") return !r.surrender;
  return true;
}

function render() {
  const r = settings.rules;
  $("#dv-ruleinfo", root).innerHTML = `Showing indices for <b>${r.h17 ? "dealer hits soft 17 (H17)" : "dealer stands on soft 17 (S17)"}</b>,
    ${r.surrender ? "late surrender <b>on</b>" : "<b>no</b> surrender"}. Rows that don't apply to these rules are dimmed.`;
  let html = "";
  for (const set of ["I18", "Fab4", "Ext"]) {
    const rows = DEVIATIONS.filter(d => d.set === set);
    html += `<div class="panel"><h3>${SET_NAMES[set]}${settings.devSets[set] ? "" : ' <span class="badge">off</span>'}</h3>
      <table class="data"><tr><th>#</th><th>Hand</th><th>vs</th><th>At or above index</th><th>Below index</th><th>S17</th><th>H17</th><th>Your game</th></tr>`;
    rows.forEach((d, i) => {
      const at = d.kind === "ins" ? d.at : ACTION_NAMES[d.at];
      const below = d.kind === "ins" ? d.below : (d.below === "—" ? "play basic strategy (don't surrender)" : ACTION_NAMES[d.below]);
      const cur = indexFor(d, r);
      html += `<tr class="${applies(d) ? "" : "dim"}"><td>${d.n ?? i + 1}</td><td>${d.hand}${d.cond === "nosurr" ? ' <small class="muted">(no surrender)</small>' : ""}</td><td>${upLabel(d.up)}</td>
        <td>${at}</td><td>${below}</td><td>${d.s17 === null ? "—" : fmtIdx(d.s17)}</td><td>${d.h17 === null ? "—" : fmtIdx(d.h17)}</td>
        <td><b class="warn">${cur === null ? "n/a" : "TC ≥ " + fmtIdx(cur)}</b></td></tr>`;
    });
    html += `</table></div>`;
  }
  $("#dv-tables", root).innerHTML = html;
}

/* ------------------------------------------------------------------ quiz */
const suit = () => SUITS[rand(4)];
function card(v) { return makeCard(v === 1 ? "A" : v === 10 ? ["10", "J", "Q", "K"][rand(4)] : String(v), suit()); }
function handFor(d) {
  if (d.kind === "pair") return [card(d.pair), card(d.pair)];
  if (d.kind === "soft") return [card(1), card(d.total - 11)];
  const opts = [];
  for (let a = 2; a <= 10; a++) { const b = d.total - a; if (b >= 2 && b <= 10 && b < a) opts.push([a, b]); }
  const [a, b] = opts[rand(opts.length)];
  return [card(a), card(b)];
}

function newQ() {
  const pool = DEVIATIONS.filter(d => settings.devSets[d.set] && applies(d));
  const fb = $("#dv-q-fb", root);
  if (!pool.length) { $("#dv-q-hand", root).innerHTML = "<p>Turn on at least one set above.</p>"; $("#dv-q-btns", root).innerHTML = ""; return; }
  const d = pool[rand(pool.length)];
  const idx = indexFor(d, settings.rules);
  const tc = idx + (rand(9) - 4) + (rand(2) ? 0.5 : 0) * (rand(2) ? 1 : -1);
  const up = d.up;
  q.cur = { d, tc, up, answered: false };
  $("#dv-q-tc", root).innerHTML = `True count ${fmtSigned(tc, 1)}`;
  if (d.kind === "ins") {
    const cards = [card(2 + rand(9)), card(2 + rand(8))];
    q.cur.cards = cards;
    $("#dv-q-hand", root).innerHTML = `<div><div class="label" style="color:#cfe8d8;text-align:center">Dealer</div>${cardsHTML([card(1), null], { downIdx: 1 })}</div>
      <div class="vs">Insurance?</div><div><div class="label" style="color:#cfe8d8;text-align:center">You</div>${cardsHTML(cards)}</div>`;
    $("#dv-q-btns", root).innerHTML = `<button class="act" data-a="Y">Take insurance<span class="kbd-hint">Y</span></button><button class="act" data-a="N">Decline<span class="kbd-hint">N</span></button>`;
  } else {
    const cards = handFor(d);
    q.cur.cards = cards;
    $("#dv-q-hand", root).innerHTML = `<div><div class="label" style="color:#cfe8d8;text-align:center">Dealer</div>${cardsHTML([card(up), null], { downIdx: 1 })}</div>
      <div class="vs">vs</div><div><div class="label" style="color:#cfe8d8;text-align:center">You · ${handText(cards)}</div>${cardsHTML(cards)}</div>`;
    const allowed = allowedActions(cards, settings.rules, {});
    $("#dv-q-btns", root).innerHTML = ["H", "S", "D", "P", "R"].map(a =>
      `<button class="act" data-a="${a}" ${allowed.includes(a) ? "" : "disabled"}>${ACTION_NAMES[a]}<span class="kbd-hint">${a}</span></button>`).join("");
  }
  $$("#dv-q-btns button", root).forEach(b => b.addEventListener("click", () => answer(b.dataset.a)));
  fb.innerHTML = "";
  stats();
}

function answer(a) {
  const c = q.cur; if (c.answered) return; c.answered = true;
  const r = settings.rules, t = tcForIndex(c.tc, settings.tcMode);
  let correct, why;
  if (c.d.kind === "ins") {
    correct = t >= 3 ? "Y" : "N";
    why = `Insurance index is +3 (TC ${fmtSigned(t)} used).`;
  } else {
    const dec = countDecision(c.cards, c.up, r, c.tc, {}, settings.devSets, settings.tcMode);
    correct = dec.action;
    const basic = basicDecision(c.cards, c.up, r, {}).action;
    why = `${c.d.hand} vs ${upLabel(c.up)}: ${dec.note || "basic strategy"}. Basic strategy alone says ${ACTION_NAMES[basic]}. (TC ${fmtSigned(t)} used.)`;
  }
  q.n++;
  const name = x => x === "Y" ? "Take insurance" : x === "N" ? "Decline insurance" : ACTION_NAMES[x];
  const fb = $("#dv-q-fb", root);
  if (a === correct) { q.ok++; q.streak++; fb.innerHTML = `<span class="good">✓ ${name(a)}.</span> <span class="detail">${why}</span>`; }
  else { q.streak = 0; fb.innerHTML = `<span class="bad">✗ ${name(correct)}.</span> <span class="detail">${why}</span>`; }
  fb.innerHTML += ` <button id="dv-q-next" class="primary" style="margin-left:10px">Next ⏎</button>`;
  $("#dv-q-next", root).addEventListener("click", newQ);
  $$("#dv-q-btns button", root).forEach(b => { b.disabled = true; });
  stats();
}
function stats() {
  $("#dv-q-stats", root).innerHTML = `
    <div class="stat"><b>${q.n ? Math.round(100 * q.ok / q.n) : 0}%</b><span>accuracy (${q.ok}/${q.n})</span></div>
    <div class="stat"><b>${q.streak}</b><span>streak</span></div>`;
}
export function onShow() {}
