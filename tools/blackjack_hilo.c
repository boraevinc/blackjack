/*
 * blackjack_hilo.c — Monte Carlo blackjack simulator with Hi-Lo card counting
 *
 * Build:  gcc -O3 -march=native -o blackjack_hilo blackjack_hilo.c -lm
 * Run:    ./blackjack_hilo [options]
 *
 * Options
 *   -d N    number of decks in the shoe              (default 6)
 *   -n N    number of rounds to play                 (default 10,000,000)
 *   -p F    penetration: fraction dealt before reshuffle (default 0.75)
 *   -s N    max bet in units (1 = flat betting)      (default 12)
 *   -R LIST bet ramp in units: bet at TC<=1, TC 2, TC 3, ... (last entry
 *           covers all higher counts), e.g. -R 1,2,4,8,12 (the default)
 *   -D 0|1  use Hi-Lo playing deviations (Illustrious 18) (default 1)
 *   -H      dealer hits soft 17 (default: stands on all 17s)
 *   -r SEED random seed (default: time-based)
 *   -t FILE write bankroll trajectory (CSV) to FILE
 *   -c FILE write per-true-count stats (CSV) to FILE
 *   -S 1|0  strategy: 1 = the chart's basic strategy + deviations (default),
 *           0 = built-in basic strategy + Illustrious 18
 *   -M N    bankroll mode: simulate N players, each playing -n rounds
 *   -B $    starting bankroll in dollars (bankroll mode, default 1000)
 *   -U $    table minimum = 1 betting unit in dollars (bankroll mode, default 100)
 *   -P FILE write sample bankroll paths for the first 40 players (CSV)
 *   -E 0|1|2 European no-hole-card: 0 = off (dealer peeks), 1 = ENHC with the
 *           normal chart, 2 = ENHC with no-hole-card adjustments (hit 11 vs 10/A,
 *           don't split 8,8 or A,A vs A)
 *   -b X    blackjack payout (1.5 = 3:2 default, 1.2 = 6:5)
 *   -I 1|0  take insurance at TC >= +3 when deviations are on (default 1;
 *           insurance is not on the chart)
 *
 * Rules simulated: 3:2 blackjack, dealer peeks for blackjack, double on any
 * first two cards, double after split allowed, split up to 4 hands, split
 * aces get one card each, no surrender. One player, heads-up with the dealer.
 *
 * Counting: Hi-Lo (2-6 = +1, 7-9 = 0, 10-A = -1). Cards are counted only when
 * they become visible (the dealer's hole card is counted when it is turned
 * over). True count = running count / decks remaining.
 *
 * Bet ramp (in units, capped at -s):  TC<=1: 1,  TC 2: 2,  TC 3: 4,  TC 4: 8,
 * TC>=5: max.  With -s 1 every bet is 1 unit (flat betting).
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <unistd.h>

/* ---------------- Random numbers: xoshiro256** ---------------- */
static uint64_t rng_s[4];

static inline uint64_t rotl(uint64_t x, int k) { return (x << k) | (x >> (64 - k)); }

static uint64_t rng_next(void) {
    uint64_t result = rotl(rng_s[1] * 5, 7) * 9;
    uint64_t t = rng_s[1] << 17;
    rng_s[2] ^= rng_s[0]; rng_s[3] ^= rng_s[1];
    rng_s[1] ^= rng_s[2]; rng_s[0] ^= rng_s[3];
    rng_s[2] ^= t;        rng_s[3] = rotl(rng_s[3], 45);
    return result;
}

static void rng_seed(uint64_t seed) {           /* splitmix64 to fill state */
    for (int i = 0; i < 4; i++) {
        uint64_t z = (seed += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        rng_s[i] = z ^ (z >> 31);
    }
}

/* Unbiased integer in [0, n) (rejection sampling, no modulo bias). */
static uint32_t rng_below(uint32_t n) {
    uint64_t limit = UINT64_MAX - (UINT64_MAX % n);
    uint64_t x;
    do { x = rng_next(); } while (x >= limit);
    return (uint32_t)(x % n);
}

/* ---------------- Shoe and count ---------------- */
/* Card values: 2..9, 10 for any ten-valued card, 11 for an ace. */
static const int HILO[12] = {0, 0, +1, +1, +1, +1, +1, 0, 0, 0, -1, -1};

typedef struct {
    uint8_t *cards;
    int ncards, pos, cut;
    int rc;                     /* running count */
} Shoe;

static void shoe_init(Shoe *s, int decks, double pen) {
    s->ncards = decks * 52;
    s->cards = malloc(s->ncards);
    int k = 0;
    for (int d = 0; d < decks; d++)
        for (int suit = 0; suit < 4; suit++) {
            for (int v = 2; v <= 9; v++) s->cards[k++] = v;
            for (int t = 0; t < 4; t++) s->cards[k++] = 10;   /* 10 J Q K */
            s->cards[k++] = 11;                               /* ace */
        }
    s->cut = (int)(pen * s->ncards);
    s->rc = 0;
    s->pos = s->ncards;         /* force a shuffle before the first round */
}

static void shoe_shuffle(Shoe *s) {             /* Fisher–Yates */
    for (int i = s->ncards - 1; i > 0; i--) {
        int j = rng_below(i + 1);
        uint8_t t = s->cards[i]; s->cards[i] = s->cards[j]; s->cards[j] = t;
    }
    s->pos = 0;
    s->rc = 0;
}

static void shoe_shuffle(Shoe *s);
static inline int draw(Shoe *s, int visible) {
    /* Safety net for tiny shoes: if a round runs past the last card, reshuffle
     * (cards already on the table are reused; happens very rarely). */
    if (s->pos >= s->ncards) shoe_shuffle(s);
    int c = s->cards[s->pos++];
    if (visible) s->rc += HILO[c];
    return c;
}

static inline double true_count(const Shoe *s) {
    double decks_left = (s->ncards - s->pos) / 52.0;
    return s->rc / decks_left;
}

/* ---------------- Hand evaluation ---------------- */
static inline int hand_total(const uint8_t *c, int n, int *soft) {
    int total = 0, aces = 0;
    for (int i = 0; i < n; i++) { total += c[i]; if (c[i] == 11) aces++; }
    while (total > 21 && aces) { total -= 10; aces--; }
    *soft = (aces > 0);
    return total;
}

/* ---------------- Strategy ---------------- */
enum { HIT, STAND, DOUBLE, SPLIT };

/* Multi-deck basic strategy (DAS, no surrender) plus, if devs != 0,
 * the Hi-Lo "Illustrious 18" index plays. `up` is the dealer upcard (2..11). */
static int decide(const uint8_t *c, int n, int up, double tc,
                  int can_double, int can_split, int devs, int h17) {
    int soft;
    int total = hand_total(c, n, &soft);
    #define DBL_OR(x) (can_double ? DOUBLE : (x))

    if (can_split) {
        switch (c[0]) {
        case 11: return SPLIT;
        case 10:
            if (devs && up == 5 && tc >= 5) return SPLIT;
            if (devs && up == 6 && tc >= 4) return SPLIT;
            return STAND;
        case 9:  if ((up >= 2 && up <= 6) || up == 8 || up == 9) return SPLIT; return STAND;
        case 8:  return SPLIT;
        case 7:  if (up <= 7) return SPLIT; break;
        case 6:  if (up <= 6) return SPLIT; break;
        case 5:  break;                               /* play as hard 10 */
        case 4:  if (up == 5 || up == 6) return SPLIT; break;
        case 3: case 2: if (up <= 7) return SPLIT; break;
        }
    }

    if (soft) {
        if (total >= 20) return STAND;
        if (total == 19) return (h17 && up == 6) ? DBL_OR(STAND) : STAND;
        if (total == 18) {
            if (up >= 3 && up <= 6) return DBL_OR(STAND);
            if (up == 2) return h17 ? DBL_OR(STAND) : STAND;
            if (up == 7 || up == 8) return STAND;
            return HIT;
        }
        if (total == 17) return (up >= 3 && up <= 6) ? DBL_OR(HIT) : HIT;
        if (total >= 15) return (up >= 4 && up <= 6) ? DBL_OR(HIT) : HIT;
        if (total >= 13) return (up >= 5 && up <= 6) ? DBL_OR(HIT) : HIT;
        return HIT;
    }

    /* hard totals */
    if (total >= 17) return STAND;
    if (total == 16) {
        if (up <= 6) return STAND;
        if (devs && up == 10 && tc >= 0) return STAND;
        if (devs && up == 9 && tc >= 5) return STAND;
        return HIT;
    }
    if (total == 15) {
        if (up <= 6) return STAND;
        if (devs && up == 10 && tc >= 4) return STAND;
        return HIT;
    }
    if (total == 14) return up <= 6 ? STAND : HIT;
    if (total == 13) {
        if (up > 6) return HIT;
        if (devs && up == 2 && tc < -1) return HIT;
        if (devs && up == 3 && tc < -2) return HIT;
        return STAND;
    }
    if (total == 12) {
        if (devs) {
            if (up == 2) return tc >= 3 ? STAND : HIT;
            if (up == 3) return tc >= 2 ? STAND : HIT;
            if (up == 4) return tc >= 0 ? STAND : HIT;
            if (up == 5) return tc >= -2 ? STAND : HIT;
            if (up == 6) return tc >= -1 ? STAND : HIT;
            return HIT;
        }
        return (up >= 4 && up <= 6) ? STAND : HIT;
    }
    if (total == 11) {
        if (up <= 10) return DBL_OR(HIT);
        if (h17 || (devs && tc >= 1)) return DBL_OR(HIT);
        return HIT;
    }
    if (total == 10) {
        if (up <= 9) return DBL_OR(HIT);
        if (devs && up == 10 && tc >= 4) return DBL_OR(HIT);
        if (devs && up == 11 && tc >= 4) return DBL_OR(HIT);
        return HIT;
    }
    if (total == 9) {
        if (up >= 3 && up <= 6) return DBL_OR(HIT);
        if (devs && up == 2 && tc >= 1) return DBL_OR(HIT);
        if (devs && up == 7 && tc >= 3) return DBL_OR(HIT);
        return HIT;
    }
    return HIT;
    #undef DBL_OR
}


static int g_enhc = 0;         /* 1 = European no hole card, 2 = ENHC + adjusted strategy */

/* Strategy from the user's chart (left = basic, right = Hi-Lo deviations).
 * "X+" cells: take the shown action when TC >= X.
 * "X-" cells (12 vs 4/5/6): stand when TC >= X, otherwise hit. */
static int decide_chart(const uint8_t *c, int n, int up, double tc,
                        int can_double, int can_split, int devs) {
    int soft;
    int total = hand_total(c, n, &soft);
    if (g_enhc == 2) {   /* no hole card: don't put extra money out vs 10/A */
        if (can_split && c[0] == 11 && up == 11) return HIT;
        if (can_split && c[0] == 8 && up == 11) return HIT;
        if (!soft && total == 11 && (up == 10 || up == 11)) return HIT;
    }
    #define DBL_OR(x) (can_double ? DOUBLE : (x))
    #define IDX(x) (devs && tc >= (x))

    if (can_split) {
        switch (c[0]) {
        case 11: return SPLIT;
        case 10:
            if (up == 4 && IDX(7)) return SPLIT;
            if (up == 5 && IDX(5)) return SPLIT;
            if (up == 6 && IDX(5)) return SPLIT;
            return STAND;
        case 9:  if ((up >= 2 && up <= 6) || up == 8 || up == 9) return SPLIT; return STAND;
        case 8:  return SPLIT;
        case 7:  if (up <= 7) return SPLIT; break;
        case 6:  if (up <= 6) return SPLIT; break;           /* vs 2 = Ydas; DAS on */
        case 5:  break;
        case 4:  if (up == 5 || up == 6) return SPLIT; break; /* Ydas */
        case 3: case 2: if (up <= 7) return SPLIT; break;     /* vs 2,3 = Ydas */
        }
    }

    if (soft) {
        if (total >= 20) return STAND;
        if (total == 19) {                                     /* A,8 */
            if (up == 4 && IDX(3)) return DBL_OR(STAND);
            if ((up == 5 || up == 6) && IDX(1)) return DBL_OR(STAND);
            return STAND;
        }
        if (total == 18) {                                     /* A,7 */
            if (up <= 6) return DBL_OR(STAND);
            if (up == 7 || up == 8) return STAND;
            if (up == 11 && IDX(1)) return STAND;
            return HIT;
        }
        if (total == 17) return (up >= 3 && up <= 6) ? DBL_OR(HIT) : HIT;
        if (total >= 15) return (up >= 4 && up <= 6) ? DBL_OR(HIT) : HIT;
        if (total >= 13) return (up >= 5 && up <= 6) ? DBL_OR(HIT) : HIT;
        return HIT;
    }

    if (total >= 17) return STAND;
    if (total == 16) {
        if (up <= 6) return STAND;
        if (up == 9 && IDX(5)) return STAND;
        if (up == 10 && IDX(0)) return STAND;
        return HIT;
    }
    if (total == 15) {
        if (up <= 6) return STAND;
        if (up == 10 && IDX(4)) return STAND;
        return HIT;
    }
    if (total >= 13) return up <= 6 ? STAND : HIT;
    if (total == 12) {
        if (up == 2) return IDX(4) ? STAND : HIT;
        if (up == 3) return IDX(2) ? STAND : HIT;
        if (up >= 4 && up <= 6) {
            if (!devs) return STAND;
            int idx = (up == 4) ? 0 : -1;
            return tc >= idx ? STAND : HIT;
        }
        return HIT;
    }
    if (total == 11) {
        if (up <= 10) return DBL_OR(HIT);
        return IDX(1) ? DBL_OR(HIT) : HIT;
    }
    if (total == 10) {
        if (up <= 9) return DBL_OR(HIT);
        if (up == 10 && IDX(7)) return DBL_OR(HIT);
        if (up == 11 && IDX(4)) return DBL_OR(HIT);
        return HIT;
    }
    if (total == 9) {
        if (up >= 3 && up <= 6) return DBL_OR(HIT);
        if (up == 2 && IDX(1)) return DBL_OR(HIT);
        if (up == 7 && IDX(3)) return DBL_OR(HIT);
        return HIT;
    }
    if (total == 8) {
        if (up == 5 && IDX(4)) return DBL_OR(HIT);
        if (up == 6 && IDX(2)) return DBL_OR(HIT);
        return HIT;
    }
    return HIT;
    #undef DBL_OR
    #undef IDX
}

static int g_chart = 1;        /* 1 = user's chart, 0 = built-in Illustrious 18 set */
static int g_insurance = 1;    /* take insurance at TC >= +3 */
static double g_bj_pay = 1.5;   /* blackjack payout: 1.5 = 3:2, 1.2 = 6:5 */
static double g_budget = 1e300; /* money available for extra wagers this round (bankroll mode) */

/* Bet ramp: g_ramp[0] is the bet at TC <= +1, g_ramp[1] at TC +2, g_ramp[2] at +3, ...
 * the last entry applies to every higher count. Set with -R "1,2,4,8,12". */
static int g_ramp[16] = {1, 2, 4, 8, 12};
static int g_ramp_n = 5;

static int bet_for(double tc, int max_bet) {
    if (max_bet <= 1) return 1;                     /* flat betting */
    int t = (int)floor(tc);
    int i = t <= 1 ? 0 : t - 1;
    if (i >= g_ramp_n) i = g_ramp_n - 1;
    int b = g_ramp[i];
    return b > max_bet ? max_bet : b;
}

/* ---------------- One round ---------------- */
typedef struct { uint8_t c[24]; int n; double bet; int split_aces; } Hand;

/* Plays one round; returns net result in units. *wagered gets total money put
 * on the table (initial bet + splits + doubles + insurance). */
static double play_round(Shoe *s, double bet, double tc, int devs, int h17,
                         double *wagered) {
    double net = 0;
    *wagered = bet;

    int p1 = draw(s, 1), up = draw(s, 1), p2 = draw(s, 1), hole = draw(s, 0);
    int player_bj = (p1 + p2 == 21);
    int dealer_bj = (up + hole == 21);

    /* Insurance: Illustrious 18 #1 — take it at TC >= +3 */
    if (devs && g_insurance && up == 11 && tc >= 3) {
        double ins = bet / 2;
        if (ins <= g_budget) {
            g_budget -= ins;
            *wagered += ins;
            net += dealer_bj ? 2 * ins : -ins;
        }
    }
    if (dealer_bj && !g_enhc) {            /* dealer peeks and shows blackjack */
        s->rc += HILO[hole];
        return net + (player_bj ? 0 : -bet);
    }
    if (player_bj) {
        s->rc += HILO[hole];
        return net + (dealer_bj ? 0 : g_bj_pay * bet);   /* (ENHC: dealer BJ pushes it) */
    }

    Hand hands[4];
    int nh = 1;
    hands[0].c[0] = p1; hands[0].c[1] = p2; hands[0].n = 2;
    hands[0].bet = bet; hands[0].split_aces = 0;

    for (int i = 0; i < nh; i++) {
        Hand *h = &hands[i];
        for (;;) {
            if (h->n == 1) {                       /* second card after a split */
                h->c[h->n++] = draw(s, 1);
                if (h->split_aces) break;          /* one card only on split aces */
            }
            int soft, total = hand_total(h->c, h->n, &soft);
            if (total >= 21) break;
            int affordable = (h->bet <= g_budget);
            int can_double = (h->n == 2 && affordable);
            int can_split  = (h->n == 2 && h->c[0] == h->c[1] && nh < 4 && affordable);
            double tc_now = true_count(s);
            int a = g_chart ? decide_chart(h->c, h->n, up, tc_now, can_double, can_split, devs)
                            : decide(h->c, h->n, up, tc_now, can_double, can_split, devs, h17);
            if (a == SPLIT) {
                Hand *nhand = &hands[nh++];
                nhand->c[0] = h->c[1]; nhand->n = 1; nhand->bet = h->bet;
                nhand->split_aces = h->split_aces = (h->c[0] == 11);
                h->n = 1;
                *wagered += h->bet;
                g_budget -= h->bet;
                continue;
            }
            if (a == HIT)    { h->c[h->n++] = draw(s, 1); continue; }
            if (a == DOUBLE) { *wagered += h->bet; g_budget -= h->bet; h->bet *= 2; h->c[h->n++] = draw(s, 1); break; }
            break;                                  /* STAND */
        }
    }

    /* Dealer turns over the hole card, then plays if any hand is still live */
    s->rc += HILO[hole];
    int any_live = 0, soft;
    for (int i = 0; i < nh; i++)
        if (hand_total(hands[i].c, hands[i].n, &soft) <= 21) any_live = 1;

    uint8_t d[24]; int dn = 2; d[0] = up; d[1] = hole;
    int dt = hand_total(d, dn, &soft);
    if (any_live) {
        while (dt < 17 || (h17 && dt == 17 && soft)) {
            d[dn++] = draw(s, 1);
            dt = hand_total(d, dn, &soft);
        }
    }

    if (dealer_bj) {                        /* ENHC: dealer's second card makes blackjack */
        for (int i = 0; i < nh; i++) net -= hands[i].bet;
        return net;
    }
    for (int i = 0; i < nh; i++) {
        int pt = hand_total(hands[i].c, hands[i].n, &soft);
        double b = hands[i].bet;
        if (pt > 21)            net -= b;
        else if (dt > 21)       net += b;
        else if (pt > dt)       net += b;
        else if (pt < dt)       net -= b;
    }
    return net;
}


/* ---------------- Bankroll ("month") mode ----------------
 * Simulates `players` independent people. Each starts with `bankroll` dollars,
 * plays `rounds` rounds at a table whose minimum bet is `unit` dollars, sizing
 * bets with the same ramp (in units of `unit`, never more than they have).
 * Doubles, splits and insurance happen only if the money is there.
 * A player who can no longer cover the table minimum is busted and stops. */
static int cmp_dbl(const void *a, const void *b) {
    double x = *(const double *)a, y = *(const double *)b;
    return (x > y) - (x < y);
}

static void run_month(Shoe *shoe, long long players, long long rounds, double bankroll,
                      double unit, int max_bet, int devs, int h17,
                      const char *paths_csv, int n_paths, int path_every) {
    double *final = malloc(sizeof(double) * players);
    long long busted = 0, profit = 0;
    double sum_final = 0, sum_rounds_played = 0;
    FILE *pf = paths_csv ? fopen(paths_csv, "w") : NULL;
    if (pf) fprintf(pf, "player,round,bankroll\n");

    for (long long p = 0; p < players; p++) {
        shoe_shuffle(shoe);                     /* each player sits at a fresh shoe */
        double bank = bankroll, peak_drop = 0;
        long long r;
        if (pf && p < n_paths) fprintf(pf, "%lld,0,%.0f\n", p, bank);
        for (r = 1; r <= rounds; r++) {
            if (bank < unit) { busted++; break; }
            if (shoe->pos >= shoe->cut) shoe_shuffle(shoe);
            double tc = true_count(shoe);
            double bet = bet_for(tc, max_bet) * unit;
            if (bet > bank) bet = floor(bank / unit) * unit;   /* can't bet what you don't have */
            g_budget = bank - bet;
            double wag;
            bank += play_round(shoe, bet, tc, devs, h17, &wag);
            if (bank < peak_drop) peak_drop = bank;
            if (pf && p < n_paths && (r % path_every == 0 || bank < unit))
                fprintf(pf, "%lld,%lld,%.0f\n", p, r, bank);
        }
        sum_rounds_played += (r > rounds ? rounds : r - 1);
        final[p] = bank;
        sum_final += bank;
        if (bank > bankroll) profit++;
    }
    g_budget = 1e300;
    if (pf) fclose(pf);

    qsort(final, players, sizeof(double), cmp_dbl);
    #define PCT(q) final[(long long)((q) * (players - 1))]
    printf("bankroll mode: start=$%.0f  table min=$%.0f  max bet=$%.0f  rounds=%lld  players=%lld  deviations=%s\n",
           bankroll, unit, unit * max_bet, rounds, players, devs ? "on" : "off");
    printf("  busted (can't cover min bet): %.2f%%\n", 100.0 * busted / players);
    printf("  finished with a profit      : %.2f%%\n", 100.0 * profit / players);
    printf("  mean final bankroll         : $%.0f  (mean profit $%+.0f)\n",
           sum_final / players, sum_final / players - bankroll);
    printf("  avg rounds actually played  : %.0f\n", sum_rounds_played / players);
    printf("  final bankroll percentiles  : 5%%=$%.0f 25%%=$%.0f 50%%=$%.0f 75%%=$%.0f 95%%=$%.0f 99%%=$%.0f\n",
           PCT(0.05), PCT(0.25), PCT(0.50), PCT(0.75), PCT(0.95), PCT(0.99));
    #undef PCT
    free(final);
}

/* ---------------- Main ---------------- */
#define TC_MIN (-10)
#define TC_MAX 10
#define NB (TC_MAX - TC_MIN + 1)

int main(int argc, char **argv) {
    int decks = 6, max_bet = 12, devs = 1, h17 = 0;
    long long rounds = 10000000LL;
    double pen = 0.75;
    uint64_t seed = (uint64_t)time(NULL) ^ ((uint64_t)getpid() << 32);
    const char *traj_path = NULL, *tc_path = NULL, *paths_csv = NULL;
    long long players = 0;
    double bankroll = 1000, unit = 100;

    int opt;
    while ((opt = getopt(argc, argv, "d:n:p:s:D:Hr:t:c:S:I:M:B:U:P:R:E:b:")) != -1) {
        switch (opt) {
        case 'd': decks = atoi(optarg); break;
        case 'n': rounds = atoll(optarg); break;
        case 'p': pen = atof(optarg); break;
        case 's': max_bet = atoi(optarg); break;
        case 'D': devs = atoi(optarg); break;
        case 'H': h17 = 1; break;
        case 'r': seed = strtoull(optarg, NULL, 10); break;
        case 't': traj_path = optarg; break;
        case 'c': tc_path = optarg; break;
        case 'S': g_chart = atoi(optarg); break;
        case 'I': g_insurance = atoi(optarg); break;
        case 'E': g_enhc = atoi(optarg); break;
        case 'b': g_bj_pay = atof(optarg); break;
        case 'M': players = atoll(optarg); break;
        case 'B': bankroll = atof(optarg); break;
        case 'U': unit = atof(optarg); break;
        case 'P': paths_csv = optarg; break;
        case 'R': {
            g_ramp_n = 0;
            char *tok = strtok(optarg, ",");
            while (tok && g_ramp_n < 16) { g_ramp[g_ramp_n++] = atoi(tok); tok = strtok(NULL, ","); }
            max_bet = 0;
            for (int i = 0; i < g_ramp_n; i++) if (g_ramp[i] > max_bet) max_bet = g_ramp[i];
            break;
        }
        default:
            fprintf(stderr, "usage: %s [-d decks] [-n rounds] [-p pen] [-s maxbet] "
                            "[-D 0|1] [-H] [-r seed] [-t traj.csv] [-c tc.csv]\n", argv[0]);
            return 1;
        }
    }
    if (decks < 1 || pen <= 0 || pen >= 1) { fprintf(stderr, "bad arguments\n"); return 1; }

    rng_seed(seed);
    Shoe shoe;
    shoe_init(&shoe, decks, pen);

    if (players > 0) {
        run_month(&shoe, players, rounds, bankroll, unit, max_bet, devs, h17,
                  paths_csv, 40, 10);
        free(shoe.cards);
        return 0;
    }

    FILE *traj = traj_path ? fopen(traj_path, "w") : NULL;
    long long traj_every = rounds / 2000; if (traj_every < 1) traj_every = 1;
    if (traj) fprintf(traj, "round,bankroll_units\n0,0\n");

    double sum = 0, sumsq = 0, total_initial = 0, total_wagered = 0;
    long long n_win = 0, n_push = 0, n_loss = 0, n_pbj = 0;
    long long tc_rounds[NB] = {0};
    double tc_net[NB] = {0}, tc_bet[NB] = {0};

    for (long long r = 1; r <= rounds; r++) {
        if (shoe.pos >= shoe.cut) shoe_shuffle(&shoe);
        double tc = true_count(&shoe);
        double bet = bet_for(tc, max_bet);
        double wag;
        double net = play_round(&shoe, bet, tc, devs, h17, &wag);

        sum += net; sumsq += net * net;
        if (net > 0) n_win++; else if (net < 0) n_loss++; else n_push++;
        if (net == g_bj_pay * bet) n_pbj++;
        total_initial += bet; total_wagered += wag;

        int b = (int)floor(tc);
        if (b < TC_MIN) b = TC_MIN;
        if (b > TC_MAX) b = TC_MAX;
        tc_rounds[b - TC_MIN]++; tc_net[b - TC_MIN] += net; tc_bet[b - TC_MIN] += bet;

        if (traj && r % traj_every == 0) fprintf(traj, "%lld,%.1f\n", r, sum);
    }
    if (traj) fclose(traj);

    double mean = sum / rounds;
    double sd = sqrt(sumsq / rounds - mean * mean);
    double se = sd / sqrt((double)rounds);

    printf("strategy=%s  decks=%d  pen=%.2f  rules=%s  max_bet=%d  deviations=%s  insurance=%s  rounds=%lld  seed=%llu\n",
           g_chart ? "chart" : "I18", decks, pen, h17 ? "H17" : "S17", max_bet, devs ? "on" : "off",
           (devs && g_insurance) ? "TC>=3" : "never",
           rounds, (unsigned long long)seed);
    printf("  net result          : %+.0f units\n", sum);
    printf("  mean per round      : %+.5f units  (95%% CI %+.5f .. %+.5f)\n",
           mean, mean - 1.96 * se, mean + 1.96 * se);
    printf("  SD per round        : %.4f units\n", sd);
    printf("  rounds won / pushed / lost: %.2f%% / %.2f%% / %.2f%%  (paid blackjacks %.2f%%)\n",
           100.0 * n_win / rounds, 100.0 * n_push / rounds, 100.0 * n_loss / rounds,
           100.0 * n_pbj / rounds);
    printf("  avg initial bet     : %.4f units\n", total_initial / rounds);
    printf("  edge / initial bet  : %+.3f%%  (95%% CI %+.3f%% .. %+.3f%%)\n",
           100 * sum / total_initial,
           100 * (mean - 1.96 * se) / (total_initial / rounds),
           100 * (mean + 1.96 * se) / (total_initial / rounds));
    printf("  edge / total wagered: %+.3f%%\n", 100 * sum / total_wagered);
    if (mean > 0)
        printf("  N0 (rounds for mean = 1 SD): %.0f\n", (sd / mean) * (sd / mean));

    if (tc_path) {
        FILE *f = fopen(tc_path, "w");
        fprintf(f, "true_count,rounds,freq,edge_per_unit_bet\n");
        for (int i = 0; i < NB; i++)
            if (tc_rounds[i])
                fprintf(f, "%d,%lld,%.6f,%.6f\n", i + TC_MIN, tc_rounds[i],
                        (double)tc_rounds[i] / rounds, tc_net[i] / tc_bet[i]);
        fclose(f);
    }
    free(shoe.cards);
    return 0;
}
