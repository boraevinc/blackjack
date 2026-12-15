// True Count & Betting drill: running count + discard tray -> true count -> bet (and insurance).
import { settings, store, $, trayHTML, cardsHTML, fmtSigned, fmtTime } from "./app.js";
import { betUnits, tcForIndex, rampDescription, makeCard, rand } from "./engine.js";

const B = Object.assign({ decks: "rules", showNumber: false, showRamp: true, insurance: true }, store("bet") || {});
let root, cur = null, t0 = 0, timer = null;
const S = { n: 0, ok: 0, streak: 0, best: 0, time: 0 };

export function init(el) {
  root = el;
  el.innerHTML = `
    <div class="panel">
      <h2>True count &amp; betting drill</h2>
      <p>You're given the running count and a look at the discard tray. Work out the true count, then the bet your ramp calls for.
      When the dealer shows an ace you also decide on insurance (take it at TC ≥ +3).</p>
      <div class="row">
        <label class="f">Shoe size <select id="bd-decks"><option value="rules">use table rules</option><option value="mix">random 1 / 2 / 6 / 8</option>
          ${[1, 2, 6, 8].map(d => `<option value="${d}">${d} decks</option>`).join("")}</select></label>
        <label class="f"><input type="checkbox" id="bd-num"> Show decks remaining as a number</label>
        <label class="f"><input type="checkbox" id="bd-ramp"> Show my ramp</label>
        <label class="f"><input type="checkbox" id="bd-ins"> Include insurance decisions</label>
      </div>
      <p class="muted" id="bd-ramptext"></p>
    </div>
    <div class="felt" id="bd-felt" style="min-height:220px"></div>
    <div class="controls" id="bd-ctrl"></div>
    <div class="feedback" id="bd-fb"></div>
    <div class="panel" style="margin-top:14px"><h3>Session</h3><div class="stats" id="bd-stats"></div></div>`;
  const bind = (id, key) => {
    const e = $(id, root);
    if (e.type === "checkbox") e.checked = !!B[key]; else e.value = B[key];
    e.addEventListener("change", () => { B[key] = e.type === "checkbox" ? e.checked : e.value; store("bet", B); next(); });
  };
  bind("#bd-decks", "decks"); bind("#bd-num", "showNumber"); bind("#bd-ramp", "showRamp"); bind("#bd-ins", "insurance");
  document.addEventListener("keydown", e => {
    if (!root.classList.contains("active") || e.key !== "Enter") return;
    const b = $("#bd-submit", root) || $("#bd-next", root); if (b) { e.preventDefault(); b.click(); }
  });
  next();
}
export function onShow() { next(); }

function next() {
  clearInterval(timer);
  const decks = B.decks === "rules" ? settings.rules.decks : B.decks === "mix" ? [1, 2, 6, 8][rand(4)] : Number(B.decks);
  // decks dealt, to the nearest quarter deck, leaving at least half a deck
  const maxDealt = Math.max(0.25, decks * 0.85);
  const dealt = Math.round((Math.random() * maxDealt) * 4) / 4;
  const left = decks - dealt;
  // realistic running count: roughly normal with spread growing with cards seen
  const sd = Math.sqrt(dealt * 52) * 0.9;
  let rc = Math.round((Math.random() + Math.random() + Math.random() - 1.5) * 2 * sd + (Math.random() < 0.3 ? rand(8) : 0));
  const ins = B.insurance && rand(4) === 0;
  cur = { decks, dealt, left, rc, tc: rc / left, ins, done: false };
  $("#bd-ramptext", root).textContent = B.showRamp ? "Your ramp: " + rampDescription(settings.betting) + " · true counts compared " +
    ({ floor: "rounded down", round: "rounded to nearest", exact: "exactly" })[settings.tcMode] + " (change on the Hi-Lo tab)." : "";
  $("#bd-felt", root).innerHTML = `
    <div class="row" style="justify-content:center;gap:40px;align-items:center">
      <div style="text-align:center">${trayHTML(decks, dealt, 150)}<div class="muted" style="color:#cfe8d8">discard tray · ${decks}-deck shoe</div>
        ${B.showNumber ? `<div style="color:#fff"><b>${left}</b> decks left</div>` : ""}</div>
      <div style="text-align:center">
        <div class="label" style="color:#cfe8d8">Running count</div>
        <div class="tc-big" style="font-size:3rem">${fmtSigned(rc)}</div>
        ${ins ? `<div style="margin-top:8px"><div class="label" style="color:#cfe8d8">Dealer shows</div>${cardsHTML([makeCard("A", "♠"), null], { downIdx: 1 })}</div>` : ""}
      </div>
    </div>
    <div class="timer" id="bd-timer" style="text-align:center">0.0s</div>`;
  $("#bd-ctrl", root).innerHTML = `
    <label class="f" style="font-size:1rem">True count <input type="number" step="0.5" id="bd-tc" class="big"></label>
    <label class="f" style="font-size:1rem">Bet (units) <input type="number" id="bd-bet" class="big" min="1"></label>
    ${ins ? `<label class="f" style="font-size:1rem">Insurance <select id="bd-insv"><option value="">—</option><option value="Y">Take</option><option value="N">Decline</option></select></label>` : ""}
    <button class="primary" id="bd-submit">Check ⏎</button>`;
  $("#bd-fb", root).innerHTML = "";
  $("#bd-tc", root).focus();
  $("#bd-submit", root).addEventListener("click", check);
  t0 = performance.now();
  timer = setInterval(() => { const e = $("#bd-timer", root); if (e) e.textContent = fmtTime(performance.now() - t0); }, 100);
  stats();
}

function check() {
  if (!cur || cur.done) return; cur.done = true; clearInterval(timer);
  const ms = performance.now() - t0;
  const tcIn = Number($("#bd-tc", root).value), betIn = Number($("#bd-bet", root).value);
  const halfLeft = Math.max(0.5, Math.round(cur.left * 2) / 2);
  const candidates = [cur.tc, cur.rc / halfLeft];
  const tcOk = $("#bd-tc", root).value !== "" && candidates.some(x => Math.abs(tcIn - x) <= 0.5 || tcIn === tcForIndex(x, settings.tcMode));
  const bets = candidates.map(x => betUnits(x, settings.betting, settings.tcMode));
  const betOk = bets.includes(betIn);
  let insOk = true, insText = "";
  if (cur.ins) {
    const should = tcForIndex(cur.tc, settings.tcMode) >= 3 ? "Y" : "N";
    const v = $("#bd-insv", root).value;
    insOk = v === should;
    insText = ` · ${insOk ? '<span class="good">✓ insurance</span>' : `<span class="bad">✗ ${should === "Y" ? "take" : "decline"} insurance</span>`}`;
  }
  const ok = tcOk && betOk && insOk;
  S.n++; S.time += ms;
  if (ok) { S.ok++; S.streak++; S.best = Math.max(S.best, S.streak); } else S.streak = 0;
  $("#bd-fb", root).innerHTML = `${tcOk ? '<span class="good">✓ true count</span>' : `<span class="bad">✗ true count ≈ ${fmtSigned(cur.tc, 2)}</span>`}
    · ${betOk ? '<span class="good">✓ bet</span>' : `<span class="bad">✗ bet ${bets[0]}u</span>`}${insText}
    <span class="detail">— ${fmtSigned(cur.rc)} ÷ ${cur.left} decks = ${fmtSigned(cur.tc, 2)} (tray estimate ${halfLeft} → ${fmtSigned(cur.rc / halfLeft, 2)}). ${fmtTime(ms)}.</span>`;
  $("#bd-ctrl", root).innerHTML = `<button class="primary" id="bd-next">Next ⏎</button>`;
  $("#bd-next", root).addEventListener("click", next);
  stats();
}

function stats() {
  $("#bd-stats", root).innerHTML = `
    <div class="stat"><b>${S.n ? Math.round(100 * S.ok / S.n) : 0}%</b><span>all correct (${S.ok}/${S.n})</span></div>
    <div class="stat"><b>${S.streak}</b><span>streak (best ${S.best})</span></div>
    <div class="stat"><b>${S.n ? fmtTime(S.time / S.n) : "—"}</b><span>average time</span></div>`;
}
