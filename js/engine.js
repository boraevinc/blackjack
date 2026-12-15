// Core blackjack engine: cards, shoe, hand values, basic strategy, Hi-Lo, deviations, betting.
import { EV } from "./strategy-data.js";

/* ------------------------------------------------------------------ rules */
export const DEFAULT_RULES = {
  decks: 6,          // 1, 2, 4, 6, 8
  h17: false,        // dealer hits soft 17
  das: true,         // double after split
  surrender: false,  // late surrender
  pen: 0.75,         // fraction of the shoe dealt before the cut card
};

export function rulesLabel(r) {
  return `${r.decks} deck${r.decks > 1 ? "s" : ""} · ${r.h17 ? "H17" : "S17"} · ${r.das ? "DAS" : "no DAS"} · ${r.surrender ? "late surrender" : "no surrender"}`;
}

function tableKey(r) {
  const d = r.decks === 1 ? 1 : r.decks === 2 ? 2 : 6;
  return `${d}_${r.h17 ? "H17" : "S17"}`;
}

/* ------------------------------------------------------------------ cards */
export const SUITS = ["♠", "♥", "♦", "♣"];
export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

export function cardValue(rank) {           // 1 = ace, 10 = any ten
  if (rank === "A") return 1;
  if (rank === "J" || rank === "Q" || rank === "K" || rank === "10") return 10;
  return Number(rank);
}
export function hiLo(rank) {
  const v = cardValue(rank);
  if (v >= 2 && v <= 6) return 1;
  if (v === 10 || v === 1) return -1;
  return 0;
}
export function makeCard(rank, suit) { return { rank, suit, value: cardValue(rank) }; }
export function upLabel(v) { return v === 1 ? "A" : String(v); }

export function rand(n) {                    // unbiased integer in [0, n)
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    const buf = new Uint32Array(1), lim = Math.floor(0x100000000 / n) * n;
    let x; do { globalThis.crypto.getRandomValues(buf); x = buf[0]; } while (x >= lim);
    return x % n;
  }
  return Math.floor(Math.random() * n);
}
export function shuffleInPlace(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export class Shoe {
  constructor(decks, pen = 0.75) { this.decks = decks; this.pen = pen; this.shuffle(); }
  shuffle() {
    this.cards = [];
    for (let d = 0; d < this.decks; d++) for (const s of SUITS) for (const r of RANKS) this.cards.push(makeCard(r, s));
    shuffleInPlace(this.cards);
    this.pos = 0; this.rc = 0; this.seen = 0;
    this.cut = Math.floor(this.cards.length * this.pen);
  }
  get total() { return this.cards.length; }
  get needsShuffle() { return this.pos >= this.cut; }
  draw() {
    if (this.pos >= this.cards.length) this.shuffle();          // safety net
    return this.cards[this.pos++];
  }
  see(card) { this.rc += hiLo(card.rank); this.seen++; }       // call when a card becomes visible
  get unseen() { return this.cards.length - this.seen; }
  get decksRemaining() { return this.unseen / 52; }
  get trueCount() { return this.rc / Math.max(this.decksRemaining, 0.25); }
}

/* ------------------------------------------------------------------ hands */
export function handValue(cards) {
  let total = 0, aces = 0;
  for (const c of cards) { total += c.value === 1 ? 11 : c.value; if (c.value === 1) aces++; }
  while (total > 21 && aces) { total -= 10; aces--; }
  return { total, soft: aces > 0, bust: total > 21 };
}
export function isBlackjack(cards) { return cards.length === 2 && handValue(cards).total === 21; }
export function handText(cards) {
  const v = handValue(cards);
  if (cards.length === 2 && cards[0].value === cards[1].value) return `${upLabel(cards[0].value)},${upLabel(cards[1].value)}`;
  return `${v.soft && v.total <= 21 ? "soft" : "hard"} ${v.total}`;
}

/* ------------------------------------------------------------------ basic strategy */
export const ACTION_NAMES = { H: "Hit", S: "Stand", D: "Double", P: "Split", R: "Surrender" };

/** EVs for each action for this hand. Returns {S,H,D,P?} (per original bet). */
function evsFor(cards, up, rules, canSplit) {
  const T = EV[tableKey(rules)], u = String(up);
  const v = handValue(cards);
  const isPair = cards.length === 2 && cards[0].value === cards[1].value;
  if (isPair) {
    const row = (rules.das ? T.pair_das : T.pair_nodas)[String(cards[0].value)][u];
    const e = { S: row.S, H: row.H, D: row.D };
    if (canSplit) e.P = row.P;
    return e;
  }
  if (v.soft) {
    if (v.total >= 21) return { S: 1, H: -1, D: -1 };
    if (v.total <= 12) return { S: -1, H: 1, D: -1 };        // soft 12 (A,A unsplit, multi-card)
    return { ...T.soft[String(v.total)][u] };
  }
  if (v.total >= 20) return { S: 1, H: -1, D: -1 };
  if (v.total <= 4) return { S: -1, H: 1, D: -1 };
  if (v.total === 20 || !T.hard[String(v.total)]) return { S: 1, H: -1, D: -1 };
  return { ...T.hard[String(v.total)][u] };
}

/** Allowed-action set for a hand. */
export function allowedActions(cards, rules, ctx = {}) {
  const two = cards.length === 2;
  const a = ["H", "S"];
  if (two && (!ctx.afterSplit || rules.das)) a.push("D");
  if (two && cards[0].value === cards[1].value && (ctx.hands ?? 1) < 4 && !ctx.splitAces) a.push("P");
  if (two && rules.surrender && !ctx.afterSplit) a.push("R");
  return a;
}

/** Basic strategy decision. ctx: {afterSplit, hands, splitAces}. Returns {action, order, evs}. */
export function basicDecision(cards, up, rules, ctx = {}) {
  const allowed = allowedActions(cards, rules, ctx);
  const evs = evsFor(cards, up, rules, allowed.includes("P"));
  if (allowed.includes("R")) evs.R = -0.5;
  const order = allowed.filter(a => evs[a] !== undefined).sort((a, b) => evs[b] - evs[a]);
  return { action: order[0], order, evs };
}

/** Chart cell code like published charts: H S D Ds P Rh Rs Rp */
export function chartCode(kind, row, up, rules) {
  const T = EV[tableKey(rules)], u = String(up);
  let evs;
  if (kind === "pair") {
    const r = (rules.das ? T.pair_das : T.pair_nodas)[String(row)][u]; evs = { ...r };
  } else if (kind === "soft") evs = { ...T.soft[String(row)][u] };
  else evs = T.hard[String(row)] ? { ...T.hard[String(row)][u] } : (row >= 17 ? { S: 1, H: -1, D: -1 } : { S: -1, H: 1, D: -1 });
  if (rules.surrender) evs.R = -0.5;
  const all = Object.keys(evs).sort((a, b) => evs[b] - evs[a]);
  const best = all[0];
  const noExtras = all.filter(a => a === "H" || a === "S");
  if (best === "D") return noExtras[0] === "H" ? "D" : "Ds";
  if (best === "R") { const n = all.filter(a => a !== "R" && a !== "D")[0]; return "R" + n.toLowerCase(); }
  return best;
}

/* ------------------------------------------------------------------ Hi-Lo deviations */
// Multi-deck Hi-Lo indices. "at" = play at true count >= index; "below" = play when lower.
// Sources: Illustrious 18 & Fab 4 (Don Schlesinger, Blackjack Attack, as republished by
// Wizard of Odds, S17 6D); H17 values and the extended set from blackjacktrainer.fyi.
// cond: 'nosurr' = only when surrender is not possible for this hand; 'surr' = surrender play.
export const DEVIATIONS = [
  // set, label, hand matcher, up, at, below, s17, h17, cond
  { set: "I18", n: 1, hand: "Insurance", kind: "ins", up: 1, at: "Take insurance", below: "Decline", s17: 3, h17: 3 },
  { set: "I18", n: 2, hand: "16", kind: "hard", total: 16, up: 10, at: "S", below: "H", s17: 0, h17: 0, cond: "nosurr" },
  { set: "I18", n: 3, hand: "15", kind: "hard", total: 15, up: 10, at: "S", below: "H", s17: 4, h17: 4, cond: "nosurr" },
  { set: "I18", n: 4, hand: "10,10", kind: "pair", pair: 10, up: 5, at: "P", below: "S", s17: 5, h17: 5 },
  { set: "I18", n: 5, hand: "10,10", kind: "pair", pair: 10, up: 6, at: "P", below: "S", s17: 4, h17: 4 },
  { set: "I18", n: 6, hand: "10", kind: "hard", total: 10, up: 10, at: "D", below: "H", s17: 4, h17: 4 },
  { set: "I18", n: 7, hand: "12", kind: "hard", total: 12, up: 3, at: "S", below: "H", s17: 2, h17: 2 },
  { set: "I18", n: 8, hand: "12", kind: "hard", total: 12, up: 2, at: "S", below: "H", s17: 3, h17: 3 },
  { set: "I18", n: 9, hand: "11", kind: "hard", total: 11, up: 1, at: "D", below: "H", s17: 1, h17: -1 },
  { set: "I18", n: 10, hand: "9", kind: "hard", total: 9, up: 2, at: "D", below: "H", s17: 1, h17: 1 },
  { set: "I18", n: 11, hand: "10", kind: "hard", total: 10, up: 1, at: "D", below: "H", s17: 4, h17: 3 },
  { set: "I18", n: 12, hand: "9", kind: "hard", total: 9, up: 7, at: "D", below: "H", s17: 3, h17: 3 },
  { set: "I18", n: 13, hand: "16", kind: "hard", total: 16, up: 9, at: "S", below: "H", s17: 5, h17: 5, cond: "nosurr" },
  { set: "I18", n: 14, hand: "13", kind: "hard", total: 13, up: 2, at: "S", below: "H", s17: -1, h17: -1 },
  { set: "I18", n: 15, hand: "12", kind: "hard", total: 12, up: 4, at: "S", below: "H", s17: 0, h17: 0 },
  { set: "I18", n: 16, hand: "12", kind: "hard", total: 12, up: 5, at: "S", below: "H", s17: -2, h17: -2 },
  { set: "I18", n: 17, hand: "12", kind: "hard", total: 12, up: 6, at: "S", below: "H", s17: -1, h17: -3 },
  { set: "I18", n: 18, hand: "13", kind: "hard", total: 13, up: 3, at: "S", below: "H", s17: -2, h17: -2 },
  { set: "Fab4", n: 1, hand: "14", kind: "hard", total: 14, up: 10, at: "R", below: "—", s17: 3, h17: 3, cond: "surr" },
  { set: "Fab4", n: 2, hand: "15", kind: "hard", total: 15, up: 10, at: "R", below: "—", s17: 0, h17: 0, cond: "surr" },
  { set: "Fab4", n: 3, hand: "15", kind: "hard", total: 15, up: 9, at: "R", below: "—", s17: 2, h17: 2, cond: "surr" },
  { set: "Fab4", n: 4, hand: "15", kind: "hard", total: 15, up: 1, at: "R", below: "—", s17: 1, h17: -1, cond: "surr" },
  { set: "Ext", hand: "8", kind: "hard", total: 8, up: 6, at: "D", below: "H", s17: 2, h17: 2 },
  { set: "Ext", hand: "16", kind: "hard", total: 16, up: 8, at: "R", below: "—", s17: 4, h17: 4, cond: "surr" },
  { set: "Ext", hand: "16", kind: "hard", total: 16, up: 1, at: "S", below: "H", s17: 5, h17: 3, cond: "nosurr" },
  { set: "Ext", hand: "15", kind: "hard", total: 15, up: 1, at: "S", below: "H", s17: null, h17: 5, cond: "nosurr" },
  { set: "Ext", hand: "A,6 (soft 17)", kind: "soft", total: 17, up: 2, at: "D", below: "H", s17: 1, h17: 1 },
  { set: "Ext", hand: "A,8 (soft 19)", kind: "soft", total: 19, up: 4, at: "D", below: "S", s17: 3, h17: 3 },
  { set: "Ext", hand: "A,8 (soft 19)", kind: "soft", total: 19, up: 5, at: "D", below: "S", s17: 1, h17: 1 },
  { set: "Ext", hand: "A,8 (soft 19)", kind: "soft", total: 19, up: 6, at: "D", below: "S", s17: 1, h17: 0 },
  { set: "Ext", hand: "A,9 (soft 20)", kind: "soft", total: 20, up: 5, at: "D", below: "S", s17: 5, h17: 5 },
  { set: "Ext", hand: "A,9 (soft 20)", kind: "soft", total: 20, up: 6, at: "D", below: "S", s17: 5, h17: 4 },
  { set: "Ext", hand: "9,9", kind: "pair", pair: 9, up: 7, at: "P", below: "S", s17: 3, h17: 3 },
];

export function indexFor(dev, rules) { return rules.h17 ? dev.h17 : dev.s17; }

export function insuranceIndex(rules) { return 3; }

/** Round a true count according to the chosen convention. */
export function tcForIndex(tc, mode = "floor") {
  if (mode === "exact") return tc;
  if (mode === "round") return Math.round(tc);
  return Math.floor(tc + 1e-9);
}

/**
 * Correct play including Hi-Lo deviations.
 * sets: {I18:true, Fab4:true, Ext:false}. Returns {action, basic, deviation|null, note}.
 */
export function countDecision(cards, up, rules, tc, ctx = {}, sets = { I18: true, Fab4: true, Ext: false }, tcMode = "floor") {
  const basic = basicDecision(cards, up, rules, ctx);
  const allowed = allowedActions(cards, rules, ctx);
  const v = handValue(cards);
  const isPair = cards.length === 2 && cards[0].value === cards[1].value;
  const t = tcForIndex(tc, tcMode);
  const active = DEVIATIONS.filter(d => sets[d.set] && d.kind !== "ins" && d.up === up && indexFor(d, rules) !== null);
  const matches = d => {
    if (d.kind === "pair") return isPair && cards[0].value === d.pair && allowed.includes("P");
    if (isPair && basic.action === "P") return false;     // splitting takes priority over total plays
    if (d.kind === "soft") return v.soft && v.total === d.total;
    return !v.soft && v.total === d.total;
  };
  const cands = active.filter(matches);
  const canR = allowed.includes("R");

  // 1) pair split indices
  for (const d of cands.filter(d => d.kind === "pair")) {
    const idx = indexFor(d, rules);
    return t >= idx ? { action: "P", basic: basic.action, deviation: d, note: `split at TC ≥ ${fmtIdx(idx)}` }
                    : { action: basic.order.find(a => a !== "P"), basic: basic.action, deviation: d, note: `don't split below ${fmtIdx(idx)}` };
  }
  // 2) surrender indices
  const surr = cands.filter(d => d.cond === "surr");
  let excludeR = false;
  if (canR && surr.length) {
    const d = surr[0], idx = indexFor(d, rules);
    if (t >= idx) return { action: "R", basic: basic.action, deviation: d, note: `surrender at TC ≥ ${fmtIdx(idx)}` };
    excludeR = true;
  }
  const order = basic.order.filter(a => !(excludeR && a === "R"));
  if (order[0] === "R") return { action: "R", basic: basic.action, deviation: null, note: "" };
  // 3) stand / double / hit indices
  for (const d of cands.filter(d => d.cond !== "surr")) {
    if (d.cond === "nosurr" && canR) continue;
    const idx = indexFor(d, rules);
    let a = t >= idx ? d.at : d.below;
    if (a === "D" && !allowed.includes("D")) a = d.below === "S" ? "S" : "H";
    return { action: a, basic: basic.action, deviation: d, note: `${ACTION_NAMES[d.at].toLowerCase()} at TC ≥ ${fmtIdx(idx)}` };
  }
  const fallback = excludeR && surr.length ? surr[0] : null;
  return { action: order[0], basic: basic.action, deviation: fallback,
           note: fallback ? `surrender only at TC ≥ ${fmtIdx(indexFor(fallback, rules))}` : "" };
}

export function fmtIdx(i) { return i > 0 ? `+${i}` : String(i); }

/* ------------------------------------------------------------------ betting */
export const DEFAULT_BETTING = { mode: "tcMinus1", maxUnits: 8, custom: "1,1,2,4,6,8" };

/** Units to bet for a true count. custom list = bets for TC<=0, 1, 2, 3, ... (last repeats). */
export function betUnits(tc, betting = DEFAULT_BETTING, tcMode = "floor") {
  const t = tcForIndex(tc, tcMode);
  if (betting.mode === "custom") {
    const list = String(betting.custom).split(",").map(x => Math.max(1, Number(x) || 1));
    const i = Math.max(0, Math.min(t, list.length - 1));
    return list[i];
  }
  return Math.max(1, Math.min(betting.maxUnits, t - 1));
}

export function rampDescription(betting) {
  if (betting.mode === "custom") {
    const l = String(betting.custom).split(",");
    return l.map((u, i) => `TC ${i === 0 ? "≤0" : (i === l.length - 1 ? `≥${i}` : i)}: ${u}u`).join(" · ");
  }
  return `bet (true count − 1) units, min 1, max ${betting.maxUnits}`;
}

/* ------------------------------------------------------------------ dealer */
export function dealerShouldHit(cards, rules) {
  const v = handValue(cards);
  if (v.total < 17) return true;
  return v.total === 17 && v.soft && rules.h17;
}
