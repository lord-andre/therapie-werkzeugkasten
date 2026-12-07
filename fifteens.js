(() => {
  "use strict";

  const { utils, host } = window.CardGameHub;
  const STYLE_ID = "style-fifteens";
  const GRID_SIZE = 16;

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
      .ff-board {
        width: 100%;
        height: 100%;
        max-width: min(var(--avail-w, 100vw), calc(var(--card-w, 72px) * 4 + var(--gap, 10px) * 5 + 32px));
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
      .ff-top-row {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--gap, 10px);
        flex-wrap: wrap;
      }
      [data-hand="right"] .ff-top-row {
        flex-direction: row-reverse;
      }
      .ff-piles {
        display: flex;
        align-items: center;
        gap: var(--gap, 10px);
      }
      .ff-pile-slot {
        position: relative;
        width: var(--card-w, 72px);
        height: var(--card-h, 96px);
        cursor: pointer;
      }
      .ff-pile-slot .card {
        position: relative;
        width: 100%;
        height: 100%;
        cursor: pointer;
      }
      .ff-badge {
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
      .ff-status {
        font-size: clamp(12px, calc(var(--card-w, 72px) * 0.19), 15px);
        font-weight: 600;
        opacity: 0.92;
        text-align: center;
        flex: 1;
        min-width: 120px;
      }
      .ff-action-btn {
        padding: 7px 12px;
        border-radius: var(--card-radius, 8px);
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: rgba(255, 255, 255, 0.1);
        color: inherit;
        font: inherit;
        font-size: 13px;
        cursor: pointer;
      }
      .ff-action-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.18);
      }
      .ff-action-btn:disabled {
        opacity: 0.42;
        cursor: default;
      }
      .ff-grid {
        display: grid;
        grid-template-columns: repeat(4, var(--card-w, 72px));
        grid-template-rows: repeat(4, var(--card-h, 96px));
        gap: var(--gap, 10px);
        justify-content: center;
      }
      .ff-cell {
        position: relative;
        width: var(--card-w, 72px);
        height: var(--card-h, 96px);
      }
      .ff-cell .card {
        position: relative;
        width: 100%;
        height: 100%;
        cursor: pointer;
      }
      .ff-cell .card.ff-in-flight {
        visibility: hidden;
        pointer-events: none;
      }
      .ff-cell .card.hint-highlight {
        outline: 3px solid #f59e0b;
        box-shadow: 0 0 12px rgba(245, 158, 11, 0.8);
      }
      .ff-cell .card.drop-target {
        outline: 2px dashed #38bdf8;
      }
      .ff-cell .card.dragging-source {
        opacity: 0.25;
      }
      .ff-fly-card {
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

  function cardValue(card) {
    if (!card) return 0;
    return card.rank === 1 ? 15 : card.rank;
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

  // --- Solver für Fifteens (Prüfung auf gewinnbare Auslage innerhalb eines Budgets) ---

  function findFifteenSubsetIndices(grid) {
    const items = [];
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) {
        items.push({ idx: i, val: cardValue(grid[i]) });
      }
    }
    if (items.length === 0) return null;

    // Bevorzuge kompakte Züge (1 Karte = 15, dann Paare, dann 3er/4er-Kombinationen)
    for (let targetSize = 1; targetSize <= Math.min(4, items.length); targetSize++) {
      const chosen = [];

      function search(startPos, currentSum) {
        if (chosen.length === targetSize) {
          return currentSum === 15 ? chosen.slice() : null;
        }
        if (currentSum >= 15) return null;

        const remainingNeeded = targetSize - chosen.length;
        for (let p = startPos; p <= items.length - remainingNeeded; p++) {
          const nextSum = currentSum + items[p].val;
          if (nextSum > 15) continue;
          chosen.push(items[p].idx);
          const found = search(p + 1, nextSum);
          if (found) return found;
          chosen.pop();
        }
        return null;
      }

      const result = search(0, 0);
      if (result) return result;
    }

    return null;
  }

  function listAllValidMovesForGrid(grid) {
    const items = [];
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) {
        items.push({ idx: i, val: cardValue(grid[i]), rank: grid[i].rank });
      }
    }
    if (items.length === 0) return [];

    const moves = [];
    const chosen = [];

    function collect(startPos, currentSum) {
      if (currentSum === 15 && chosen.length > 0) {
        moves.push(chosen.slice());
        return;
      }
      if (currentSum >= 15 || chosen.length >= 4) return;

      for (let p = startPos; p < items.length; p++) {
        const nextSum = currentSum + items[p].val;
        if (nextSum <= 15) {
          chosen.push(items[p].idx);
          collect(p + 1, nextSum);
          chosen.pop();
        }
      }
    }

    collect(0, 0);
    return moves;
  }

  function orderMovesHeuristic(grid, moves) {
    // 1) Mehr-Karten-Kombinationen (3-4 Karten) räumen mehrere Felder auf einmal
    // 2) Karten mit häufigen Werten zuerst abbauen, um doppelte Werte zu lösen
    const valCounts = new Map();
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) {
        const v = cardValue(grid[i]);
        valCounts.set(v, (valCounts.get(v) || 0) + 1);
      }
    }

    return moves.sort((mA, mB) => {
      if (mA.length !== mB.length) return mB.length - mA.length;
      const dupA = mA.reduce((acc, idx) => acc + (valCounts.get(cardValue(grid[idx])) || 1), 0);
      const dupB = mB.reduce((acc, idx) => acc + (valCounts.get(cardValue(grid[idx])) || 1), 0);
      return dupB - dupA;
    });
  }

  function encodeSolverState(grid, stockLen) {
    const tokens = [];
    for (let i = 0; i < grid.length; i++) {
      const c = grid[i];
      if (c) tokens.push(`${c.suit[0]}${c.rank}`);
    }
    tokens.sort();
    return `${stockLen}|${tokens.join(",")}`;
  }

  function isFifteensDeckWinnable(deck, deadlineMs, maxNodes) {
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
          nextGrid[sortedSlots[s]] = null;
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

      // Schneller Vorfilter: Start-Tableau muss mindestens einen gültigen 15er-Zug besitzen
      if (!findFifteenSubsetIndices(deck.slice(0, GRID_SIZE))) {
        continue;
      }

      const sliceDeadline = Math.min(overallDeadline, now + 18);
      if (isFifteensDeckWinnable(deck, sliceDeadline, SOLVER_MAX_NODES_PER_DEAL)) {
        return { deck, proven: true };
      }
    }

    return {
      deck: fallbackDeck || utils.shuffleDeck(utils.createDeck()),
      proven: false
    };
  }

  // --- Spiel-Logik & Rendering ---

  function sumCards(cards) {
    return cards.reduce((acc, c) => acc + cardValue(c), 0);
  }

  function getSelectedCards(st) {
    return st.selectedIds
      .map((id) => st.grid.find((c) => c && cardKey(c) === id))
      .filter(Boolean);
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
    const cell = root.querySelector(`.ff-grid .ff-cell[data-index="${index}"]`);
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

    const ghost = utils.createCardFaceDOM(fullCard, { extraClass: "ff-fly-card" });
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
    const targetCard = root.querySelector(`.ff-grid .ff-cell[data-index="${toIndex}"] .card`);
    if (targetCard) targetCard.classList.add("ff-in-flight");

    const container = getAnimContainer();
    const fromRect = getPileRect("stock");
    const toRect = getSlotRect(toIndex);

    const ghost = utils.createCardFaceDOM(fullCard, { extraClass: "ff-fly-card" });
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
        `.ff-grid .ff-cell[data-index="${toIndex}"] .card`
      );
      if (landedCard) landedCard.classList.remove("ff-in-flight");
    }, delay + 250);
  }

  function findValidFifteenSet(grid) {
    const indices = findFifteenSubsetIndices(grid);
    if (!indices) return null;
    return indices.map((idx) => cardKey(grid[idx]));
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
    if (!findValidFifteenSet(st.grid) && st.stock.length === 0 && !st.won && !st.countedLoss) {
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
    if (st.won || st.selectedIds.length === 0) return false;
    const chosen = getSelectedCards(st);
    if (chosen.length !== st.selectedIds.length) return false;
    if (sumCards(chosen) !== 15) return false;
    commitRemoveIds(st, [...st.selectedIds], chosen.length * 15);
    return true;
  }

  function tryPairRemove(st, idA, idB) {
    if (st.won || !idA || !idB || idA === idB) return false;
    const cardA = st.grid.find((c) => c && cardKey(c) === idA);
    const cardB = st.grid.find((c) => c && cardKey(c) === idB);
    if (!cardA || !cardB || cardValue(cardA) + cardValue(cardB) !== 15) return false;
    commitRemoveIds(st, [idA, idB], 30);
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

    const currentSum = sumCards(getSelectedCards(st));
    if (currentSum + cardValue(candidateCard) > 15) {
      utils.showToast("Summe über 15 nicht möglich.");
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
    const val = cardValue(source);
    if (val === 15) {
      commitRemoveIds(st, [id], 15);
      return true;
    }
    const needed = 15 - val;
    if (needed <= 0) return false;
    const partner = st.grid.find((c) => c && cardKey(c) !== id && cardValue(c) === needed);
    if (!partner) return false;
    return tryPairRemove(st, id, cardKey(partner));
  }

  function clearDragLayer() {
    if (!host.dragLayer) return;
    host.dragLayer.innerHTML = "";
    host.dragLayer.style.display = "none";
  }

  const Engine = {
    id: "fifteens",
    name: "Fifteens",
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
      const match = findValidFifteenSet(st.grid);
      if (match && match.length > 0) {
        st.hintIds = match;
        host.renderHost();
        utils.showToast(`Summe 15: ${match.join(" + ")}`);
        return;
      }
      if (st.stock.length > 0 && st.grid.some((c) => !c)) {
        utils.showToast("Nachziehen vom Stapel möglich.");
        return;
      }
      utils.showToast("Kein gültiger 15er-Zug verfügbar.");
    },

    canAutoComplete(st) {
      return !st.won && st.stock.length === 0 && Boolean(findValidFifteenSet(st.grid));
    },

    runAutoComplete(st) {
      let guard = 0;
      while (!st.won && guard < 60) {
        const set = findValidFifteenSet(st.grid);
        if (!set) break;
        st.selectedIds = set;
        if (!tryRemoveSelected(st)) break;
        guard += 1;
      }
    },

    animateDeal() {
      const root = host.boardRoot || document;
      const cells = root.querySelectorAll(".ff-grid .ff-cell");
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
      board.className = "ff-board";

      const topRow = document.createElement("div");
      topRow.className = "ff-top-row";

      const piles = document.createElement("div");
      piles.className = "ff-piles";

      const stockSlot = document.createElement("div");
      stockSlot.className = "ff-pile-slot pile slot-outline";
      stockSlot.dataset.action = "stock";
      if (st.stock.length > 0) {
        const backCard = utils.createCardFaceDOM(
          { ...enrichCard(st.stock[st.stock.length - 1]), faceUp: false },
          { extraClass: "ff-stock-top" }
        );
        stockSlot.appendChild(backCard);
      }
      const stockBadge = document.createElement("span");
      stockBadge.className = "ff-badge";
      stockBadge.textContent = String(st.stock.length);
      stockSlot.appendChild(stockBadge);

      const discardSlot = document.createElement("div");
      discardSlot.className = "ff-pile-slot pile slot-outline";
      discardSlot.dataset.action = "discard";
      const discardBadge = document.createElement("span");
      discardBadge.className = "ff-badge";
      discardBadge.textContent = String(st.discarded);
      discardSlot.appendChild(discardBadge);

      piles.appendChild(stockSlot);
      piles.appendChild(discardSlot);

      const selectedSum = sumCards(getSelectedCards(st));

      const status = document.createElement("div");
      status.className = "ff-status";
      status.textContent =
        st.selectedIds.length > 0
          ? `Auswahl: ${selectedSum} / 15`
          : "Karten mit Summe 15 wählen (Ass = 15)";

      const dealBtn = document.createElement("button");
      dealBtn.type = "button";
      dealBtn.className = "ff-action-btn";
      dealBtn.dataset.action = "deal";
      dealBtn.textContent = `Nachziehen (${st.stock.length})`;
      dealBtn.disabled = st.won || st.stock.length === 0 || !st.grid.some((c) => !c);

      topRow.appendChild(piles);
      topRow.appendChild(status);
      topRow.appendChild(dealBtn);

      const gridEl = document.createElement("div");
      gridEl.className = "ff-grid";

      for (let i = 0; i < GRID_SIZE; i++) {
        const cell = document.createElement("div");
        cell.className = "ff-cell slot-outline";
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
          if (isInFlight) classes.push("ff-in-flight");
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

      const cardEl = e.target.closest(".ff-grid .card[data-card-id]");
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
        if (el.matches && el.matches(".ff-grid .card[data-card-id]")) {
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
        if (el.matches && el.matches(".ff-grid .card[data-card-id]")) {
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
      const cardEl = e.target.closest(".ff-grid .card[data-card-id]");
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
