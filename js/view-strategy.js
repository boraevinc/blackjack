// Basic Strategy tab: rule-specific charts + quick quiz.
import { settings, onSettings, $, $$, cardsHTML } from "./app.js";
import { chartCode, basicDecision, makeCard, RANKS, SUITS, rand, upLabel, handText, ACTION_NAMES,
         allowedActions, DEVIATIONS, indexFor, fmtIdx, rulesLabel } from "./engine.js";

const UPS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 1];
const HARD_ROWS = [17, 16, 15, 14, 13, 12, 11, 10, 9, 8];
const SOFT_ROWS = [20, 19, 18, 17, 16, 15, 14, 13];
const PAIR_ROWS = [1, 10, 9, 8, 7, 6, 5, 4, 3, 2];
let root, quiz = { n: 0, ok: 0, streak: 0, best: 0, cur: null };

export function init(el) {
  root = el;
  el.innerHTML = `
    <div class="panel">
      <h2>Basic strategy for your table</h2>
      <p>Change the rules in the bar at the top and the charts update. Every cell is the play with the highest expected value for that rule set,
      computed exactly from the shoe's composition (dealer peeks for blackjack, 3:2 blackjack, split up to 4 hands, split aces get one card).
      Click any cell to see what each option is worth.</p>
      <div class="legend">
        <span><span class="sw" style="background:#e6edf3">H</span>Hit</span>
        <span><span class="sw" style="background:#e3b341">S</span>Stand</span>
        <span><span class="sw" style="background:#3fb950">D</span>Double, otherwise hit</span>
        <span><span class="sw" style="background:#8fd19e">Ds</span>Double, otherwise stand</span>
        <span><span class="sw" style="background:#a371f7">P</span>Split</span>
        <span><span class="sw" style="background:#8b949e">Rh</span>Surrender, otherwise hit (Rs = stand, Rp = split)</span>
        <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#f85149;margin-right:6px"></span>Has a Hi-Lo index play (see Deviations)</span>
      </div>
      <p id="bs-cellinfo" class="callout" style="display:none"></p>
    </div>
    <div class="charts" id="bs-charts"></div>
    <div class="panel" style="margin-top:14px">
      <h2>Quick quiz</h2>
      <p class="muted">A random starting hand against a random dealer card. Answer with the buttons or the keys
      <kbd>H</kbd> <kbd>S</kbd> <kbd>D</kbd> <kbd>P</kbd> <kbd>R</kbd>. Wrong answers show how much the mistake costs per 100 units bet.</p>
      <div class="felt" style="padding:12px">
        <div class="quiz-hand" id="bs-q-hand"></div>
      </div>
      <div class="controls" id="bs-q-btns"></div>
      <div class="feedback" id="bs-q-fb"></div>
      <div class="stats" id="bs-q-stats"></div>
    </div>
    <div class="panel">
      <h3>Rules of thumb that hold in every game</h3>
      <ul class="tight">
        <li>Always split aces and 8s (except surrendering 8,8 against an ace where H17 + surrender). Never split 5s or 10s.</li>
        <li>Never take insurance or even money without a count — it carries a house edge of about 6–7%.</li>
        <li>Hard 17+ always stands; hard 8 or less always hits (except doubling 8 against 5–6 in single deck).</li>
        <li>Soft 18 is the trickiest hand: double against 3–6 (2–6 when the dealer hits soft 17), stand against 2, 7, 8, hit against 9, 10, A.</li>
        <li>Once a hand has three or more cards, "double" becomes the fallback shown (hit for D, stand for Ds).</li>
      </ul>
      <p class="muted">Multi-deck charts are computed for 6 decks and are identical for 4 and 8 decks in every cell.
      Cross-checked against the published Wizard of Odds 4–8 deck charts (including every H17 difference they list).</p>
    </div>`;
  renderCharts();
  newQuestion();
  document.addEventListener("keydown", e => {
    if (!root.classList.contains("active") || e.target.tagName === "INPUT") return;
    const k = e.key.toUpperCase();
    const b = $(`#bs-q-btns button[data-a="${k}"]`, root);
    if (b && !b.disabled) b.click();
    if (e.key === "Enter" || e.key === " ") { const n = $("#bs-q-next", root); if (n) { e.preventDefault(); n.click(); } }
  });
  onSettings(() => { renderCharts(); newQuestion(); });
}

function devFor(kind, row, up) {
  return DEVIATIONS.filter(d => settings.devSets[d.set] && d.up === up && d.kind === kind &&
    (kind === "pair" ? d.pair === row : d.total === row) && indexFor(d, settings.rules) !== null &&
    (d.cond !== "surr" || settings.rules.surrender) && (d.cond !== "nosurr" || !settings.rules.surrender));
}

function table(title, kind, rows, label) {
  const r = settings.rules;
  let html = `<div class="panel"><h3>${title}</h3><table class="chart"><tr><th></th>${UPS.map(u => `<th>${upLabel(u)}</th>`).join("")}</tr>`;
  for (const row of rows) {
    html += `<tr><th class="rowh">${label(row)}</th>`;
    for (const up of UPS) {
      const c = chartCode(kind, row, up, r);
      const devs = devFor(kind, row, up);
      const tip = devs.map(d => `${d.set}: ${ACTION_NAMES[d.at] || d.at} at TC ≥ ${fmtIdx(indexFor(d, r))}`).join("; ");
      html += `<td class="c-${c}${devs.length ? " dev" : ""}" data-kind="${kind}" data-row="${row}" data-up="${up}" title="${tip}">${c}</td>`;
    }
    html += `</tr>`;
  }
  return html + `</table></div>`;
}

function renderCharts() {
  const el = $("#bs-charts", root);
  el.innerHTML =
    table("Hard totals (≤7 always hit)", "hard", HARD_ROWS, r => (r === 17 ? "17+" : r)) +
    table("Soft totals", "soft", SOFT_ROWS, r => `A,${r - 11} (${r})`) +
    table(`Pairs${settings.rules.das ? " (double after split allowed)" : " (no double after split)"}`, "pair", PAIR_ROWS, r => `${upLabel(r)},${upLabel(r)}`);
  $$("td[data-kind]", el).forEach(td => td.addEventListener("click", () => cellInfo(td)));
}

function cardsForCell(kind, row) {
  const mk = v => makeCard(v === 1 ? "A" : v === 10 ? "K" : String(v), "♠");
  if (kind === "pair") return [mk(row), mk(row)];
  if (kind === "soft") return [mk(1), mk(row - 11)];
  if (row >= 12) return [mk(10), mk(row - 10)];
  if (row === 8) return [mk(5), mk(3)];
  return [mk(row - 2 === 2 ? 3 : row - 2), mk(row - 2 === 2 ? row - 3 : 2)];
}

function cellInfo(td) {
  $$("td.hl", root).forEach(x => x.classList.remove("hl"));
  td.classList.add("hl");
  const kind = td.dataset.kind, row = Number(td.dataset.row), up = Number(td.dataset.up);
  const cards = cardsForCell(kind, row);
  const d = basicDecision(cards, up, settings.rules, {});
  const parts = d.order.map(a => `${ACTION_NAMES[a]} ${d.evs[a] >= 0 ? "+" : ""}${(d.evs[a] * 100).toFixed(1)}`);
  const info = $("#bs-cellinfo", root);
  info.style.display = "block";
  info.innerHTML = `<b>${td.parentElement.firstChild.textContent} vs ${upLabel(up)}</b> — expected return per 100 units bet: ${parts.join(" · ")}` +
    (kind === "hard" && (row === 17 || row === 8) ? ` <span class="muted">(shown for a typical ${row === 8 ? "5,3" : "10,7"})</span>` : "") +
    (td.title ? `<br><span class="warn">Index play: ${td.title}</span>` : "");
}

/* ------------------------------------------------------------------ quiz */
function randCard() { return makeCard(RANKS[rand(13)], SUITS[rand(4)]); }
function newQuestion() {
  let cards, up;
  do { cards = [randCard(), randCard()]; up = randCard(); } while (cards[0].value + cards[1].value === 11 && (cards[0].value === 1 || cards[1].value === 1));
  quiz.cur = { cards, up, answered: false };
  $("#bs-q-hand", root).innerHTML = `
    <div><div class="label" style="color:#cfe8d8;text-align:center">Dealer</div>${cardsHTML([up])}</div>
    <div class="vs">vs</div>
    <div><div class="label" style="color:#cfe8d8;text-align:center">You · ${handText(cards)}</div>${cardsHTML(cards)}</div>`;
  const allowed = allowedActions(cards, settings.rules, {});
  $("#bs-q-btns", root).innerHTML = ["H", "S", "D", "P", "R"].map(a =>
    `<button class="act" data-a="${a}" ${allowed.includes(a) ? "" : "disabled"}>${ACTION_NAMES[a]}<span class="kbd-hint">${a}</span></button>`).join("");
  $$("#bs-q-btns button", root).forEach(b => b.addEventListener("click", () => answer(b.dataset.a)));
  $("#bs-q-fb", root).innerHTML = "";
  renderQuizStats();
}
function answer(a) {
  const q = quiz.cur; if (q.answered) return; q.answered = true;
  const d = basicDecision(q.cards, q.up.value, settings.rules, {});
  quiz.n++;
  const fb = $("#bs-q-fb", root);
  if (a === d.action) {
    quiz.ok++; quiz.streak++; quiz.best = Math.max(quiz.best, quiz.streak);
    fb.innerHTML = `<span class="good">✓ Correct — ${ACTION_NAMES[a]}.</span>`;
  } else {
    quiz.streak = 0;
    const cost = ((d.evs[d.action] - d.evs[a]) * 100).toFixed(2);
    fb.innerHTML = `<span class="bad">✗ ${ACTION_NAMES[d.action]} is correct.</span> <span class="detail">${ACTION_NAMES[a]} costs about ${cost} units per 100 bet here.</span>`;
  }
  fb.innerHTML += ` <button id="bs-q-next" class="primary" style="margin-left:10px">Next ⏎</button>`;
  $("#bs-q-next", root).addEventListener("click", newQuestion);
  $$("#bs-q-btns button", root).forEach(b => { b.disabled = true; });
  renderQuizStats();
}
function renderQuizStats() {
  $("#bs-q-stats", root).innerHTML = `
    <div class="stat"><b>${quiz.n ? Math.round(100 * quiz.ok / quiz.n) : 0}%</b><span>accuracy (${quiz.ok}/${quiz.n})</span></div>
    <div class="stat"><b>${quiz.streak}</b><span>current streak</span></div>
    <div class="stat"><b>${quiz.best}</b><span>best streak</span></div>
    <div class="stat"><b style="font-size:.9rem">${rulesLabel(settings.rules)}</b><span>rules in use</span></div>`;
}
export function onShow() {}
