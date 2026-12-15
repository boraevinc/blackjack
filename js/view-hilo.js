// Hi-Lo counting reference tab.
import { settings, onSettings, saveSettings, $, cardHTML, trayHTML, fmtSigned } from "./app.js";
import { makeCard, betUnits, rampDescription, tcForIndex } from "./engine.js";

// Player edge by true count (rounded down), 6 decks S17 DAS, basic strategy, flat bet.
// Simulated with the site author's C simulator, 200 million rounds.
const EDGE_BY_TC = [[-4, -2.15], [-3, -1.60], [-2, -1.09], [-1, -0.61], [0, -0.17], [1, 0.41], [2, 0.80], [3, 1.21], [4, 1.71], [5, 2.11], [6, 2.48]];
let root;

export function init(el) {
  root = el;
  const c = (r, s) => cardHTML(makeCard(r, s), { sm: true });
  el.innerHTML = `
  <div class="grid2">
    <div class="panel">
      <h2>1 · Tag every card</h2>
      <p>Hi-Lo is the most widely used counting system: a balanced, level-one count (a full deck adds up to exactly 0).</p>
      <table class="data">
        <tr><th>Cards</th><th>Value</th><th>Why</th></tr>
        <tr><td><div class="cards spread">${c("2", "♣")}${c("3", "♥")}${c("4", "♠")}${c("5", "♦")}${c("6", "♣")}</div></td><td class="good"><b>+1</b></td><td>Small cards help the dealer complete stiff hands. When they leave, the shoe gets better for you.</td></tr>
        <tr><td><div class="cards spread">${c("7", "♠")}${c("8", "♥")}${c("9", "♣")}</div></td><td><b>0</b></td><td>Roughly neutral.</td></tr>
        <tr><td><div class="cards spread">${c("10", "♦")}${c("J", "♠")}${c("Q", "♥")}${c("K", "♣")}${c("A", "♠")}</div></td><td class="bad"><b>−1</b></td><td>Tens and aces are your cards: blackjacks (paid 3:2 only to you), strong doubles, dealer busts.</td></tr>
      </table>
      <p class="muted">Tip: cancel pairs. A 5 and a K together are 0 — count cards in pairs and only add up what's left.</p>
    </div>
    <div class="panel">
      <h2>2 · Running count → true count</h2>
      <p>The <b>running count (RC)</b> is the sum of the tags of every card you have seen since the shuffle.
      A running count of +6 means something very different with 1 deck left than with 5, so convert it:</p>
      <p class="callout"><b>True count = running count ÷ decks remaining</b></p>
      <p>Estimate the decks remaining by looking at the <b>discard tray</b> (decks dealt) and subtracting from the shoe size.
      Most counters estimate to the nearest half deck, which is plenty accurate.</p>
      <div class="row" style="align-items:flex-start">
        <div>
          <div class="row"><label class="f">Running count <input type="number" id="hl-rc" value="7"></label></div>
          <div class="row" style="margin-top:6px"><label class="f">Decks dealt <input type="range" id="hl-dealt" min="0" max="5.5" step="0.5" value="2.5"> <span id="hl-dealt-v"></span></label></div>
          <div id="hl-out" style="margin-top:10px"></div>
        </div>
        <div id="hl-tray" style="margin-left:auto;text-align:center"></div>
      </div>
    </div>
  </div>

  <div class="grid2">
    <div class="panel">
      <h2>3 · What the true count is worth</h2>
      <p>Each +1 of true count moves the game about <b>0.5%</b> in your favour. Off the top of a 6-deck shoe the house has about 0.4%,
      so the game turns in your favour at roughly TC +1.</p>
      <table class="data"><tr><th>True count</th><th>Your edge</th><th></th></tr>
        ${EDGE_BY_TC.map(([t, e]) => `<tr><td>${fmtSigned(t)}</td><td class="${e > 0 ? "good" : "bad"}">${fmtSigned(e, 2)}%</td>
        <td style="width:50%"><div style="height:10px;border-radius:5px;background:${e > 0 ? "var(--good)" : "#555"};width:${Math.min(100, Math.abs(e) * 35)}%"></div></td></tr>`).join("")}
      </table>
      <p class="muted">6 decks, S17, DAS, basic strategy, flat bet; true count rounded down; 200 million simulated rounds.</p>
    </div>
    <div class="panel">
      <h2>4 · Bet with the count</h2>
      <p>Counting only makes money because you <b>bet more when the true count is high</b>. Playing the same bet every hand still loses.
      A common ramp — and the default here — is:</p>
      <p class="callout"><b>Bet (true count − 1) units</b>, with 1 unit at TC +1 or lower, up to your maximum.</p>
      <div class="row">
        <label class="f">Ramp
          <select id="hl-mode"><option value="tcMinus1">TC − 1 units</option><option value="custom">Custom list</option></select></label>
        <label class="f" id="hl-max-w">Max units <input type="number" id="hl-max" min="2" max="50"></label>
        <label class="f" id="hl-custom-w">Units for TC ≤0,1,2,3… <input type="text" id="hl-custom" style="width:150px"></label>
        <label class="f">Compare TC with indices/ramp by
          <select id="hl-tcmode"><option value="floor">rounding down (floor)</option><option value="round">rounding to nearest</option><option value="exact">exact value</option></select></label>
      </div>
      <p id="hl-ramp" class="muted"></p>
      <ul class="tight">
        <li><b>Spread:</b> about 1–8 or more in 6–8 deck shoes; 1–4 is enough in single and double deck.</li>
        <li><b>Unit size:</b> keep at least ~1,000 units of bankroll at a 1–12 spread to keep the risk of ruin around 5%.</li>
        <li><b>Insurance:</b> take it (and even money) only at <b>true count +3 or higher</b>. It's the single most valuable index play.</li>
        <li><b>Wonging / back-counting:</b> count from behind the table and only play when the count is good, and leave at around TC −1 or lower.
        It raises the edge a lot, but many casinos forbid joining mid-shoe.</li>
      </ul>
    </div>
  </div>

  <div class="panel">
    <h2>5 · Putting it together at the table</h2>
    <ol class="tight">
      <li>Reset the running count to 0 at every shuffle.</li>
      <li>Count every card as it becomes visible — other players' cards, hits, busted hands, the dealer's hole card when it's turned over.</li>
      <li>Before each round, convert to a true count and size your bet.</li>
      <li>Play basic strategy, except where an index play applies (Deviations tab). Take insurance at TC ≥ +3.</li>
      <li>Burn cards and cards you never see are just like undealt cards: leave them out of the count and treat them as still in the shoe.</li>
    </ol>
    <p class="muted">Expected results from the companion simulation (6 decks, S17, 75% penetration): basic strategy alone −0.42%; Hi-Lo with
    a 1–12 ramp and the Illustrious 18 + insurance ≈ +0.7% of each initial bet; single deck (65% dealt, 1–4 spread) ≈ +1.4%.</p>
  </div>

  <div class="panel sources">
    <h3>Sources</h3>
    <ul class="tight">
      <li><a href="https://wizardofodds.com/games/blackjack/card-counting/high-low/" target="_blank" rel="noopener">Wizard of Odds — Hi-Lo card counting</a> (tags, true count, Illustrious 18 &amp; Fab 4)</li>
      <li><a href="https://en.wikipedia.org/wiki/Card_counting" target="_blank" rel="noopener">Wikipedia — Card counting</a> (running vs true count, insurance)</li>
      <li><a href="https://www.blackjacktrainer.fyi/charts/deviations" target="_blank" rel="noopener">blackjacktrainer.fyi — H17/S17 deviation chart</a> (insurance index, extended indices)</li>
      <li><a href="https://www.lasvegasadvisor.com/gambling-with-an-edge/insurance-camouflage-for-card-counters/" target="_blank" rel="noopener">Las Vegas Advisor — insurance at +3</a></li>
      <li>Don Schlesinger, <i>Blackjack Attack</i> — origin of the Illustrious 18 and Fab 4.</li>
    </ul>
  </div>`;

  const upd = () => {
    const rc = Number($("#hl-rc", root).value) || 0, dealt = Number($("#hl-dealt", root).value);
    const total = settings.rules.decks, left = Math.max(total - Math.min(dealt, total - 0.5), 0.5);
    $("#hl-dealt-v", root).textContent = `${Math.min(dealt, total - 0.5)} of ${total}`;
    const tc = rc / left;
    $("#hl-out", root).innerHTML = `Decks remaining ≈ <b>${left}</b><br>True count = ${rc} ÷ ${left} = <b class="warn">${fmtSigned(tc, 2)}</b>
      <br>Rounded for betting: <b>${fmtSigned(tcForIndex(tc, settings.tcMode))}</b> → bet <b>${betUnits(tc, settings.betting, settings.tcMode)} unit(s)</b>`;
    $("#hl-tray", root).innerHTML = `${trayHTML(total, Math.min(dealt, total - 0.5), 120)}<div class="muted" style="font-size:.8rem">discard tray</div>`;
  };
  $("#hl-dealt", root).max = Math.max(0.5, settings.rules.decks - 0.5);
  ["#hl-rc", "#hl-dealt"].forEach(s => $(s, root).addEventListener("input", upd));

  const b = settings.betting;
  $("#hl-mode", root).value = b.mode; $("#hl-max", root).value = b.maxUnits; $("#hl-custom", root).value = b.custom;
  $("#hl-tcmode", root).value = settings.tcMode;
  const rampUpd = () => {
    b.mode = $("#hl-mode", root).value; b.maxUnits = Math.max(2, Number($("#hl-max", root).value) || 8);
    b.custom = $("#hl-custom", root).value; settings.tcMode = $("#hl-tcmode", root).value;
    $("#hl-max-w", root).style.display = b.mode === "custom" ? "none" : "";
    $("#hl-custom-w", root).style.display = b.mode === "custom" ? "" : "none";
    saveSettings();
  };
  ["#hl-mode", "#hl-max", "#hl-custom", "#hl-tcmode"].forEach(s => $(s, root).addEventListener("change", rampUpd));
  $("#hl-max-w", root).style.display = b.mode === "custom" ? "none" : "";
  $("#hl-custom-w", root).style.display = b.mode === "custom" ? "" : "none";
  const rampText = () => { $("#hl-ramp", root).textContent = "Current ramp: " + rampDescription(settings.betting) + ". Used by the Play Trainer and the betting drill."; };
  onSettings(() => { $("#hl-dealt", root).max = Math.max(0.5, settings.rules.decks - 0.5); upd(); rampText(); });
  upd(); rampText();
}
export function onShow() {}
