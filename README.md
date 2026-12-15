# blackjack

**Ultimate Blackjack Trainer** — a static site for learning basic strategy, Hi-Lo card counting and count-based deviations.
No build step, no dependencies: plain HTML, CSS and JavaScript modules, ready for GitHub Pages.

## Tabs

| Tab | What it does |
|---|---|
| **Basic Strategy** | Charts for your exact table rules (1/2/4/6/8 decks, H17/S17, double after split, late surrender). Click a cell to see the expected value of every option. Includes a quick keyboard quiz. |
| **Hi-Lo Counting** | Card tags, running → true count, the edge per true count, bet ramp settings (TC − 1 or a custom list), insurance, wonging. |
| **Deviations** | Illustrious 18, Fab 4 surrenders and an extended set, with S17 and H17 indices and an index quiz. |
| **Play Trainer** | A full table with 0–6 sloppy "casino" players. Grades every decision against basic strategy, or against Hi-Lo deviations + bet sizing + insurance + periodic count checks. |
| **Count Drill** | Timed table snapshots (running count + true count from the discard tray) and card-by-card deck drills (automatic or self-paced). Best times are saved in your browser. |
| **True Count & Betting** | Running count + discard tray → true count → bet (and insurance), timed. |

Keyboard: `H` `S` `D` `P` `R` for actions, `Y`/`N` for insurance, `Enter` to deal / continue, `Space` in the self-paced deck drill.

## Where the numbers come from

- **Basic strategy** is computed by `tools/bs_calc.py`, an exact composition-aware calculator (dealer peeks, 3:2, split to 4 hands,
  split aces get one card). Its 4–8 deck charts match the published Wizard of Odds charts cell for cell, including every H17 difference;
  4, 6 and 8 decks give identical charts. `tools/make_strategy_data.py` turns its output into `js/strategy-data.js`.
- **Index plays**: Illustrious 18 and Fab 4 (Don Schlesinger, *Blackjack Attack*, via Wizard of Odds); H17 values and the extended set
  from blackjacktrainer.fyi. Links are on the Deviations and Hi-Lo tabs.
- **Edge by true count** on the Hi-Lo tab comes from `tools/blackjack_hilo.c`, a C Monte Carlo simulator
  (`gcc -O3 -o blackjack_hilo tools/blackjack_hilo.c -lm`).

## Publish on GitHub Pages

1. Push this folder to GitHub.
2. In the repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, folder `/ (root)`.
3. The site appears at `https://<your-username>.github.io/<repo-name>/` after a minute or two.

To preview locally: `python3 -m http.server` in this folder, then open http://localhost:8000 (opening `index.html` directly
from disk won't work because browsers block JavaScript modules on `file://`).

---
For learning and entertainment. Card counting is legal in most places, but casinos can refuse play or ask counters to leave.
