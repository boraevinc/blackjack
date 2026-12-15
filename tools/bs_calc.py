"""
Run: python3 tools/bs_calc.py bs_evs.json   (about a minute)
Exact-ish blackjack basic strategy calculator (composition-aware, total-dependent output).

For every rule set it computes, for each 2-card starting hand and dealer upcard, the
expected value of stand / hit / double / split / surrender with the actual remaining
shoe composition (player's cards and dealer upcard removed), the dealer having peeked
for blackjack (US rules). Hard/soft totals are then aggregated over all 2-card
compositions that make that total (weighted by their probability), which is how
published "total-dependent" basic strategy charts are built.

Splits use the standard approximation: EV(split) = 2 * EV(one hand starting with the
pair card, both pair cards removed), no resplitting, split aces get one card each,
double after split according to the rule.

Output: JSON with, for each rule set and cell, the actions ordered best -> worst,
plus their EVs, so the site can fall back correctly (e.g. Double else Stand).
"""
import json, sys, itertools
from functools import lru_cache

RANKS = list(range(1, 11))   # 1 = ace, 10 = ten-valued

def make_shoe(decks):
    c = [0] * 11
    for r in range(1, 10): c[r] = 4 * decks
    c[10] = 16 * decks
    return tuple(c)

def remove(deck, card):
    l = list(deck); l[card] -= 1; return tuple(l)

def add_card(total, soft, card):
    """total counts an ace as 11 when soft; returns (total, soft)."""
    if card == 1:
        if total + 11 <= 21: return total + 11, True
        total += 1
    else:
        total += card
    if total > 21 and soft:
        total -= 10; soft = False
    return total, soft

def hand_of(cards):
    t, s = 0, False
    for c in cards: t, s = add_card(t, s, c)
    return t, s

# ---------------------------------------------------------------- dealer
H17 = False

@lru_cache(maxsize=None)
def dealer_dist(deck, total, soft):
    """Distribution of dealer final result from (total, soft) drawing from deck.
    Returns tuple probs for [17,18,19,20,21,bust]."""
    if total > 21: return (0, 0, 0, 0, 0, 1.0)
    if total >= 17 and not (H17 and total == 17 and soft):
        r = [0.0] * 6; r[total - 17] = 1.0; return tuple(r)
    n = sum(deck)
    acc = [0.0] * 6
    for c in RANKS:
        k = deck[c]
        if not k: continue
        p = k / n
        t, s = add_card(total, soft, c)
        d = dealer_dist(remove(deck, c), t, s)
        for i in range(6): acc[i] += p * d[i]
    return tuple(acc)

@lru_cache(maxsize=None)
def dealer_final(deck, up):
    """Dealer final distribution given upcard, conditioned on no dealer blackjack (peek)."""
    t0, s0 = add_card(0, False, up)
    n = sum(deck)
    excl = 10 if up == 1 else (1 if up == 10 else None)
    denom = n - (deck[excl] if excl else 0)
    acc = [0.0] * 6
    for c in RANKS:
        if c == excl or not deck[c]: continue
        p = deck[c] / denom
        t, s = add_card(t0, s0, c)
        d = dealer_dist(remove(deck, c), t, s)
        for i in range(6): acc[i] += p * d[i]
    return tuple(acc)

def hole_weights(deck, up):
    """Card draw probabilities for the player conditioned on dealer not having blackjack.
    Approximation used by most calculators: player draws from deck as-is (hole card
    unknown); the no-BJ conditioning is applied to dealer outcome only."""
    return deck

@lru_cache(maxsize=None)
def stand_ev(deck, total, up):
    if total > 21: return -1.0
    d = dealer_final(deck, up)
    ev = d[5]
    for i, v in enumerate(range(17, 22)):
        if total > v: ev += d[i]
        elif total < v: ev -= d[i]
    return ev

@lru_cache(maxsize=None)
def hit_ev(deck, total, soft, up):
    """EV of hitting once then playing optimally (hit/stand only)."""
    n = sum(deck); ev = 0.0
    for c in RANKS:
        k = deck[c]
        if not k: continue
        t, s = add_card(total, soft, c)
        d2 = remove(deck, c)
        if t > 21: v = -1.0
        else: v = max(stand_ev(d2, t, up), hit_ev(d2, t, s, up) if t < 21 else -9)
        ev += k / n * v
    return ev

def double_ev(deck, total, soft, up):
    n = sum(deck); ev = 0.0
    for c in RANKS:
        k = deck[c]
        if not k: continue
        t, s = add_card(total, soft, c)
        ev += k / n * stand_ev(remove(deck, c), t, up)
    return 2 * ev

def split_ev(deck, card, up, das):
    """deck has both pair cards and upcard removed."""
    n = sum(deck); ev = 0.0
    t0, s0 = add_card(0, False, card)
    for c in RANKS:
        k = deck[c]
        if not k: continue
        t, s = add_card(t0, s0, c)
        d2 = remove(deck, c)
        if card == 1:                       # split aces: one card, no blackjack
            v = stand_ev(d2, t, up)
        else:
            opts = [stand_ev(d2, t, up)]
            if t < 21: opts.append(hit_ev(d2, t, s, up))
            if das: opts.append(double_ev(d2, t, s, up))
            v = max(opts)
        ev += k / n * v
    return 2 * ev

UPS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 1]

def analyse(decks, h17):
    global H17
    H17 = h17
    for f in (dealer_dist, dealer_final, stand_ev, hit_ev): f.cache_clear()
    shoe = make_shoe(decks)
    out = {"hard": {}, "soft": {}, "pair_das": {}, "pair_nodas": {}}
    for up in UPS:
        d_up = remove(shoe, up)
        nu = sum(d_up)
        # all 2-card player compositions
        agg = {}
        for a in RANKS:
            for b in RANKS:
                if b < a: continue
                if a == b: w = d_up[a] * (d_up[a] - 1)
                else: w = 2 * d_up[a] * d_up[b]
                if w <= 0: continue
                t, s = hand_of([a, b])
                if t == 21 and s: continue                 # blackjack, no decision
                d = remove(remove(d_up, a), b)
                evs = {"S": stand_ev(d, t, up), "H": hit_ev(d, t, s, up),
                       "D": double_ev(d, t, s, up), "R": -0.5}
                if a == b:
                    d_sp = d
                    for das, key in ((True, "pair_das"), (False, "pair_nodas")):
                        e2 = dict(evs); e2["P"] = split_ev(d_sp, a, up, das)
                        out[key].setdefault(str(a), {})[str(up)] = e2
                    continue                                # pairs excluded from total charts
                kind = "soft" if s else "hard"
                cell = agg.setdefault((kind, t), {"S": 0, "H": 0, "D": 0, "R": 0, "w": 0})
                for k in "SHDR": cell[k] += w * evs[k]
                cell["w"] += w
        for (kind, t), cell in agg.items():
            evs = {k: cell[k] / cell["w"] for k in "SHDR"}
            out[kind].setdefault(str(t), {})[str(up)] = evs
    return out

if __name__ == "__main__":
    import time
    sys.setrecursionlimit(10000)
    res = {}
    for decks in (1, 2, 6):
        for h17 in (False, True):
            t0 = time.time()
            res[f"{decks}_{'H17' if h17 else 'S17'}"] = analyse(decks, h17)
            print(decks, h17, f"{time.time()-t0:.1f}s", file=sys.stderr)
    json.dump(res, open(sys.argv[1] if len(sys.argv) > 1 else "bs_evs.json", "w"))
