(() => {
  "use strict";

  const { utils, host } = window.CardGameHub;
  const STYLE_ID = "style-elevens";
  const GRID_SIZE = 9;

  const WINNABLE_TIME_BUDGET_MS = 160;
  const WINNABLE_MAX_DEALS = 90;
  const SOLVER_MAX_NODES_PER_DEAL = 2600;

  let dragCtx = null;
  let lastClickTime = 0;
  let lastClickCardId = null;
  const flyingSlots = new Set();

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .el-board {
        width: 100%;
        height: 100%;
        max-width: min(var(--avail-w, 100vw), calc(var(--card-w, 72px) * 3 + var(--gap, 10px) * 4 + 32px));
        margin: 0 auto;
        padding: var(--gap, 10px);
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: calc(var(--gap, 10px) * 1.4);
        user-select: none;
        touch-action: none;
        overflow-y: auto;
      }
      .el-top-row {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--gap, 10px);
        flex-wrap: wrap;
      }
      [data-hand="right"] .el-top-row {
        flex-direction: row-reverse;
      }
      .el-piles {
        display: flex;
        align-items: center;
        gap: var(--gap, 10px);
      }
      .el-pile-slot {
        position: relative;
        width: var(--card-w, 72px);
        height: var(--card-h, 96px);
        cursor: pointer;
      }
      .el-pile-slot .card {
        position: relative;
        width: 100%;
        height: 100%;
        cursor: pointer;
      }
      .el-badge {
        position: absolute;
        bottom: 4px;
        right: 5px;
        z-index: 3;
        font-size: 11px;
        font-weight: 700;
        line-height: 1.2;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(0, 0, 0, 0.72);
        color: #fff;
        pointer-events: none;
      }
      .el-status {
        font-size: clamp(12px, calc(var(--card-w, 72px) * 0.19), 15px);
        font-weight: 600;
        opacity: 0.92;
        text-align: center;
        flex: 1;
        min-width: 110px;
      }
      .el-action-btn {
        padding: 7px 12px;
        border-radius: var(--card-radius, 8px);
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: rgba(255, 255, 255, 0.1);
        color: inherit;
        font: inherit;
        font-size: 13px;
        cursor: pointer;
      }
      .el-action-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.18);
      }
      .el-action-btn:disabled {
        opacity: 0.42;
        cursor: default;
      }
      .el-grid {
        display: grid;
        grid-template-columns: repeat(3, var(--card-w, 72px));
        grid-template-rows: repeat(3, var(--card-h, 96px));
        gap: var(--gap, 10px);
        justify-content: center;
      }
      .el-cell {
        position: relative;
        width: var(--card-w, 72px);
        height: var(--card-h, 96px);
      }
      .el-cell .card {
        position: relative;
        width: 100%;
        height: 100%;
        cursor: pointer;
      }
      .el-cell .card.el-in-flight {
        visibility: hidden;
        pointer-events: none;
      }
      .el-cell .card.hint-highlight {
        outline: 3px solid #f59e0b;
        box-shadow: 0 0 12px rgba(245, 158, 11, 0.8);
      }
      .el-cell .card.drop-target {
        outline: 2px dashed #38bdf8;
      }
      .el-cell .card.dragging-source {
        opacity: 0.25;
      }
      .el-fly-card {
        position: fixed;
        z-index: 9999;
        pointer-events: none;
        opacity: 1 !important;
        will-change: transform;
        transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
      }
    `;
    document.head.appendChild(style);
  }

  function cardKey(card) {
    return `${card.suit}-${card.rank}`;
  }

  function isFaceCard(card) {
    return Boolean(card && card.rank >= 11 && card.rank <= 13);
  }

  function isNumericCard(card) {
    return Boolean(card && card.rank >= 1 && card.rank <= 10);
  }

  function enrichCard(card) {
    if (!card) return null;
    const color =
      card.color ||
      (utils.SUIT_COLORS && utils.SUIT_COLORS[card.suit]) ||
      (card.suit === "hearts" || card.suit === "diamonds" ? "red" : "black");
    return {
      ...card,
      id: card.id || cardKey(card),
      color,
      faceUp: true
    };
  }

  function cloneStateCore(st) {
    return {
      score: st.score,
      moves: st.moves,
      seconds: st.seconds,
      won: st.won,
      countedLoss: st.countedLoss,
      winnableProven: Boolean(st.winnableProven),
      grid: st.grid.map(enrichCard),
      stock: st.stock.map(enrichCard),
      discarded: st.discarded,
      selectedIds: [...st.selectedIds],
      hintIds: [...st.hintIds]
    };
  }

  function buildStateFromDeck(deck, winnableProven) {
    const enriched = deck.map(enrichCard);
    return {
      score: 0,
      moves: 0,
      seconds: 0,
      history: [],
      won: false,
      countedLoss: false,
      winnableProven: Boolean(winnableProven),
      grid: enriched.slice(0, GRID_SIZE),
      stock: enriched.slice(GRID_SIZE),
      discarded: 0,
      selectedIds: [],
      hintIds: []
    };
  }

  // --- Solver für Elevens (Prüfung auf gewinnbare Auslage innerhalb eines Budgets) ---

  function listAllValidMovesForGrid(grid) {
    const moves = [];
    const seenPairs = new Set();

    for (let i = 0; i < grid.length; i++) {
      const a = grid[i];
      if (!a || !isNumericCard(a)) continue;
      for (let j = i + 1; j < grid.length; j++) {
        const b = grid[j];
        if (!b || !isNumericCard(b)) continue;
        if (a.rank + b.rank === 11) {
          const sig = `${i}:${j}`;
          if (!seenPairs.has(sig)) {
            seenPairs.add(sig);
            moves.push([i, j]);
          }
        }
      }
    }

    const jacks = [];
    const queens = [];
    const kings = [];
    for (let i = 0; i < grid.length; i++) {
      const c = grid[i];
      if (!c) continue;
      if (c.rank === 11) jacks.push(i);
      else if (c.rank === 12) queens.push(i);
      else if (c.rank === 13) kings.push(i);
    }

    if (jacks.length > 0 && queens.length > 0 && kings.length > 0) {
      // Bevorzuge ein Trio pro Rang-Kombination (alle freien Slots ziehen exakt identisch nach!)
      moves.push([jacks[0], queens[0], kings[0]]);
    }

    return moves;
  }

  function orderMovesHeuristic(grid, moves) {
    // 1) Trios (J+Q+K) räumt 3 Karten gleichzeitig ab und entsperrt Bildkarten-Staus
    // 2) Paare, bei denen eine Rang-Sorte mehrfach doppelt vorkommt (Duplikate auf dem Tableau auflösen)
    const rankCounts = new Int8Array(14);
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) rankCounts[grid[i].rank] += 1;
    }

    return moves.sort((mA, mB) => {
      if (mA.length !== mB.length) return mB.length - mA.length;
      const dupA = mA.reduce((acc, idx) => acc + rankCounts[grid[idx].rank], 0);
      const dupB = mB.reduce((acc, idx) => acc + rankCounts[grid[idx].rank], 0);
      return dupB - dupA;
    });
  }

  function encodeSolverState(grid, stockLen) {
    // Da die Reihenfolge der Plätze bei gleichem Nachziehstapel irrelevant ist,
    // kanonisieren wir nach (suit, rank) zur Vermeidung doppelter Suchäste.
    const tokens = [];
    for (let i = 0; i < grid.length; i++) {
      const c = grid[i];
      if (c) tokens.push(`${c.suit[0]}${c.rank}`);
    }
    tokens.sort();
    return `${stockLen}|${tokens.join(",")}`;
  }

  function isElevensDeckWinnable(deck, deadlineMs, maxNodes) {
    const initialGrid = deck.slice(0, GRID_SIZE);
    const initialStock = deck.slice(GRID_SIZE); // pop() nimmt vom Ende
    const visited = new Set();
    let nodes = 0;

    function dfs(grid, stockLen) {
      if (nodes >= maxNodes || performance.now() > deadlineMs) {
        return false;
      }
      nodes += 1;

      let activeCount = 0;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i]) activeCount += 1;
      }
      if (activeCount === 0 && stockLen === 0) {
        return true;
      }

      const key = encodeSolverState(grid, stockLen);
      if (visited.has(key)) return false;
      visited.add(key);

      const rawMoves = listAllValidMovesForGrid(grid);
      if (rawMoves.length === 0) return false;

      const moves = orderMovesHeuristic(grid, rawMoves);
      for (let m = 0; m < moves.length; m++) {
        const slots = moves[m];
        const nextGrid = grid.slice();
        let nextStockLen = stockLen;

        // Slots in aufsteigender Reihenfolge leeren und sofort aus dem Stock auffüllen
        // (exakt wie refillEmptySlots in der Spiel-Engine!)
        const sortedSlots = slots.slice().sort((a, b) => a - b);
        for (let s = 0; s < sortedSlots.length; s++) {
          const slotIdx = sortedSlots[s];
          nextGrid[slotIdx] = null;
        }
        for (let i = 0; i < nextGrid.length; i++) {
          if (!nextGrid[i] && nextStockLen > 0) {
            nextStockLen -= 1;
            nextGrid[i] = initialStock[nextStockLen];
          }
        }

        if (dfs(nextGrid, nextStockLen)) {
          return true;
        }
      }
      return false;
    }

    return dfs(initialGrid, initialStock.length);
  }

  function createWinnableDeck(timeBudgetMs = WINNABLE_TIME_BUDGET_MS) {
    const start = performance.now();
    const overallDeadline = start + Math.max(20, timeBudgetMs);
    let fallbackDeck = null;

    for (let attempt = 0; attempt < WINNABLE_MAX_DEALS; attempt++) {
      const now = performance.now();
      if (now >= overallDeadline) break;

      const deck = utils.shuffleDeck(utils.createDeck());
      if (!fallbackDeck) fallbackDeck = deck;

      // Schneller Vorfilter: Start-Tableau muss überhaupt mindestens einen gültigen Zug besitzen
      if (listAllValidMovesForGrid(deck.slice(0, GRID_SIZE)).length === 0) {
        continue;
      }

      const sliceDeadline = Math.min(overallDeadline, now + 18);
      if (isElevensDeckWinnable(deck, sliceDeadline, SOLVER_MAX_NODES_PER_DEAL)) {
        return { deck, proven: true };
      }
    }

    return {
      deck: fallbackDeck || utils.shuffleDeck(utils.createDeck()),
      proven: false
    };
  }

  // --- Spiel-Logik & Rendering ---

  function getSelectedCards(st) {
    return st.selectedIds
      .map((id) => st.grid.find((c) => c && cardKey(c) === id))
      .filter(Boolean);
  }

  function isValidSelectionMove(cards) {
    if (cards.length === 2) {
      return (
        isNumericCard(cards[0]) &&
        isNumericCard(cards[1]) &&
        cards[0].rank + cards[1].rank === 11
      );
    }
    if (cards.length === 3) {
      if (!cards.every(isFaceCard)) return false;
      const ranks = new Set(cards.map((c) => c.rank));
      return ranks.has(11) && ranks.has(12) && ranks.has(13);
    }
    return false;
  }

  function canExtendSelection(selectedCards, candidate) {
    if (!candidate) return false;
    if (selectedCards.length === 0) return true;

    if (selectedCards.every(isNumericCard)) {
      if (!isNumericCard(candidate) || selectedCards.length >= 2) return false;
      return selectedCards[0].rank + candidate.rank === 11;
    }

    if (selectedCards.every(isFaceCard)) {
      if (!isFaceCard(candidate) || selectedCards.length >= 3) return false;
      return !selectedCards.some((c) => c.rank === candidate.rank);
    }

    return false;
  }

  function getAnimContainer() {
    if (host.animLayer) {
      host.animLayer.style.pointerEvents = "none";
      return host.animLayer;
    }
    return document.body;
  }

  function getSlotRect(index) {
    const root = host.boardRoot || document;
    const cell = root.querySelector(`.el-grid .el-cell[data-index="${index}"]`);
    if (cell) return cell.getBoundingClientRect();
    const cw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--card-w")) || 72;
    const ch = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--card-h")) || 96;
    return { left: 20, top: 20, width: cw, height: ch };
  }

  function getPileRect(action) {
    const root = host.boardRoot || document;
    const el = root.querySelector(`[data-action="${action}"]`);
    if (el) return el.getBoundingClientRect();
    const cw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--card-w")) || 72;
    const ch = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--card-h")) || 96;
    return { left: 20, top: 20, width: cw, height: ch };
  }

  function spawnDiscardFlight(card, fromIndex, staggerIndex) {
    const fullCard = enrichCard(card);
    if (!fullCard) return;
    const container = getAnimContainer();
    const fromRect = getSlotRect(fromIndex);
    const toRect = getPileRect("discard");

    const ghost = utils.createCardFaceDOM(fullCard, { extraClass: "el-fly-card" });
    ghost.style.left = `${fromRect.left}px`;
    ghost.style.top = `${fromRect.top}px`;
    ghost.style.width = `${fromRect.width}px`;
    ghost.style.height = `${fromRect.height}px`;
    ghost.style.transform = "translate3d(0, 0, 0) scale(1)";
    container.appendChild(ghost);

    const dx = toRect.left - fromRect.left;
    const dy = toRect.top - fromRect.top;
    const delay = staggerIndex * 25;

    setTimeout(() => {
      requestAnimationFrame(() => {
        ghost.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(0.85)`;
      });
    }, delay);

    setTimeout(() => {
      ghost.remove();
    }, delay + 260);
  }

  function spawnDealFlight(card, toIndex, staggerIndex) {
    const fullCard = enrichCard(card);
    if (!fullCard) return;

    flyingSlots.add(toIndex);
    const root = host.boardRoot || document;
    const targetCard = root.querySelector(`.el-grid .el-cell[data-index="${toIndex}"] .card`);
    if (targetCard) targetCard.classList.add("el-in-flight");

    const container = getAnimContainer();
    const fromRect = getPileRect("stock");
    const toRect = getSlotRect(toIndex);

    const ghost = utils.createCardFaceDOM(fullCard, { extraClass: "el-fly-card" });
    const startDx = fromRect.left - toRect.left;
    const startDy = fromRect.top - toRect.top;

    ghost.style.left = `${toRect.left}px`;
    ghost.style.top = `${toRect.top}px`;
    ghost.style.width = `${toRect.width}px`;
    ghost.style.height = `${toRect.height}px`;
    ghost.style.transform = `translate3d(${startDx}px, ${startDy}px, 0) scale(0.88)`;
    container.appendChild(ghost);

    const delay = staggerIndex * 28;
    setTimeout(() => {
      requestAnimationFrame(() => {
        ghost.style.transform = "translate3d(0, 0, 0) scale(1)";
      });
    }, delay);

    setTimeout(() => {
      ghost.remove();
      flyingSlots.delete(toIndex);
      const landedCard = (host.boardRoot || document).querySelector(
        `.el-grid .el-cell[data-index="${toIndex}"] .card`
      );
      if (landedCard) landedCard.classList.remove("el-in-flight");
    }, delay + 250);
  }

  function findValidElevensMove(grid) {
    const active = [];
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) {
        active.push({ idx: i, card: grid[i], id: cardKey(grid[i]) });
      }
    }

    for (let i = 0; i < active.length; i++) {
      if (!isNumericCard(active[i].card)) continue;
      for (let j = i + 1; j < active.length; j++) {
        if (!isNumericCard(active[j].card)) continue;
        if (active[i].card.rank + active[j].card.rank === 11) {
          return [active[i].id, active[j].id];
        }
      }
    }

    const jack = active.find((a) => a.card.rank === 11);
    const queen = active.find((a) => a.card.rank === 12);
    const king = active.find((a) => a.card.rank === 13);
    if (jack && queen && king) {
      return [jack.id, queen.id, king.id];
    }

    return null;
  }

  function refillEmptySlots(st) {
    const refilled = [];
    for (let i = 0; i < st.grid.length; i++) {
      if (!st.grid[i] && st.stock.length > 0) {
        const drawn = enrichCard(st.stock.pop());
        st.grid[i] = drawn;
        refilled.push({ index: i, card: drawn });
      }
    }
    return refilled;
  }

  function checkEndConditions(st) {
    const anyOnGrid = st.grid.some(Boolean);
    if (!anyOnGrid && st.stock.length === 0) {
      if (!st.won) {
        st.won = true;
        const timeBonus = Math.max(0, 300 - st.seconds);
        st.score += 100 + timeBonus;
        host.SoundFX.win();
        host.recordWin(timeBonus);
      }
      return;
    }
    if (!findValidElevensMove(st.grid) && st.stock.length === 0 && !st.won && !st.countedLoss) {
      st.countedLoss = true;
      host.recordLossIfInProgress();
    }
  }

  function commitRemoveIds(st, idsToRemove, scoreGain) {
    st.history.push(cloneStateCore(st));

    const removedEntries = [];
    for (let i = 0; i < st.grid.length; i++) {
      if (st.grid[i] && idsToRemove.includes(cardKey(st.grid[i]))) {
        removedEntries.push({ index: i, card: enrichCard(st.grid[i]) });
        st.grid[i] = null;
        st.discarded += 1;
      }
    }

    st.selectedIds = [];
    st.hintIds = [];
    st.moves += 1;
    st.score += scoreGain;
    const refilled = refillEmptySlots(st);
    refilled.forEach((entry) => flyingSlots.add(entry.index));

    host.SoundFX.foundation(Math.min(st.moves, 8));
    checkEndConditions(st);
    host.persistCurrentGame();
    host.renderHost();

    removedEntries.forEach((entry, i) => {
      spawnDiscardFlight(entry.card, entry.index, i);
    });
    refilled.forEach((entry, i) => {
      spawnDealFlight(entry.card, entry.index, i + 1);
    });
  }

  function tryRemoveSelected(st) {
    if (st.won || st.selectedIds.length < 2) return false;
    const chosen = getSelectedCards(st);
    if (chosen.length !== st.selectedIds.length) return false;
    if (!isValidSelectionMove(chosen)) return false;
    commitRemoveIds(st, [...st.selectedIds], chosen.length === 3 ? 30 : 20);
    return true;
  }

  function tryPairRemove(st, idA, idB) {
    if (st.won || !idA || !idB || idA === idB) return false;
    const cardA = st.grid.find((c) => c && cardKey(c) === idA);
    const cardB = st.grid.find((c) => c && cardKey(c) === idB);
    if (!cardA || !cardB) return false;
    if (!isValidSelectionMove([cardA, cardB])) return false;
    commitRemoveIds(st, [idA, idB], 20);
    return true;
  }

  function dealFromStock(st) {
    if (st.won || st.stock.length === 0) return false;
    const hasEmpty = st.grid.some((c) => !c);
    if (!hasEmpty) {
      utils.showToast(host.getI18n().noEmptySlots || "Keine freien Felder auf dem Tableau.");
      return false;
    }
    st.history.push(cloneStateCore(st));
    const refilled = refillEmptySlots(st);
    refilled.forEach((entry) => flyingSlots.add(entry.index));

    st.selectedIds = [];
    st.hintIds = [];
    st.moves += 1;
    host.SoundFX.card();
    checkEndConditions(st);
    host.persistCurrentGame();
    host.renderHost();

    refilled.forEach((entry, i) => {
      spawnDealFlight(entry.card, entry.index, i);
    });
    return true;
  }

  function toggleSelectCard(st, id) {
    if (st.won || !id) return;
    st.hintIds = [];
    const idx = st.selectedIds.indexOf(id);
    if (idx >= 0) {
      st.selectedIds.splice(idx, 1);
      host.SoundFX.card();
      host.persistCurrentGame();
      host.renderHost();
      return;
    }

    const candidateCard = st.grid.find((c) => c && cardKey(c) === id);
    if (!candidateCard) return;

    const selectedCards = getSelectedCards(st);
    if (!canExtendSelection(selectedCards, candidateCard)) {
      utils.showToast("Nur Paare mit Summe 11 oder Bube + Dame + König.");
      return;
    }

    st.selectedIds.push(id);
    host.SoundFX.pickup();
    if (tryRemoveSelected(st)) return;

    host.persistCurrentGame();
    host.renderHost();
  }

  function quickAutoMatch(st, id) {
    if (st.won || !id) return false;
    const source = st.grid.find((c) => c && cardKey(c) === id);
    if (!source) return false;

    if (isNumericCard(source)) {
      const needed = 11 - source.rank;
      const partner = st.grid.find(
        (c) => c && cardKey(c) !== id && isNumericCard(c) && c.rank === needed
      );
      if (!partner) return false;
      return tryPairRemove(st, id, cardKey(partner));
    }

    if (isFaceCard(source)) {
      const jack = st.grid.find((c) => c && c.rank === 11);
      const queen = st.grid.find((c) => c && c.rank === 12);
      const king = st.grid.find((c) => c && c.rank === 13);
      if (jack && queen && king) {
        commitRemoveIds(st, [cardKey(jack), cardKey(queen), cardKey(king)], 30);
        return true;
      }
    }
    return false;
  }

  function clearDragLayer() {
    if (!host.dragLayer) return;
    host.dragLayer.innerHTML = "";
    host.dragLayer.style.display = "none";
  }

  const Engine = {
    id: "elevens",
    name: "Elevens",
    supportsDrawMode: false,
    supportsWinnableMode: true,
    winnableMode: true,

    createInitialState(options = {}) {
      flyingSlots.clear();
      const useWinnable =
        options.winnableMode !== undefined
          ? Boolean(options.winnableMode)
          : Boolean(this.winnableMode);

      if (useWinnable) {
        return this.createWinnableInitialState(options);
      }
      const deck = utils.shuffleDeck(utils.createDeck());
      return buildStateFromDeck(deck, false);
    },

    createWinnableInitialState(options = {}) {
      flyingSlots.clear();
      const budget =
        typeof options.timeBudgetMs === "number"
          ? options.timeBudgetMs
          : WINNABLE_TIME_BUDGET_MS;
      const { deck, proven } = createWinnableDeck(budget);
      return buildStateFromDeck(deck, proven);
    },

    isWinnableState(st) {
      return Boolean(st && st.winnableProven);
    },

    cloneSnapshot(st) {
      return {
        score: st.score,
        moves: st.moves,
        seconds: st.seconds,
        won: st.won,
        countedLoss: st.countedLoss,
        winnableProven: Boolean(st.winnableProven),
        grid: st.grid.map(enrichCard),
        stock: st.stock.map(enrichCard),
        discarded: st.discarded,
        selectedIds: [...st.selectedIds],
        hintIds: [...st.hintIds],
        history: st.history.map(cloneStateCore)
      };
    },

    restoreFromSnapshot(snap) {
      flyingSlots.clear();
      return {
        score: snap.score ?? 0,
        moves: snap.moves ?? 0,
        seconds: 0,
        history: [],
        won: false,
        countedLoss: false,
        winnableProven: Boolean(snap.winnableProven),
        grid: (snap.grid || []).map(enrichCard),
        stock: (snap.stock || []).map(enrichCard),
        discarded: snap.discarded ?? 0,
        selectedIds: [],
        hintIds: []
      };
    },

    undo(st) {
      if (!st || !st.history || st.history.length === 0) return;
      flyingSlots.clear();
      const prev = st.history.pop();
      st.score = prev.score;
      st.moves = prev.moves;
      st.won = prev.won;
      st.countedLoss = prev.countedLoss;
      st.winnableProven = Boolean(prev.winnableProven);
      st.grid = prev.grid.map(enrichCard);
      st.stock = prev.stock.map(enrichCard);
      st.discarded = prev.discarded;
      st.selectedIds = [...prev.selectedIds];
      st.hintIds = [];
      host.SoundFX.undo();
      host.persistCurrentGame();
      host.renderHost();
    },

    showHint(st) {
      const match = findValidElevensMove(st.grid);
      if (match && match.length > 0) {
        st.hintIds = match;
        host.renderHost();
        utils.showToast(
          match.length === 3 ? "Trio: Bube + Dame + König" : `Summe 11: ${match.join(" + ")}`
        );
        return;
      }
      if (st.stock.length > 0 && st.grid.some((c) => !c)) {
        utils.showToast("Nachziehen vom Stapel möglich.");
        return;
      }
      utils.showToast("Kein gültiger Zug verfügbar.");
    },

    canAutoComplete() {
      return false;
    },

    runAutoComplete() {},

    animateDeal() {
      const root = host.boardRoot || document;
      const cells = root.querySelectorAll(".el-grid .el-cell");
      let animatedCount = 0;
      cells.forEach((cell, idx) => {
        const cardEl = cell.querySelector(".card[data-card-id]");
        if (!cardEl) return;
        const parts = String(cardEl.dataset.cardId).split("-");
        const suit = parts[0];
        const rank = Number(parts.slice(1).join("-"));
        if (suit && !Number.isNaN(rank)) {
          spawnDealFlight({ suit, rank }, idx, idx);
          animatedCount += 1;
        }
      });
      if (animatedCount > 0 && host.SoundFX) {
        if (typeof host.SoundFX.card === "function") {
          host.SoundFX.card();
        } else if (typeof host.SoundFX.pickup === "function") {
          host.SoundFX.pickup();
        }
      }
    },

    renderBoard(root, st) {
      ensureStyles();
      root.innerHTML = "";

      const board = document.createElement("div");
      board.className = "el-board";

      const topRow = document.createElement("div");
      topRow.className = "el-top-row";

      const piles = document.createElement("div");
      piles.className = "el-piles";

      const stockSlot = document.createElement("div");
      stockSlot.className = "el-pile-slot pile slot-outline";
      stockSlot.dataset.action = "stock";
      if (st.stock.length > 0) {
        const backCard = utils.createCardFaceDOM(
          { ...enrichCard(st.stock[st.stock.length - 1]), faceUp: false },
          { extraClass: "el-stock-top" }
        );
        stockSlot.appendChild(backCard);
      }
      const stockBadge = document.createElement("span");
      stockBadge.className = "el-badge";
      stockBadge.textContent = String(st.stock.length);
      stockSlot.appendChild(stockBadge);

      const discardSlot = document.createElement("div");
      discardSlot.className = "el-pile-slot pile slot-outline";
      discardSlot.dataset.action = "discard";
      const discardBadge = document.createElement("span");
      discardBadge.className = "el-badge";
      discardBadge.textContent = String(st.discarded);
      discardSlot.appendChild(discardBadge);

      piles.appendChild(stockSlot);
      piles.appendChild(discardSlot);

      const selectedCards = getSelectedCards(st);
      const status = document.createElement("div");
      status.className = "el-status";
      if (selectedCards.length > 0) {
        if (selectedCards.every(isFaceCard)) {
          const labels = selectedCards
            .map((c) => (utils.RANK_LABELS && utils.RANK_LABELS[c.rank]) || c.rank)
            .join(" + ");
          status.textContent = `Bildkarten: ${labels} (${selectedCards.length}/3)`;
        } else {
          status.textContent = `Auswahl: ${selectedCards[0].rank} / 11`;
        }
      } else {
        status.textContent = "Summe 11 oder B+D+K wählen";
      }

      const dealBtn = document.createElement("button");
      dealBtn.type = "button";
      dealBtn.className = "el-action-btn";
      dealBtn.dataset.action = "deal";
      dealBtn.textContent = `Nachziehen (${st.stock.length})`;
      dealBtn.disabled = st.won || st.stock.length === 0 || !st.grid.some((c) => !c);

      topRow.appendChild(piles);
      topRow.appendChild(status);
      topRow.appendChild(dealBtn);

      const gridEl = document.createElement("div");
      gridEl.className = "el-grid";

      for (let i = 0; i < GRID_SIZE; i++) {
        const cell = document.createElement("div");
        cell.className = "el-cell slot-outline";
        cell.dataset.index = String(i);

        const card = st.grid[i];
        if (card) {
          const faceUpCard = enrichCard(card);
          const id = cardKey(faceUpCard);
          const isSelected = st.selectedIds.includes(id);
          const isHint = st.hintIds.includes(id);
          const isInFlight = flyingSlots.has(i);
          const isDraggingSource = dragCtx && dragCtx.active && dragCtx.cardId === id;
          const isDropTarget =
            dragCtx &&
            dragCtx.active &&
            dragCtx.hoverCardId === id &&
            dragCtx.cardId !== id;

          const classes = [];
          if (isInFlight) classes.push("el-in-flight");
          if (isHint) classes.push("hint-highlight");
          if (isDropTarget) classes.push("drop-target");
          if (isDraggingSource) classes.push("dragging-source");

          const cardEl = utils.createCardFaceDOM(faceUpCard, {
            selected: isSelected,
            extraClass: classes.join(" "),
            dataset: { cardId: id, index: String(i) }
          });
          cell.appendChild(cardEl);
        }
        gridEl.appendChild(cell);
      }

      board.appendChild(topRow);
      board.appendChild(gridEl);
      root.appendChild(board);
    },

    onPointerDown(e, st) {
      if (e.button !== undefined && e.button !== 0) return;
      const actionEl = e.target.closest("[data-action]");
      if (actionEl) {
        const act = actionEl.dataset.action;
        if (act === "stock" || act === "deal") {
          dealFromStock(st);
        }
        return;
      }

      const cardEl = e.target.closest(".el-grid .card[data-card-id]");
      if (!cardEl || st.won) return;

      const cardId = cardEl.dataset.cardId;
      const now = Date.now();
      if (lastClickCardId === cardId && now - lastClickTime < 320) {
        lastClickCardId = null;
        lastClickTime = 0;
        if (quickAutoMatch(st, cardId)) return;
      }
      lastClickCardId = cardId;
      lastClickTime = now;

      const rect = cardEl.getBoundingClientRect();
      dragCtx = {
        cardId,
        cardEl,
        startX: e.clientX,
        startY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        width: rect.width,
        height: rect.height,
        active: false,
        hoverCardId: null
      };
    },

    onPointerMove(e, st) {
      if (!dragCtx) return;
      const dx = e.clientX - dragCtx.startX;
      const dy = e.clientY - dragCtx.startY;
      if (!dragCtx.active && Math.hypot(dx, dy) > 7) {
        dragCtx.active = true;
        if (host.dragLayer) {
          host.dragLayer.innerHTML = "";
          host.dragLayer.style.display = "block";
          const clone = dragCtx.cardEl.cloneNode(true);
          clone.classList.remove("dragging-source", "selected");
          clone.style.position = "fixed";
          clone.style.width = `${dragCtx.width}px`;
          clone.style.height = `${dragCtx.height}px`;
          clone.style.left = "0px";
          clone.style.top = "0px";
          clone.style.pointerEvents = "none";
          clone.style.zIndex = "1000";
          host.dragLayer.appendChild(clone);
          dragCtx.ghost = clone;
        }
        host.renderHost();
      }

      if (!dragCtx.active) return;
      if (dragCtx.ghost) {
        dragCtx.ghost.style.transform = `translate3d(${e.clientX - dragCtx.offsetX}px, ${
          e.clientY - dragCtx.offsetY
        }px, 0)`;
      }

      const targets = document.elementsFromPoint(e.clientX, e.clientY);
      let foundId = null;
      for (const el of targets) {
        if (el.matches && el.matches(".el-grid .card[data-card-id]")) {
          const cid = el.dataset.cardId;
          if (cid && cid !== dragCtx.cardId) {
            foundId = cid;
            break;
          }
        }
      }
      if (foundId !== dragCtx.hoverCardId) {
        dragCtx.hoverCardId = foundId;
        host.renderHost();
      }
    },

    onPointerUp(e, st) {
      if (!dragCtx) return;
      const ctx = dragCtx;
      dragCtx = null;
      clearDragLayer();

      if (!ctx.active) {
        toggleSelectCard(st, ctx.cardId);
        return;
      }

      const targets = document.elementsFromPoint(e.clientX, e.clientY);
      let dropCardId = null;
      for (const el of targets) {
        if (el.matches && el.matches(".el-grid .card[data-card-id]")) {
          const cid = el.dataset.cardId;
          if (cid && cid !== ctx.cardId) {
            dropCardId = cid;
            break;
          }
        }
      }

      host.renderHost();
      if (dropCardId && tryPairRemove(st, ctx.cardId, dropCardId)) {
        return;
      }
      toggleSelectCard(st, ctx.cardId);
    },

    onContextMenu(e, st) {
      e.preventDefault();
      const cardEl = e.target.closest(".el-grid .card[data-card-id]");
      if (!cardEl || st.won) return;
      const cardId = cardEl.dataset.cardId;
      if (!quickAutoMatch(st, cardId)) {
        toggleSelectCard(st, cardId);
      }
    },

    onKeyDown(k, st) {
      const key = typeof k === "string" ? k : k?.key || "";
      if (key === "Escape") {
        if (st.selectedIds.length > 0 || st.hintIds.length > 0) {
          st.selectedIds = [];
          st.hintIds = [];
          host.persistCurrentGame();
          host.renderHost();
        }
      } else if (key === "z" || key === "Z" || key === "u" || key === "U") {
        this.undo(st);
      } else if (key === "h" || key === "H") {
        this.showHint(st);
      } else if (key === "d" || key === "D") {
        dealFromStock(st);
      }
    }
  };

  window.CardGameHub.registerEngine(Engine);
})();
