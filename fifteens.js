(() => {
  "use strict";

  const { utils, host } = window.CardGameHub;
  const STYLE_ID = "style-fifteens";
  const GRID_SIZE = 16;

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
      grid: st.grid.map(enrichCard),
      stock: st.stock.map(enrichCard),
      discarded: st.discarded,
      selectedIds: [...st.selectedIds],
      hintIds: [...st.hintIds]
    };
  }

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
    const active = [];
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) {
        active.push({ idx: i, card: grid[i], id: cardKey(grid[i]), val: cardValue(grid[i]) });
      }
    }
    for (let i = 0; i < active.length; i++) {
      if (active[i].val === 15) return [active[i].id];
      for (let j = i + 1; j < active.length; j++) {
        if (active[i].val + active[j].val === 15) {
          return [active[i].id, active[j].id];
        }
        for (let k = j + 1; k < active.length; k++) {
          if (active[i].val + active[j].val + active[k].val === 15) {
            return [active[i].id, active[j].id, active[k].id];
          }
          for (let m = k + 1; m < active.length; m++) {
            if (active[i].val + active[j].val + active[k].val + active[m].val === 15) {
              return [active[i].id, active[j].id, active[k].id, active[m].id];
            }
          }
        }
      }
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

    createInitialState() {
      flyingSlots.clear();
      const deck = utils.shuffleDeck(utils.createDeck()).map(enrichCard);
      const grid = deck.slice(0, GRID_SIZE);
      const stock = deck.slice(GRID_SIZE);
      return {
        score: 0,
        moves: 0,
        seconds: 0,
        history: [],
        won: false,
        countedLoss: false,
        grid,
        stock,
        discarded: 0,
        selectedIds: [],
        hintIds: []
      };
    },

    cloneSnapshot(st) {
      return {
        score: st.score,
        moves: st.moves,
        seconds: st.seconds,
        won: st.won,
        countedLoss: st.countedLoss,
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
      cells.forEach((cell, idx) => {
        const cardEl = cell.querySelector(".card[data-card-id]");
        if (!cardEl) return;
        const parts = String(cardEl.dataset.cardId).split("-");
        const suit = parts[0];
        const rank = Number(parts.slice(1).join("-"));
        if (suit && !Number.isNaN(rank)) {
          spawnDealFlight({ suit, rank }, idx, idx);
        }
      });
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
