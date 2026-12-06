(() => {
    "use strict";

    const { utils, host } = window.CardGameHub;
    const STYLE_ID = "style-fifteens";
    const GRID_SIZE = 16;

    let dragCtx = null;
    let lastClickTime = 0;
    let lastClickCardId = null;
    let removingIds = new Set();
    let arrivingIndices = new Set();
    let isAnimating = false;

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
        .ff-cell .card.ff-hidden-slot {
            opacity: 0 !important;
            pointer-events: none !important;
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
            will-change: transform, opacity;
            transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 300ms ease;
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

    function cloneCard(card) {
        return card ? { ...card, faceUp: true } : null;
    }

    function drawFaceUpCard(card) {
        if (!card) return null;
        return { ...card, faceUp: true };
    }

    function cloneStateCore(st) {
        return {
            score: st.score,
            moves: st.moves,
            seconds: st.seconds,
            won: st.won,
            countedLoss: st.countedLoss,
            grid: st.grid.map(cloneCard),
 stock: st.stock.map(cloneCard),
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

    function runDiscardAnimation(cardIds, onDone) {
        const root = host.boardRoot || document;
        const container = getAnimContainer();
        const discardEl = root.querySelector('[data-action="discard"]');
        const discardRect = discardEl
        ? discardEl.getBoundingClientRect()
        : { left: 20, top: 20, width: 72, height: 96 };

        const items = [];
        for (const id of cardIds) {
            const el = root.querySelector(`.ff-grid .card[data-card-id="${id}"]`);
            if (el) {
                items.push({ el, rect: el.getBoundingClientRect() });
            }
        }

        if (!items.length) {
            onDone();
            return;
        }

        let doneCount = 0;
        const finish = () => {
            doneCount += 1;
            if (doneCount >= items.length) onDone();
        };

            items.forEach(({ el, rect }, i) => {
                const ghost = el.cloneNode(true);
                ghost.classList.remove("selected", "hint-highlight", "drop-target", "ff-hidden-slot");
                ghost.classList.add("ff-fly-card");
                ghost.style.left = `${rect.left}px`;
                ghost.style.top = `${rect.top}px`;
                ghost.style.width = `${rect.width}px`;
                ghost.style.height = `${rect.height}px`;
                ghost.style.opacity = "1";
                ghost.style.transform = "translate3d(0, 0, 0) scale(1)";
                container.appendChild(ghost);

                const dx = discardRect.left - rect.left;
                const dy = discardRect.top - rect.top;

                setTimeout(() => {
                    requestAnimationFrame(() => {
                        ghost.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(0.75)`;
                        ghost.style.opacity = "0.15";
                    });
                }, i * 50);

                setTimeout(() => {
                    ghost.remove();
                    finish();
                }, 360 + i * 50);
            });
    }

    function runDealAnimation(indices, onDone) {
        const root = host.boardRoot || document;
        const container = getAnimContainer();
        const stockEl = root.querySelector('[data-action="stock"]');
        const stockRect = stockEl
        ? stockEl.getBoundingClientRect()
        : { left: 20, top: 20, width: 72, height: 96 };

        const targets = [];
        for (const idx of indices) {
            const el = root.querySelector(`.ff-grid .ff-cell[data-index="${idx}"] .card`);
            if (el) {
                targets.push({ idx, el, rect: el.getBoundingClientRect() });
            }
        }

        if (!targets.length) {
            arrivingIndices.clear();
            if (onDone) onDone();
            return;
        }

        let doneCount = 0;
        const finishOne = (idx) => {
            arrivingIndices.delete(idx);
            const cellCard = root.querySelector(`.ff-grid .ff-cell[data-index="${idx}"] .card`);
            if (cellCard) cellCard.classList.remove("ff-hidden-slot");
            doneCount += 1;
            if (doneCount >= targets.length && onDone) onDone();
        };

            targets.forEach(({ idx, el, rect }, i) => {
                const ghost = el.cloneNode(true);
                ghost.classList.remove("selected", "hint-highlight", "drop-target", "ff-hidden-slot");
                ghost.classList.add("ff-fly-card");

                const startDx = stockRect.left - rect.left;
                const startDy = stockRect.top - rect.top;

                ghost.style.left = `${rect.left}px`;
                ghost.style.top = `${rect.top}px`;
                ghost.style.width = `${rect.width}px`;
                ghost.style.height = `${rect.height}px`;
                ghost.style.opacity = "0.6";
                ghost.style.transform = `translate3d(${startDx}px, ${startDy}px, 0) scale(0.85)`;
                container.appendChild(ghost);

                const delay = i * 55;
                setTimeout(() => {
                    requestAnimationFrame(() => {
                        ghost.style.transform = "translate3d(0, 0, 0) scale(1)";
                        ghost.style.opacity = "1";
                    });
                }, delay);

                setTimeout(() => {
                    ghost.remove();
                    finishOne(idx);
                }, delay + 340);
            });
    }

    function startDealWithAnimation(indices) {
        if (!indices.length) return;
        isAnimating = true;
        arrivingIndices = new Set(indices);
        host.renderHost();
        runDealAnimation(indices, () => {
            isAnimating = false;
            host.renderHost();
        });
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
        const refilledIndices = [];
        for (let i = 0; i < st.grid.length; i++) {
            if (!st.grid[i] && st.stock.length > 0) {
                st.grid[i] = drawFaceUpCard(st.stock.pop());
                refilledIndices.push(i);
            }
        }
        return refilledIndices;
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
        if (isAnimating) return;
        isAnimating = true;
        removingIds = new Set(idsToRemove);
        st.selectedIds = [];
        st.hintIds = [];
        host.renderHost();

        runDiscardAnimation(idsToRemove, () => {
            st.history.push(cloneStateCore({ ...st, selectedIds: [], hintIds: [] }));
            for (let i = 0; i < st.grid.length; i++) {
                if (st.grid[i] && removingIds.has(cardKey(st.grid[i]))) {
                    st.grid[i] = null;
                    st.discarded += 1;
                }
            }
            removingIds.clear();
            st.moves += 1;
            st.score += scoreGain;
            const refilled = refillEmptySlots(st);
            host.SoundFX.foundation(Math.min(st.moves, 8));
            checkEndConditions(st);
            host.persistCurrentGame();

            if (refilled.length > 0) {
                arrivingIndices = new Set(refilled);
                host.renderHost();
                runDealAnimation(refilled, () => {
                    isAnimating = false;
                    host.renderHost();
                });
            } else {
                isAnimating = false;
                host.renderHost();
            }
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
        if (isAnimating || st.won || st.stock.length === 0) return false;
        const hasEmpty = st.grid.some((c) => !c);
        if (!hasEmpty) {
            utils.showToast(host.getI18n().noEmptySlots || "Keine freien Felder auf dem Tableau.");
            return false;
        }
        st.history.push(cloneStateCore(st));
        const refilled = refillEmptySlots(st);
        st.selectedIds = [];
        st.hintIds = [];
        st.moves += 1;
        host.SoundFX.card();
        checkEndConditions(st);
        host.persistCurrentGame();

        if (refilled.length > 0) {
            startDealWithAnimation(refilled);
        } else {
            host.renderHost();
        }
        return true;
    }

    function toggleSelectCard(st, id) {
        if (isAnimating || st.won || !id) return;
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
        if (isAnimating || st.won || !id) return false;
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
            const deck = utils.shuffleDeck(utils.createDeck()).map((c) => ({ ...c, faceUp: true }));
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
                grid: st.grid.map(cloneCard),
 stock: st.stock.map(cloneCard),
 discarded: st.discarded,
 selectedIds: [...st.selectedIds],
 hintIds: [...st.hintIds],
 history: st.history.map(cloneStateCore)
            };
        },

        restoreFromSnapshot(snap) {
            isAnimating = false;
            removingIds.clear();
            arrivingIndices.clear();
            return {
                score: snap.score ?? 0,
                moves: snap.moves ?? 0,
                seconds: 0,
                history: [],
                won: false,
                countedLoss: false,
                grid: (snap.grid || []).map(cloneCard),
 stock: (snap.stock || []).map(cloneCard),
 discarded: snap.discarded ?? 0,
 selectedIds: [],
 hintIds: []
            };
        },

        undo(st) {
            if (isAnimating || !st || !st.history || st.history.length === 0) return;
            const prev = st.history.pop();
            st.score = prev.score;
            st.moves = prev.moves;
            st.won = prev.won;
            st.countedLoss = prev.countedLoss;
            st.grid = prev.grid.map(cloneCard);
            st.stock = prev.stock.map(cloneCard);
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
            const allIndices = Array.from({ length: GRID_SIZE }, (_, i) => i);
            startDealWithAnimation(allIndices);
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
                    { ...st.stock[st.stock.length - 1], faceUp: false },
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
            dealBtn.disabled = isAnimating || st.won || st.stock.length === 0 || !st.grid.some((c) => !c);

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
                    const faceUpCard = { ...card, faceUp: true };
                    const id = cardKey(faceUpCard);
                    const isSelected = st.selectedIds.includes(id);
                    const isHint = st.hintIds.includes(id);
                    const isHiddenSlot = removingIds.has(id) || arrivingIndices.has(i);
                    const isDraggingSource = dragCtx && dragCtx.active && dragCtx.cardId === id;
                    const isDropTarget =
                    dragCtx &&
                    dragCtx.active &&
                    dragCtx.hoverCardId === id &&
                    dragCtx.cardId !== id;

                    const classes = [];
                    if (isHiddenSlot) classes.push("ff-hidden-slot");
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
            if (isAnimating) return;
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
            if (!cardEl || st.won || cardEl.classList.contains("ff-hidden-slot")) return;

            const cardId = cardEl.dataset.cardId;
            if (arrivingIndices.size > 0 || removingIds.has(cardId)) return;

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
            if (!dragCtx || isAnimating) return;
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

            if (isAnimating) {
                host.renderHost();
                return;
            }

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
            if (isAnimating) return;
            const cardEl = e.target.closest(".ff-grid .card[data-card-id]");
            if (!cardEl || st.won || cardEl.classList.contains("ff-hidden-slot")) return;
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
