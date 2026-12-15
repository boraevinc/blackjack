// Play Trainer: a full table with sloppy bot players. Grades your plays, bets, insurance and count.
import { settings, onSettings, store, $, $$, cardsHTML, trayHTML, fmtSigned } from "./app.js";
import { Shoe, handValue, isBlackjack, basicDecision, countDecision, allowedActions, dealerShouldHit,
         ACTION_NAMES, upLabel, handText, betUnits, tcForIndex, rand, rampDescription, fmtIdx } from "./engine.js";

const BOT_NAMES = ["Ali", "Mia", "Deniz", "Sam", "Elif", "Jon", "Zoe", "Can"];
const SPEEDS = { fast: 120, normal: 380, slow: 750 };
const P = Object.assign({ bots: 3, seat: 2, mode: "basic", gradeBets: true, showCount: false, askEvery: 5,
  sloppy: 30, speed: "normal", autoCorrect: false }, store("play") || {});

let root, shoe, seats = [], dealer = [], holeHidden = true, phase = "idle", pending = null, round = 0, msg = "";
const S = { dec: 0, decOk: 0, bet: 0, betOk: 0, ins: 0, insOk: 0, cnt: 0, cntOk: 0, units: 0, rounds: 0, wagered: 0 };
const mistakes = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const speed = () => SPEEDS[P.speed] ?? 380;
const saveP = () => store("play", P);

export function init(el) {
  root = el;
  el.innerHTML = `
    <div class="panel">
      <div class="row">
        <label class="f">Other players <select id="pl-bots">${[0, 1, 2, 3, 4, 5, 6].map(n => `<option>${n}</option>`).join("")}</select></label>
        <label class="f">Your seat <select id="pl-seat"></select></label>
        <label class="f">Grade me on
          <select id="pl-mode"><option value="basic">Basic strategy</option><option value="count">Hi-Lo: deviations + bets + insurance</option></select></label>
        <label class="f">Other players' sloppiness <input type="range" id="pl-sloppy" min="0" max="80" step="5"> <span id="pl-sloppy-v"></span></label>
        <label class="f">Speed <select id="pl-speed"><option value="fast">fast</option><option value="normal">normal</option><option value="slow">slow</option></select></label>
      </div>
      <div class="row" style="margin-top:8px" id="pl-count-opts">
        <label class="f"><input type="checkbox" id="pl-gradebets"> Grade my bet size (${"ramp on Hi-Lo tab"})</label>
        <label class="f">Ask for the count every <select id="pl-ask"><option value="0">never</option>${[1, 3, 5, 10].map(n => `<option value="${n}">${n} rounds</option>`).join("")}</select></label>
        <label class="f"><input type="checkbox" id="pl-show"> Show running/true count</label>
      </div>
      <div class="row" style="margin-top:8px">
        <label class="f"><input type="checkbox" id="pl-autofix"> After a mistake, play the correct move instead of mine</label>
        <button id="pl-reset">Reset stats</button>
        <button id="pl-newshoe">New shoe</button>
      </div>
    </div>
    <div class="felt" id="pl-felt"></div>
    <div class="feedback" id="pl-fb"></div>
    <div class="controls" id="pl-ctrl"></div>
    <div class="grid2" style="margin-top:14px">
      <div class="panel"><h3>Your session</h3><div class="stats" id="pl-stats"></div></div>
      <div class="panel"><h3>Mistakes</h3><div class="log" id="pl-log"><span class="muted">None yet.</span></div></div>
    </div>`;

  const bind = (id, key, conv = v => v, ev = "change") => {
    const e = $(id, root);
    if (e.type === "checkbox") e.checked = !!P[key]; else e.value = P[key];
    e.addEventListener(ev, () => { P[key] = conv(e.type === "checkbox" ? e.checked : e.value); saveP(); syncOpts(); });
  };
  bind("#pl-bots", "bots", Number); bind("#pl-mode", "mode"); bind("#pl-sloppy", "sloppy", Number, "input");
  bind("#pl-speed", "speed"); bind("#pl-gradebets", "gradeBets"); bind("#pl-ask", "askEvery", Number);
  bind("#pl-show", "showCount"); bind("#pl-autofix", "autoCorrect");
  $("#pl-seat", root).addEventListener("change", e => { P.seat = Number(e.target.value); saveP(); if (phase === "idle" || phase === "done") buildSeats(); render(); });
  $("#pl-bots", root).addEventListener("change", () => { if (phase === "idle" || phase === "done") { buildSeats(); render(); } });
  $("#pl-reset", root).addEventListener("click", () => { Object.keys(S).forEach(k => S[k] = 0); mistakes.length = 0; renderStats(); });
  $("#pl-newshoe", root).addEventListener("click", () => { if (phase === "idle" || phase === "done") { newShoe(); render(); toIdle(); } });
  document.addEventListener("keydown", onKey);
  onSettings(() => { if (phase === "idle" || phase === "done") { newShoe(); render(); toIdle(); } });

  newShoe(); syncOpts(); buildSeats(); render(); toIdle(); renderStats();
}
export function onShow() { render(); }

function syncOpts() {
  P.seat = Math.min(P.seat, P.bots + 1);
  $("#pl-seat", root).innerHTML = Array.from({ length: P.bots + 1 }, (_, i) =>
    `<option value="${i + 1}" ${P.seat === i + 1 ? "selected" : ""}>${i + 1}${i === 0 ? " (first base)" : i === P.bots ? " (third base)" : ""}</option>`).join("");
  $("#pl-sloppy-v", root).textContent = P.sloppy + "% mistakes";
  $("#pl-count-opts", root).style.opacity = P.mode === "count" ? 1 : 0.45;
  render();
}

function newShoe() { const r = settings.rules; shoe = new Shoe(r.decks, r.pen); msg = `New ${r.decks}-deck shoe — running count 0.`; }

function buildSeats() {
  seats = [];
  const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
  for (let i = 0; i < P.bots + 1; i++) {
    const you = i === P.seat - 1;
    seats.push({ you, name: you ? "You" : names[i % names.length], hands: [], bet: 1, insured: false });
  }
}

/* ------------------------------------------------------------------ rendering */
function seatHTML(seat, si) {
  const active = pending && pending.seat === si;
  const hands = seat.hands.length ? seat.hands.map((h, hi) => {
    const v = handValue(h.cards);
    const tot = h.cards.length ? `<span class="total-pill">${v.soft && v.total < 21 ? "soft " : ""}${v.total}</span>` : "";
    const res = h.result ? `<div class="res ${h.net > 0 ? "good" : h.net < 0 ? "bad" : ""}">${h.result}</div>` : "";
    return `<div class="hand${active && pending.hand === hi ? " active" : ""}">${cardsHTML(h.cards, { sm: seat.hands.length > 2 })}
      <div>${tot} <span class="chip">${h.bet}</span></div>${res}</div>`;
  }).join("") : `<div class="cards"></div>`;
  return `<div class="seat${seat.you ? " you" : ""}${active ? " turn" : ""}"><div class="label">${seat.name}${seat.insured ? " · insured" : ""}</div><div class="hands">${hands}</div></div>`;
}

function render() {
  if (!root || !shoe) return;
  const dv = handValue(holeHidden ? dealer.slice(0, 1) : dealer);
  const dealtDecks = shoe.pos / 52;
  const hud = P.showCount ? `RC <b>${fmtSigned(shoe.rc)}</b> · TC <b>${fmtSigned(shoe.trueCount, 1)}</b> · ${shoe.decksRemaining.toFixed(1)} decks unseen` : "";
  $("#pl-felt", root).innerHTML = `
    <div class="shoe-info">${trayHTML(shoe.decks, Math.min(dealtDecks, shoe.decks), 80)}<div>discard</div><div style="margin-top:4px">${hud}</div></div>
    <div class="dealer-area">
      <div class="label">Dealer ${dealer.length ? `<span class="total-pill">${holeHidden ? upLabel(dealer[0].value) : (dv.soft && dv.total < 21 ? "soft " : "") + dv.total}</span>` : ""}</div>
      ${cardsHTML(dealer, { downIdx: holeHidden ? 1 : -1 })}
      <div class="muted" style="color:#cfe8d8;font-size:.78rem">${settings.rules.h17 ? "Dealer hits soft 17" : "Dealer stands on all 17s"} · Blackjack pays 3 to 2 · Insurance pays 2 to 1</div>
    </div>
    <div class="felt-msg">${msg}</div>
    <div class="seats">${seats.map(seatHTML).join("")}</div>`;
}

function setControls(html) { $("#pl-ctrl", root).innerHTML = html; }
function feedback(html) { $("#pl-fb", root).innerHTML = html; }

/* ------------------------------------------------------------------ flow */
function toIdle() {
  phase = "idle";
  const graded = P.mode === "count" && P.gradeBets;
  setControls(graded
    ? `<label class="f" style="font-size:1rem">Your bet (units) <input type="number" id="pl-betin" class="big" min="1" max="100" value="1"></label>
       <button class="primary" id="pl-deal">Deal ⏎</button>`
    : `<button class="primary" id="pl-deal">Deal ⏎</button>`);
  $("#pl-deal", root).addEventListener("click", deal);
  const bi = $("#pl-betin", root); if (bi) { bi.focus(); bi.select(); }
}

function onKey(e) {
  if (!root.classList.contains("active")) return;
  if (e.key === "Enter") {
    const b = $("#pl-deal", root) || $("#pl-next", root) || $("#pl-countsubmit", root);
    if (b) { e.preventDefault(); b.click(); }
    return;
  }
  if (e.target.tagName === "INPUT") return;
  const k = e.key.toUpperCase();
  const b = $(`#pl-ctrl button[data-a="${k}"]`, root);
  if (b && !b.disabled) b.click();
}

async function deal() {
  if (phase !== "idle" && phase !== "done") return;
  phase = "dealing"; round++;
  if (seats.length !== P.bots + 1) buildSeats();
  if (shoe.needsShuffle) { shoe.shuffle(); msg = "Cut card reached — shuffling. Running count back to 0."; render(); await sleep(speed() * 2); }
  msg = "";
  // ---- bets
  const tc = shoe.trueCount;
  const you = seats.find(s => s.you);
  let yourBet = 1;
  if (P.mode === "count" && P.gradeBets) {
    yourBet = Math.max(1, Number($("#pl-betin", root)?.value) || 1);
    const want = betUnits(tc, settings.betting, settings.tcMode);
    S.bet++;
    if (yourBet === want) { S.betOk++; feedback(`<span class="good">✓ Bet ${yourBet}u is right</span> <span class="detail">(TC ${fmtSigned(tc, 1)} → ${want}u)</span>`); }
    else { feedback(`<span class="bad">✗ Bet ${want}u, not ${yourBet}u</span> <span class="detail">— true count was ${fmtSigned(tc, 1)} (RC ${fmtSigned(shoe.rc)} ÷ ${shoe.decksRemaining.toFixed(1)} decks). Ramp: ${rampDescription(settings.betting)}.</span>`);
      logMistake(`Bet ${yourBet}u at TC ${fmtSigned(tc, 1)} → should be ${want}u`); }
  } else feedback("");
  for (const s of seats) { s.hands = [{ cards: [], bet: s.you ? yourBet : 1 + rand(4) }]; s.insured = false; }
  dealer = []; holeHidden = true;
  setControls(""); render();

  // ---- deal two passes
  for (let pass = 0; pass < 2; pass++) {
    for (const s of seats) { const c = shoe.draw(); shoe.see(c); s.hands[0].cards.push(c); render(); await sleep(speed() * 0.45); }
    const c = shoe.draw(); if (pass === 0) shoe.see(c); dealer.push(c); render(); await sleep(speed() * 0.45);
  }
  const up = dealer[0].value;

  // ---- insurance
  if (up === 1) {
    msg = "Dealer shows an ace — insurance?"; render();
    for (const s of seats) if (!s.you && rand(100) < P.sloppy / 3) { s.insured = true; s.insBet = s.hands[0].bet / 2; }
    const take = await ask(`<button class="act" data-a="Y">Take insurance<span class="kbd-hint">Y</span></button><button class="act" data-a="N">No insurance<span class="kbd-hint">N</span></button>`);
    you.insured = take === "Y"; you.insBet = you.hands[0].bet / 2;
    const tcNow = shoe.trueCount;
    const should = P.mode === "count" ? tcForIndex(tcNow, settings.tcMode) >= 3 : false;
    S.ins++;
    if ((take === "Y") === should) { S.insOk++; feedback(`<span class="good">✓ ${should ? "Take" : "Decline"} insurance</span> <span class="detail">${P.mode === "count" ? `(TC ${fmtSigned(tcNow, 1)}; index +3)` : "(basic strategy never insures)"}</span>`); }
    else { feedback(`<span class="bad">✗ Should ${should ? "take" : "decline"} insurance</span> <span class="detail">${P.mode === "count" ? `TC ${fmtSigned(tcNow, 1)}; insure at +3 or higher.` : "Basic strategy never takes insurance or even money."}</span>`);
      logMistake(`Insurance at TC ${fmtSigned(tcNow, 1)}: ${take === "Y" ? "took" : "declined"} → should ${should ? "take" : "decline"}`); }
    msg = ""; render();
  }

  // ---- dealer peek
  if ((up === 1 || up === 10) && isBlackjack(dealer)) {
    holeHidden = false; shoe.see(dealer[1]); msg = "Dealer has blackjack."; render();
    settle(true); return finishRound();
  }
  if (up === 1 || up === 10) { msg = "Dealer checks — no blackjack."; render(); await sleep(speed()); msg = ""; }

  // ---- players
  for (let si = 0; si < seats.length; si++) await playSeat(si);
  pending = null;

  // ---- dealer
  holeHidden = false; shoe.see(dealer[1]); render(); await sleep(speed());
  const live = seats.some(s => s.hands.some(h => !h.done || (!h.bust && !h.surrendered && !h.natural)));
  if (live) while (dealerShouldHit(dealer, settings.rules)) { const c = shoe.draw(); shoe.see(c); dealer.push(c); render(); await sleep(speed()); }
  settle(false);
  finishRound();
}

function ask(buttonsHTML) {
  return new Promise(resolve => {
    setControls(buttonsHTML);
    pending = { ...(pending || {}), resolve };
    $$("#pl-ctrl button", root).forEach(b => b.addEventListener("click", () => { pending.resolve = null; resolve(b.dataset.a); }));
  });
}

async function playSeat(si) {
  const seat = seats[si];
  for (let hi = 0; hi < seat.hands.length; hi++) {
    const h = seat.hands[hi];
    pending = { seat: si, hand: hi };
    if (h.cards.length === 2 && isBlackjack(h.cards) && !h.fromSplit) { h.natural = true; h.done = true; continue; }
    for (;;) {
      if (h.cards.length === 1) {               // second card for a split hand
        const c = shoe.draw(); shoe.see(c); h.cards.push(c); render(); await sleep(speed() * 0.6);
        if (h.splitAces) { h.done = true; break; }
      }
      const v = handValue(h.cards);
      if (v.total >= 21) { h.done = true; h.bust = v.total > 21; break; }
      const ctx = { afterSplit: !!h.fromSplit, hands: seat.hands.length, splitAces: !!h.splitAces };
      const up = dealer[0].value;
      let a;
      if (seat.you) {
        render();
        const allowed = allowedActions(h.cards, settings.rules, ctx);
        a = await ask(["H", "S", "D", "P", "R"].map(x =>
          `<button class="act" data-a="${x}" ${allowed.includes(x) ? "" : "disabled"}>${ACTION_NAMES[x]}<span class="kbd-hint">${x}</span></button>`).join(""));
        a = grade(h, ctx, a);
      } else {
        render(); await sleep(speed());
        a = botAction(h.cards, up, ctx);
      }
      setControls("");
      if (a === "H") { const c = shoe.draw(); shoe.see(c); h.cards.push(c); render(); await sleep(speed() * 0.5); continue; }
      if (a === "S") { h.done = true; break; }
      if (a === "R") { h.done = true; h.surrendered = true; break; }
      if (a === "D") { h.bet *= 2; h.doubled = true; const c = shoe.draw(); shoe.see(c); h.cards.push(c); h.done = true; h.bust = handValue(h.cards).total > 21; render(); await sleep(speed() * 0.6); break; }
      if (a === "P") {
        const aces = h.cards[0].value === 1;
        const nh = { cards: [h.cards.pop()], bet: h.bet, fromSplit: true, splitAces: aces };
        h.fromSplit = true; h.splitAces = aces;
        seat.hands.splice(hi + 1, 0, nh);
        render(); await sleep(speed() * 0.5);
        continue;
      }
    }
    render();
  }
}

function grade(h, ctx, a) {
  const up = dealer[0].value, r = settings.rules;
  const tc = shoe.trueCount;
  let correct, note = "";
  if (P.mode === "count") {
    const d = countDecision(h.cards, up, r, tc, ctx, settings.devSets, settings.tcMode);
    correct = d.action;
    if (d.deviation) note = `Index play: ${d.deviation.hand} vs ${upLabel(up)} — ${d.note}. `;
    if (d.basic !== d.action) note += `Basic strategy would ${ACTION_NAMES[d.basic].toLowerCase()}.`;
  } else correct = basicDecision(h.cards, up, r, ctx).action;
  S.dec++;
  const where = `${handText(h.cards)} vs ${upLabel(up)}${P.mode === "count" ? ` at TC ${fmtSigned(tc, 1)}` : ""}`;
  if (a === correct) { S.decOk++; feedback(`<span class="good">✓ ${ACTION_NAMES[a]}</span> <span class="detail">${where}. ${note}</span>`); }
  else {
    feedback(`<span class="bad">✗ ${ACTION_NAMES[correct]}, not ${ACTION_NAMES[a]}</span> <span class="detail">— ${where}. ${note}</span>`);
    logMistake(`${where}: you ${ACTION_NAMES[a].toLowerCase()} → ${ACTION_NAMES[correct].toLowerCase()}${note ? " (" + note.trim() + ")" : ""}`);
    if (P.autoCorrect) a = correct;
  }
  renderStats();
  return a;
}

/** Sloppy-but-plausible casino player. */
function botAction(cards, up, ctx) {
  const r = settings.rules;
  const allowed = allowedActions(cards, r, ctx);
  const basic = basicDecision(cards, up, r, ctx).action;
  if (rand(100) >= P.sloppy) return basic;
  const v = handValue(cards);
  let a = basic;
  if (basic === "D") a = v.soft && v.total >= 18 ? "S" : "H";                // scared to double
  else if (basic === "P") a = cards[0].value === 8 && up >= 9 ? "S" : "H";   // won't split 8s vs big cards
  else if (basic === "R") a = "H";
  else if (basic === "H") {
    if (!v.soft && v.total >= 12 && v.total <= 16) a = "S";                 // "never bust"
    else if (v.soft && v.total >= 17) a = "S";                              // stands on soft 17/18
    else if (!v.soft && v.total === 11 && allowed.includes("D")) a = "D";
  } else if (basic === "S") {
    if (!v.soft && v.total >= 12 && v.total <= 13) a = "H";                // hits 12-13 vs small cards
    else if (cards.length === 2 && cards[0].value === 10 && cards[1].value === 10 && allowed.includes("P") && rand(4) === 0) a = "P";
  }
  return allowed.includes(a) ? a : (allowed.includes(basic) ? basic : "S");
}

function settle(dealerBJ) {
  const dv = handValue(dealer);
  for (const s of seats) {
    for (const h of s.hands) {
      let net;
      const v = handValue(h.cards);
      const natural = h.natural || (h.cards.length === 2 && isBlackjack(h.cards) && !h.fromSplit);
      if (dealerBJ) net = natural ? 0 : -h.bet;
      else if (h.surrendered) net = -h.bet / 2;
      else if (v.total > 21) net = -h.bet;
      else if (natural) net = 1.5 * h.bet;
      else if (dv.total > 21 || v.total > dv.total) net = h.bet;
      else if (v.total < dv.total) net = -h.bet;
      else net = 0;
      h.net = net;
      h.result = dealerBJ ? (natural ? "Push" : "Lose") : h.surrendered ? "Surrender −½" : v.total > 21 ? "Bust" :
        natural ? "Blackjack +1½" : net > 0 ? "Win" : net < 0 ? "Lose" : "Push";
      if (s.you) { S.units += net; S.wagered += h.bet; }
    }
    if (s.insured) {
      if (s.you) S.units += dealerBJ ? 2 * s.insBet : -s.insBet;
    }
  }
  S.rounds++;
}

async function finishRound() {
  pending = null; phase = "done"; render(); renderStats();
  if (P.mode === "count" && P.askEvery > 0 && S.rounds % P.askEvery === 0) await countCheck();
  if (shoe.needsShuffle) { shoe.shuffle(); msg = "Cut card reached — the dealer shuffles. Running count back to 0."; render(); }
  setControls(`${P.mode === "count" && P.gradeBets
    ? `<label class="f" style="font-size:1rem">Next bet (units) <input type="number" id="pl-betin" class="big" min="1" max="100" value="1"></label>` : ""}
    <button class="primary" id="pl-deal">Next round ⏎</button>`);
  $("#pl-deal", root).addEventListener("click", deal);
  const bi = $("#pl-betin", root); if (bi) { bi.focus(); bi.select(); }
}

function countCheck() {
  return new Promise(resolve => {
    setControls(`<label class="f" style="font-size:1rem">Running count <input type="number" id="pl-rc" class="big"></label>
      <label class="f" style="font-size:1rem">True count <input type="number" step="0.5" id="pl-tc" class="big"></label>
      <button class="primary" id="pl-countsubmit">Check ⏎</button>`);
    $("#pl-rc", root).focus();
    $("#pl-countsubmit", root).addEventListener("click", () => {
      const rc = Number($("#pl-rc", root).value), tcIn = Number($("#pl-tc", root).value);
      const tc = shoe.trueCount;
      const rcOk = rc === shoe.rc, tcOk = Math.abs(tcIn - tc) <= 0.5 || tcIn === Math.floor(tc);
      S.cnt++; if (rcOk && tcOk) S.cntOk++;
      feedback(`${rcOk ? '<span class="good">✓ RC</span>' : `<span class="bad">✗ RC is ${fmtSigned(shoe.rc)}</span>`} ·
        ${tcOk ? '<span class="good">✓ TC</span>' : `<span class="bad">✗ TC ≈ ${fmtSigned(tc, 1)}</span>`}
        <span class="detail">(${shoe.decksRemaining.toFixed(2)} decks unseen)</span>`);
      if (!rcOk || !tcOk) logMistake(`Count check: you said RC ${rc}, TC ${tcIn} → RC ${fmtSigned(shoe.rc)}, TC ${fmtSigned(tc, 1)}`);
      renderStats(); resolve();
    });
  });
}

function logMistake(t) {
  mistakes.unshift(`<div><span class="muted">R${round}</span> ${t}</div>`);
  if (mistakes.length > 40) mistakes.pop();
  $("#pl-log", root).innerHTML = mistakes.join("");
}

function renderStats() {
  const pct = (a, b) => (b ? Math.round(100 * a / b) + "%" : "—");
  $("#pl-stats", root).innerHTML = `
    <div class="stat"><b>${pct(S.decOk, S.dec)}</b><span>plays correct (${S.decOk}/${S.dec})</span></div>
    ${P.mode === "count" ? `<div class="stat"><b>${pct(S.betOk, S.bet)}</b><span>bets correct (${S.betOk}/${S.bet})</span></div>
    <div class="stat"><b>${pct(S.cntOk, S.cnt)}</b><span>count checks (${S.cntOk}/${S.cnt})</span></div>` : ""}
    <div class="stat"><b>${pct(S.insOk, S.ins)}</b><span>insurance calls (${S.insOk}/${S.ins})</span></div>
    <div class="stat"><b class="${S.units > 0 ? "good" : S.units < 0 ? "bad" : ""}">${fmtSigned(S.units, 1)}</b><span>units won over ${S.rounds} rounds</span></div>`;
}
