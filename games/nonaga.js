import {
    HEX_SIZE,
    hexStrToPixel,
    getHexPoints,
    initDiscPieces,
    initTokens,
    replaceAt,
    getValidDiscPlacements,
    getDiscBlockReason,
    getMovableDiscs,
    getValidTokenMoves,
    hasAnyTokenMove,
    getWinningConnection,
    checkWin,
    VIEWBOX_SIZE,
    MIN_VIEWPORT_ZOOM,
    getVisibleFrame,
    getOpenSpots,
    computeBoardCamera,
    clampViewport,
    zoomViewportAt,
    panViewport,
    chooseAIMove,
} from './nonaga-logic.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'cowneck-nonaga-save-v1';
const THEME_STORAGE_KEY = 'cowneck-nonaga-theme-v1';
const VALID_THEMES = new Set(['system', 'light', 'dark']);

function loadTheme() {
    try {
        const saved = localStorage.getItem(THEME_STORAGE_KEY);
        if (VALID_THEMES.has(saved)) return saved;
    } catch {
        /* ignore storage errors */
    }
    return 'system';
}

function saveTheme(theme) {
    try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
        /* ignore storage errors */
    }
}

const colorSchemeQuery = window.matchMedia?.('(prefers-color-scheme: dark)');

function applyTheme(theme) {
    const isDark =
        theme === 'dark' || (theme !== 'light' && Boolean(colorSchemeQuery?.matches));
    const root = document.documentElement;
    root.classList.toggle('dark-mode', isDark);
    root.classList.toggle('light-mode', !isDark);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
        meta.setAttribute('content', isDark ? '#11100f' : '#f5f5f4');
    }
}

let currentTheme = loadTheme();
let showSettings = false;
applyTheme(currentTheme);

colorSchemeQuery?.addEventListener?.('change', () => {
    if (currentTheme === 'system') {
        applyTheme('system');
    }
});

const HEX_POINTS = getHexPoints(HEX_SIZE);
const INNER_HEX_POINTS = getHexPoints(HEX_SIZE - 4);

function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [key, val] of Object.entries(attrs)) {
        el.setAttribute(key, String(val));
    }
    return el;
}

// --- State Management & Persistence ---

function createFreshState(gameMode = 'ai', difficulty = 'tactical', humanSide = 'p1') {
    const aiSide = gameMode === 'ai' ? (humanSide === 'p1' ? 'p2' : 'p1') : null;
    return {
        gameMode,
        difficulty,
        humanSide,
        discPieces: initDiscPieces(),
        tokens: initTokens(),
        turn: 'p1',
        step: aiSide === 'p1' ? 'ai_thinking' : 'token_select',
        turnNumber: 1,
        selectedItem: null,
        lastPlacedDisc: null,
        lastMove: null,
        pendingMove: null,
        winner: null,
        winReason: 'connect',
        notice: null,
        history: [],
        replacedGame: null,
        showRules: false,
        hideGameOverOverlay: false,
    };
}

function loadSavedState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? restoreState(JSON.parse(raw)) : null;
    } catch {
        return null;
    }
}

// Rebuilds a playable state from saved data, or returns null if the data is unusable
function restoreState(data) {
    try {
        if (!data || !Array.isArray(data.discPieces) || data.discPieces.length !== 19) return null;
        if (!data.tokens || !Array.isArray(data.tokens.p1) || !Array.isArray(data.tokens.p2)) return null;
        if (data.tokens.p1.length !== 3 || data.tokens.p2.length !== 3) return null;

        const gameMode = data.gameMode === '2p' ? '2p' : 'ai';
        const difficulty = ['casual', 'tactical', 'master'].includes(data.difficulty)
            ? data.difficulty
            : 'tactical';
        const humanSide = data.humanSide === 'p2' ? 'p2' : 'p1';
        const aiSide = gameMode === 'ai' ? (humanSide === 'p1' ? 'p2' : 'p1') : null;
        const turn = data.turn === 'p2' ? 'p2' : 'p1';

        let step = data.step;
        if (step === 'token_dest') step = 'token_select';
        if (step === 'disc_dest') step = 'disc_select';
        if (step === 'ai_animating') step = 'ai_thinking';
        if (!['token_select', 'disc_select', 'ai_thinking', 'game_over'].includes(step)) {
            step = aiSide === turn ? 'ai_thinking' : 'token_select';
        }
        // If reloaded mid-AI-turn when AI already slid a token (pendingMove set), restore from last snapshot cleanly
        if (aiSide === turn && step !== 'game_over') {
            step = 'ai_thinking';
        }

        return {
            gameMode,
            difficulty,
            humanSide,
            discPieces: data.discPieces.map((d, i) => ({
                id: typeof d.id === 'number' ? d.id : i,
                coord: String(d.coord),
            })),
            tokens: {
                p1: data.tokens.p1.map(String),
                p2: data.tokens.p2.map(String),
            },
            turn,
            step,
            turnNumber: Number.isInteger(data.turnNumber) && data.turnNumber >= 1 ? data.turnNumber : 1,
            selectedItem: null,
            lastPlacedDisc: typeof data.lastPlacedDisc === 'string' ? data.lastPlacedDisc : null,
            lastMove: data.lastMove || null,
            pendingMove: step === 'disc_select' ? data.pendingMove || null : null,
            winner: step === 'game_over' && (data.winner === 'p1' || data.winner === 'p2') ? data.winner : null,
            winReason: data.winReason === 'blockade' ? 'blockade' : 'connect',
            notice: null,
            history: Array.isArray(data.history) ? data.history.slice(-40) : [],
            replacedGame: data.replacedGame || null,
            showRules: false,
            hideGameOverOverlay: false,
        };
    } catch {
        return null;
    }
}

// Most recent saveable snapshot of the game on screen
let lastSavedGame = null;

function persistState(st) {
    try {
        // Don't persist transient mid-animation AI state where token moved without disc
        if (st.step === 'ai_animating') return;
        const payload = {
            gameMode: st.gameMode,
            difficulty: st.difficulty,
            humanSide: st.humanSide,
            discPieces: st.discPieces,
            tokens: st.tokens,
            turn: st.turn,
            step: st.step,
            turnNumber: st.turnNumber,
            lastPlacedDisc: st.lastPlacedDisc,
            lastMove: st.lastMove,
            pendingMove: st.pendingMove,
            winner: st.winner,
            winReason: st.winReason,
            history: st.history.slice(-40),
            replacedGame: st.replacedGame,
        };
        lastSavedGame = payload;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
        /* ignore storage errors */
    }
}

let state = loadSavedState() || createFreshState();
let sessionId = 0;
let pendingTimers = [];
let aiScheduledForSession = -1;

// --- DOM References ---

const els = {
    turnPill: document.getElementById('turn-pill'),
    btnUndo: document.getElementById('btn-undo'),
    btnRules: document.getElementById('btn-rules'),
    btnRestart: document.getElementById('btn-restart'),
    modeAi: document.getElementById('mode-ai'),
    mode2p: document.getElementById('mode-2p'),
    aiSideGroup: document.getElementById('ai-side-group'),
    aiDiffGroup: document.getElementById('ai-diff-group'),
    mode2pNote: document.getElementById('mode-2p-note'),
    sideP1: document.getElementById('side-p1'),
    sideP2: document.getElementById('side-p2'),
    diffBtns: Array.from(document.querySelectorAll('[data-diff]')),
    statusBar: document.getElementById('status-bar'),
    statusDot: document.getElementById('status-dot'),
    stepBadge: document.getElementById('step-badge'),
    statusText: document.getElementById('status-text'),
    btnShowResult: document.getElementById('btn-show-result'),
    boardStage: document.getElementById('board-stage'),
    boardSvg: document.getElementById('board-svg'),
    boardViewport: document.getElementById('board-viewport'),
    boardCamera: document.getElementById('board-camera'),
    btnResetView: document.getElementById('btn-reset-view'),
    layerOrigin: document.getElementById('layer-origin'),
    layerDiscs: document.getElementById('layer-discs'),
    layerGhosts: document.getElementById('layer-ghosts'),
    layerTrails: document.getElementById('layer-trails'),
    layerRays: document.getElementById('layer-rays'),
    layerWin: document.getElementById('layer-win'),
    layerTokens: document.getElementById('layer-tokens'),
    layerTargets: document.getElementById('layer-targets'),
    gameoverPill: document.getElementById('gameover-pill'),
    gameoverDot: document.getElementById('gameover-dot'),
    gameoverTitle: document.getElementById('gameover-title'),
    btnViewBoard: document.getElementById('btn-view-board'),
    btnGameoverUndo: document.getElementById('btn-gameover-undo'),
    btnPlayAgain: document.getElementById('btn-play-again'),
    legendP1: document.getElementById('legend-p1'),
    legendP2: document.getElementById('legend-p2'),
    rulesModal: document.getElementById('nonaga-rules-modal'),
    btnRulesDone: document.getElementById('btn-rules-done'),
    btnSettings: document.getElementById('btn-settings'),
    settingsModal: document.getElementById('nonaga-settings-modal'),
    btnSettingsDone: document.getElementById('btn-settings-done'),
    themeBtns: Array.from(document.querySelectorAll('[data-theme-opt]')),
};

// Persistent SVG element pools (keyed by stable ID for smooth CSS transform glides)
const discNodeMap = new Map();
const tokenNodeMap = new Map();

function buildPersistentSvgNodes() {
    // 19 wooden discs with stable IDs 0..18
    for (let id = 0; id < 19; id++) {
        const g = svgEl('g', { class: 'disc-piece svg-interactive', 'data-disc-id': id });
        const base = svgEl('polygon', { points: HEX_POINTS, class: 'disc-base' });
        const ring = svgEl('circle', {
            r: '19',
            fill: 'none',
            stroke: 'rgba(146, 100, 52, 0.2)',
            'stroke-width': '1.2',
            class: 'pointer-events-none',
        });
        const movableFill = svgEl('polygon', {
            points: INNER_HEX_POINTS,
            fill: '#fef08a',
            'fill-opacity': '0.38',
            class: 'disc-movable-fill pointer-events-none',
            style: 'display:none',
        });
        const focusRing = svgEl('polygon', {
            points: HEX_POINTS,
            fill: 'none',
            stroke: '#2563eb',
            'stroke-width': '3',
            opacity: '0',
            class: 'focus-ring pointer-events-none',
        });
        const pinIcon = svgEl('g', {
            class: 'pointer-events-none',
            opacity: '0.78',
            'aria-hidden': 'true',
            style: 'display:none',
        });
        pinIcon.appendChild(
            svgEl('circle', { r: '7.5', fill: '#f5ebe0', stroke: '#92400e', 'stroke-width': '1.2' })
        );
        pinIcon.appendChild(
            svgEl('rect', { x: '-3', y: '-1', width: '6', height: '4.6', rx: '1', fill: '#78350f' })
        );
        pinIcon.appendChild(
            svgEl('path', {
                d: 'M -1.8 -1 V -2.4 A 1.8 1.8 0 0 1 1.8 -2.4 V -1',
                fill: 'none',
                stroke: '#78350f',
                'stroke-width': '1.2',
                'stroke-linecap': 'round',
            })
        );

        g.append(base, ring, movableFill, focusRing, pinIcon);
        els.layerDiscs.appendChild(g);
        discNodeMap.set(id, { g, base, movableFill, pinIcon });
    }

    // 6 tokens with stable IDs (p1-0..2, p2-0..2)
    for (const side of ['p1', 'p2']) {
        const isP1 = side === 'p1';
        for (let idx = 0; idx < 3; idx++) {
            const key = `${side}-${idx}`;
            const g = svgEl('g', { class: 'token-piece svg-interactive', 'data-token-key': key });
            const hit = svgEl('circle', { r: '20', fill: 'transparent' });
            const winRing = svgEl('circle', {
                r: '19',
                fill: 'none',
                stroke: '#f59e0b',
                'stroke-width': '3.5',
                class: 'win-pulse pointer-events-none',
                style: 'display:none',
            });
            const selectRing = svgEl('circle', {
                r: '18.5',
                fill: '#fef08a',
                stroke: '#eab308',
                'stroke-width': '2',
                class: 'pointer-events-none',
                style: 'display:none',
            });
            const hoverRing = svgEl('circle', {
                r: '16.5',
                fill: 'none',
                stroke: isP1 ? 'rgba(239,68,68,0.45)' : 'rgba(28,25,23,0.38)',
                'stroke-width': '2.5',
                class: 'token-hover-ring pointer-events-none',
                style: 'display:none',
            });
            const focusRing = svgEl('circle', {
                r: '17',
                fill: 'none',
                stroke: '#2563eb',
                'stroke-width': '2.5',
                opacity: '0',
                class: 'focus-ring pointer-events-none',
            });
            const body = svgEl('circle', {
                r: '12.5',
                fill: isP1 ? '#dc2626' : '#1c1917',
                stroke: isP1 ? '#991b1b' : '#0c0a09',
                'stroke-width': '1.5',
            });
            const spec = svgEl('circle', {
                r: '8.5',
                fill: 'none',
                stroke: isP1 ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.2)',
                'stroke-width': '1.2',
                class: 'pointer-events-none',
            });

            g.append(hit, winRing, selectRing, hoverRing, focusRing, body, spec);
            els.layerTokens.appendChild(g);
            tokenNodeMap.set(key, { g, winRing, selectRing, hoverRing });
        }
    }
}

// --- Timers & Turn Lifecycle ---

function getAiSide(st = state) {
    return st.gameMode === 'ai' ? (st.humanSide === 'p1' ? 'p2' : 'p1') : null;
}

function clearPendingTimers() {
    for (let i = 0; i < pendingTimers.length; i++) {
        clearTimeout(pendingTimers[i]);
    }
    pendingTimers = [];
    aiScheduledForSession = -1;
}

function scheduleTimer(fn, ms) {
    const id = setTimeout(fn, ms);
    pendingTimers.push(id);
    return id;
}

function getDiscCoords(st = state) {
    return st.discPieces.map((d) => d.coord);
}

function relocateDiscPiece(discPieces, fromCoord, toCoord) {
    return discPieces.map((d) => (d.coord === fromCoord ? { ...d, coord: toCoord } : d));
}

function advanceToPlayer(nextSide) {
    const coords = getDiscCoords();
    if (!hasAnyTokenMove(nextSide, coords, state.tokens)) {
        state.turn = nextSide;
        state.winner = nextSide === 'p1' ? 'p2' : 'p1';
        state.winReason = 'blockade';
        state.step = 'game_over';
        state.hideGameOverOverlay = false;
        return;
    }
    state.turn = nextSide;
    if (nextSide === 'p1') {
        state.turnNumber += 1;
    }
    state.step = getAiSide() === nextSide ? 'ai_thinking' : 'token_select';
}

function startNewGame(nextMode = state.gameMode, nextHumanSide = state.humanSide) {
    sessionId += 1;
    clearPendingTimers();
    resetViewport();
    // Keep an unfinished game so Undo can bring it back
    const isUnfinished = state.history.length > 0 && state.step !== 'game_over';
    const replacedGame = isUnfinished ? { ...lastSavedGame, replacedGame: null } : state.replacedGame;
    state = createFreshState(nextMode, state.difficulty, nextHumanSide);
    state.replacedGame = replacedGame;
    camera = null;
    if (isUnfinished) state.notice = 'New game. Undo brings back the last one.';
    render();
    maybeScheduleAI();
}

function restoreReplacedGame() {
    const restored = restoreState(state.replacedGame);
    state.replacedGame = null;
    if (restored) {
        sessionId += 1;
        clearPendingTimers();
        resetViewport();
        state = restored;
        camera = null;
    }
    render();
    maybeScheduleAI();
}

function handleUndo() {
    if (state.history.length === 0) {
        if (state.replacedGame) restoreReplacedGame();
        return;
    }
    sessionId += 1;
    clearPendingTimers();

    const snap = state.history[state.history.length - 1];
    state.history = state.history.slice(0, -1);
    state.discPieces = snap.discPieces;
    state.tokens = snap.tokens;
    state.turn = snap.turn;
    state.turnNumber = snap.turnNumber;
    state.lastPlacedDisc = snap.lastPlacedDisc;
    state.lastMove = snap.lastMove;
    state.pendingMove = null;
    state.selectedItem = null;
    state.winner = null;
    state.winReason = 'connect';
    state.notice = null;
    state.hideGameOverOverlay = false;
    state.step = 'token_select';
    render();
}

function maybeScheduleAI() {
    const aiSide = getAiSide();
    if (state.step !== 'ai_thinking' || !aiSide || state.turn !== aiSide) return;
    if (aiScheduledForSession === sessionId) return;

    const currentSession = sessionId;
    aiScheduledForSession = currentSession;

    scheduleTimer(() => {
        if (sessionId !== currentSession) return;
        const activeAiSide = getAiSide();
        if (state.step !== 'ai_thinking' || !activeAiSide || state.turn !== activeAiSide) return;

        const coords = getDiscCoords();
        const move = chooseAIMove(coords, state.tokens, state.lastPlacedDisc, activeAiSide, state.difficulty);
        const otherSide = activeAiSide === 'p1' ? 'p2' : 'p1';

        if (!move) {
            state.winner = otherSide;
            state.winReason = 'blockade';
            state.step = 'game_over';
            state.hideGameOverOverlay = false;
            render();
            return;
        }

        const tokenFrom = state.tokens[activeAiSide][move.tIdx];
        const nextTokens = {
            ...state.tokens,
            [activeAiSide]: replaceAt(state.tokens[activeAiSide], move.tIdx, move.tDest),
        };

        state.step = 'ai_animating';
        state.tokens = nextTokens;
        state.notice = null;
        state.pendingMove = { side: activeAiSide, tokenFrom, tokenTo: move.tDest };

        if (checkWin(nextTokens[activeAiSide])) {
            state.lastMove = {
                side: activeAiSide,
                tokenFrom,
                tokenTo: move.tDest,
                discFrom: null,
                discTo: null,
            };
            state.pendingMove = null;
            state.winner = activeAiSide;
            state.winReason = 'connect';
            state.step = 'game_over';
            state.hideGameOverOverlay = false;
            render();
            return;
        }

        render();

        if (move.dSrc && move.dDest) {
            scheduleTimer(() => {
                if (sessionId !== currentSession) return;

                // Raise the moving disc node to the top of #layer-discs so it glides cleanly over neighbors
                const movedPiece = state.discPieces.find((d) => d.coord === move.dSrc);
                if (movedPiece) {
                    const node = discNodeMap.get(movedPiece.id);
                    if (node) els.layerDiscs.appendChild(node.g);
                }

                state.discPieces = relocateDiscPiece(state.discPieces, move.dSrc, move.dDest);
                state.lastPlacedDisc = move.dDest;
                state.lastMove = {
                    side: activeAiSide,
                    tokenFrom,
                    tokenTo: move.tDest,
                    discFrom: move.dSrc,
                    discTo: move.dDest,
                };
                state.pendingMove = null;
                aiScheduledForSession = -1;
                advanceToPlayer(otherSide);
                render();
                maybeScheduleAI();
            }, 560);
        } else {
            // Skipped disc step: clear pin so an older disc isn't wrongly pinned next turn
            state.lastPlacedDisc = null;
            state.lastMove = {
                side: activeAiSide,
                tokenFrom,
                tokenTo: move.tDest,
                discFrom: null,
                discTo: null,
            };
            state.pendingMove = null;
            state.notice = 'No edge discs could move without splitting the board.';
            aiScheduledForSession = -1;
            advanceToPlayer(otherSide);
            render();
            maybeScheduleAI();
        }
    }, 360);
}

// --- Human Interaction ---

function computeDerived() {
    const coords = getDiscCoords();
    const discSet = new Set(coords);
    const occupiedSet = new Set([...state.tokens.p1, ...state.tokens.p2]);

    const tokenMovesByPiece = new Map();
    if (state.step === 'token_select' || state.step === 'token_dest') {
        const activeTokens = state.tokens[state.turn];
        for (let i = 0; i < activeTokens.length; i++) {
            const c = activeTokens[i];
            tokenMovesByPiece.set(c, getValidTokenMoves(c, coords, state.tokens, discSet, occupiedSet));
        }
    }

    const validTokenTargets =
        state.step === 'token_dest' && state.selectedItem
            ? tokenMovesByPiece.get(state.selectedItem) || []
            : [];

    const movableDiscs =
        state.step === 'disc_select' || state.step === 'disc_dest'
            ? getMovableDiscs(coords, state.tokens, state.lastPlacedDisc, discSet, occupiedSet)
            : [];
    const movableDiscSet = new Set(movableDiscs);

    const validGhostDiscs =
        state.step === 'disc_dest' && state.selectedItem
            ? getValidDiscPlacements(coords, state.selectedItem, discSet)
            : [];

    return {
        coords,
        discSet,
        occupiedSet,
        tokenMovesByPiece,
        validTokenTargets,
        movableDiscSet,
        validGhostDiscs,
    };
}

function handleHexClick(coord) {
    if (state.step === 'ai_thinking' || state.step === 'ai_animating' || state.step === 'game_over') {
        return;
    }

    const { coords, discSet, occupiedSet, tokenMovesByPiece, validTokenTargets, movableDiscSet, validGhostDiscs } =
        computeDerived();

    if (state.step === 'token_select') {
        if (state.tokens[state.turn].includes(coord)) {
            const moves = tokenMovesByPiece.get(coord) || [];
            if (moves.length > 0) {
                state.notice = null;
                state.selectedItem = coord;
                state.step = 'token_dest';
                render();
            } else {
                state.notice = 'That token is blocked on all sides.';
                render();
            }
        }
        return;
    }

    if (state.step === 'token_dest') {
        if (coord === state.selectedItem) {
            state.selectedItem = null;
            state.step = 'token_select';
            render();
            return;
        }
        if (state.tokens[state.turn].includes(coord)) {
            const moves = tokenMovesByPiece.get(coord) || [];
            if (moves.length > 0) {
                state.notice = null;
                state.selectedItem = coord;
                render();
            }
            return;
        }
        if (validTokenTargets.includes(coord)) {
            state.history = [
                ...state.history,
                {
                    discPieces: state.discPieces.map((d) => ({ ...d })),
                    tokens: { p1: state.tokens.p1.slice(), p2: state.tokens.p2.slice() },
                    turn: state.turn,
                    turnNumber: state.turnNumber,
                    lastPlacedDisc: state.lastPlacedDisc,
                    lastMove: state.lastMove,
                },
            ];
            state.replacedGame = null;
            state.notice = null;

            const idx = state.tokens[state.turn].indexOf(state.selectedItem);
            const tokenFrom = state.selectedItem;
            const nextTokens = {
                ...state.tokens,
                [state.turn]: replaceAt(state.tokens[state.turn], idx, coord),
            };

            state.tokens = nextTokens;
            state.selectedItem = null;

            if (checkWin(nextTokens[state.turn])) {
                state.lastMove = {
                    side: state.turn,
                    tokenFrom,
                    tokenTo: coord,
                    discFrom: null,
                    discTo: null,
                };
                state.pendingMove = null;
                state.winner = state.turn;
                state.winReason = 'connect';
                state.step = 'game_over';
                state.hideGameOverOverlay = false;
                render();
                return;
            }

            const nextOccupied = new Set([...nextTokens.p1, ...nextTokens.p2]);
            const movableAfter = getMovableDiscs(coords, nextTokens, state.lastPlacedDisc, discSet, nextOccupied);
            if (movableAfter.length === 0) {
                const otherSide = state.turn === 'p1' ? 'p2' : 'p1';
                // Skipped disc step: clear pin so an older disc isn't pinned on the next turn
                state.lastPlacedDisc = null;
                state.lastMove = {
                    side: state.turn,
                    tokenFrom,
                    tokenTo: coord,
                    discFrom: null,
                    discTo: null,
                };
                state.pendingMove = null;
                state.notice = 'No edge discs can move without splitting the board — disc step skipped.';
                advanceToPlayer(otherSide);
                render();
                maybeScheduleAI();
            } else {
                state.pendingMove = { side: state.turn, tokenFrom, tokenTo: coord };
                state.step = 'disc_select';
                render();
            }
            return;
        }

        state.selectedItem = null;
        state.step = 'token_select';
        render();
        return;
    }

    if (state.step === 'disc_select') {
        if (movableDiscSet.has(coord)) {
            state.notice = null;
            state.selectedItem = coord;
            state.step = 'disc_dest';
            render();
        } else if (discSet.has(coord)) {
            const reason = getDiscBlockReason(
                coord,
                coords,
                state.tokens,
                state.lastPlacedDisc,
                discSet,
                occupiedSet
            );
            if (reason) {
                state.notice = reason;
                render();
            }
        }
        return;
    }

    if (state.step === 'disc_dest') {
        if (coord === state.selectedItem) {
            state.selectedItem = null;
            state.step = 'disc_select';
            render();
            return;
        }
        if (movableDiscSet.has(coord)) {
            state.notice = null;
            state.selectedItem = coord;
            render();
            return;
        }
        if (validGhostDiscs.includes(coord)) {
            const discFrom = state.selectedItem;
            const otherSide = state.turn === 'p1' ? 'p2' : 'p1';

            const movedPiece = state.discPieces.find((d) => d.coord === discFrom);
            if (movedPiece) {
                const node = discNodeMap.get(movedPiece.id);
                if (node) els.layerDiscs.appendChild(node.g);
            }

            state.discPieces = relocateDiscPiece(state.discPieces, discFrom, coord);
            state.lastPlacedDisc = coord;
            state.selectedItem = null;
            state.notice = null;
            state.lastMove = {
                side: state.turn,
                tokenFrom: state.pendingMove ? state.pendingMove.tokenFrom : null,
                tokenTo: state.pendingMove ? state.pendingMove.tokenTo : null,
                discFrom,
                discTo: coord,
            };
            state.pendingMove = null;
            advanceToPlayer(otherSide);
            render();
            maybeScheduleAI();
            return;
        }

        state.selectedItem = null;
        state.step = 'disc_select';
        render();
    }
}

function handleBoardBackgroundClick() {
    if (state.step === 'token_dest') {
        state.selectedItem = null;
        state.step = 'token_select';
        render();
    } else if (state.step === 'disc_dest') {
        state.selectedItem = null;
        state.step = 'disc_select';
        render();
    }
}

// --- Rendering ---

function sideName(side) {
    return side === 'p1' ? 'Red' : 'Black';
}

function getStatusMessage() {
    if (state.notice) return state.notice;

    if (state.step === 'game_over') {
        if (state.gameMode === '2p') {
            return state.winReason === 'blockade'
                ? `${sideName(state.winner)} wins — opponent blocked.`
                : `${sideName(state.winner)} connected all 3 tokens!`;
        }
        const humanWon = state.winner === state.humanSide;
        if (state.winReason === 'blockade') {
            return humanWon ? 'You win — AI has no legal moves!' : 'AI wins — your tokens are blocked.';
        }
        return humanWon ? 'You connected all 3 tokens — you win!' : 'AI connected all 3 tokens.';
    }

    if (state.step === 'ai_thinking') return 'AI is planning its move…';
    if (state.step === 'ai_animating') return 'AI is relocating a disc…';

    const colorWord = state.turn === 'p1' ? 'red' : 'black';
    const prefix = state.gameMode === '2p' ? `${sideName(state.turn)}: ` : '';
    if (state.step === 'token_select') return `${prefix}Select a ${colorWord} token to slide.`;
    if (state.step === 'token_dest') return `${prefix}Tap a blue dot to slide.`;
    if (state.step === 'disc_select') return `${prefix}Select a highlighted edge disc.`;
    if (state.step === 'disc_dest') return `${prefix}Place the disc on a dashed hex.`;
    return '';
}

function getBoardFrame() {
    const rect = els.boardSvg.getBoundingClientRect();
    return getVisibleFrame(rect.width, rect.height);
}

// Where the board is framed now, or null to frame it afresh
let camera = null;

function updateCamera() {
    const coords = getDiscCoords();

    // Keep the board clear of the result bar along the bottom
    let coveredHeight = 0;
    if (!els.gameoverPill.classList.contains('is-hidden')) {
        const covered =
            els.boardSvg.getBoundingClientRect().bottom - els.gameoverPill.getBoundingClientRect().top;
        coveredHeight = Math.max(0, clientDeltaToSvg(0, covered).dy);
    }

    // Always leave room for the placement spots, so the view doesn't change during a turn
    const frame = getBoardFrame();
    const spots = getOpenSpots(coords);
    camera ??= computeBoardCamera(coords, spots, frame);
    if (state.step === 'game_over') {
        // Only the board itself has to clear the result bar, and the end is no reason to zoom in
        const next = computeBoardCamera(coords, [], frame, camera, coveredHeight);
        if (next.scale <= camera.scale) camera = next;
    } else {
        camera = computeBoardCamera(coords, spots, frame, camera);
    }

    els.boardCamera.style.transform =
        `scale(${camera.scale.toFixed(4)}) translate(${(-camera.cx).toFixed(2)}px, ${(-camera.cy).toFixed(2)}px)`;
}

function render() {
    const { discSet, occupiedSet, tokenMovesByPiece, validTokenTargets, movableDiscSet, validGhostDiscs } =
        computeDerived();

    // 1. Header & controls
    els.turnPill.textContent = `Turn ${state.turnNumber}`;
    const undoRestoresGame = state.history.length === 0 && Boolean(state.replacedGame);
    els.btnUndo.disabled = state.history.length === 0 && !undoRestoresGame;
    els.btnUndo.title = undoRestoresGame ? 'Bring back the last game (Ctrl+Z)' : 'Undo move (Ctrl+Z)';
    els.btnUndo.setAttribute('aria-label', undoRestoresGame ? 'Bring back the last game' : 'Undo move');
    els.btnRules.setAttribute('aria-expanded', String(state.showRules));

    const isAi = state.gameMode === 'ai';
    els.modeAi.classList.toggle('is-active', isAi);
    els.mode2p.classList.toggle('is-active', !isAi);
    els.aiSideGroup.classList.toggle('is-hidden', !isAi);
    els.aiDiffGroup.classList.toggle('is-hidden', !isAi);
    els.mode2pNote.classList.toggle('is-hidden', isAi);

    els.sideP1.classList.toggle('is-active', state.humanSide === 'p1');
    els.sideP2.classList.toggle('is-active', state.humanSide === 'p2');
    for (const btn of els.diffBtns) {
        btn.classList.toggle('is-active', btn.dataset.diff === state.difficulty);
    }

    // 2. Status bar
    const isDiscPhase = state.step === 'disc_select' || state.step === 'disc_dest';
    const isTokenPhase = state.step === 'token_select' || state.step === 'token_dest';
    els.statusBar.classList.toggle('is-notice', Boolean(state.notice));

    const dotSide = state.step === 'game_over' ? state.winner : state.turn;
    els.statusDot.className = `dot ${dotSide === 'p1' ? 'dot--red' : 'dot--black'}`;

    if (isTokenPhase || isDiscPhase) {
        els.stepBadge.textContent = isDiscPhase ? '2/2' : '1/2';
        els.stepBadge.className = `step-badge ${isDiscPhase ? 'step-badge--disc' : ''}`;
    } else if (state.step === 'game_over') {
        els.stepBadge.textContent = 'End';
        els.stepBadge.className = 'step-badge';
    } else {
        els.stepBadge.textContent = 'AI';
        els.stepBadge.className = 'step-badge';
    }
    els.statusText.textContent = getStatusMessage();
    els.btnShowResult.classList.toggle(
        'is-hidden',
        !(state.step === 'game_over' && state.hideGameOverOverlay)
    );

    // 3. Legend
    els.legendP1.textContent =
        state.gameMode === '2p' ? 'Red (1st)' : state.humanSide === 'p1' ? 'Red (you)' : 'Red (AI)';
    els.legendP2.textContent =
        state.gameMode === '2p' ? 'Black (2nd)' : state.humanSide === 'p2' ? 'Black (you)' : 'Black (AI)';

    // 5. Previous disc origin subtle outline
    els.layerOrigin.replaceChildren();
    if (
        state.lastMove &&
        state.lastMove.discFrom &&
        !discSet.has(state.lastMove.discFrom) &&
        state.step !== 'disc_dest'
    ) {
        const { x, y } = hexStrToPixel(state.lastMove.discFrom);
        const g = svgEl('g', {
            transform: `translate(${x},${y})`,
            class: 'pointer-events-none',
            opacity: '0.3',
        });
        g.appendChild(
            svgEl('polygon', {
                points: INNER_HEX_POINTS,
                fill: 'none',
                stroke: 'var(--origin-stroke)',
                'stroke-width': '1.5',
                'stroke-dasharray': '3 4',
            })
        );
        els.layerOrigin.appendChild(g);
    }

    // 6. Persistent wooden discs (updated in-place for smooth CSS transform glides)
    for (let i = 0; i < state.discPieces.length; i++) {
        const piece = state.discPieces[i];
        const d = piece.coord;
        const { x, y } = hexStrToPixel(d);
        const node = discNodeMap.get(piece.id);
        if (!node) continue;

        const isSelectedDisc =
            state.selectedItem === d && (state.step === 'disc_select' || state.step === 'disc_dest');
        const isMovable = (state.step === 'disc_select' || state.step === 'disc_dest') && movableDiscSet.has(d);
        const isPinned = d === state.lastPlacedDisc;
        const isOccupied = occupiedSet.has(d);
        const isActiveTokenHex =
            (state.step === 'token_select' || state.step === 'token_dest') &&
            state.tokens[state.turn].includes(d) &&
            (tokenMovesByPiece.get(d) || []).length > 0;
        const isTargetHex = state.step === 'token_dest' && validTokenTargets.includes(d);
        const isInteractive = isMovable || isActiveTokenHex || isTargetHex;

        node.g.style.transform = `translate(${x}px, ${y}px)`;
        node.g.dataset.discCoord = d;
        node.g.setAttribute(
            'class',
            `disc-piece svg-interactive${isMovable ? ' is-movable' : ''}${isInteractive ? ' cursor-pointer' : ''}`
        );

        if (isMovable) {
            node.g.setAttribute('tabindex', '0');
            node.g.setAttribute('role', 'button');
            node.g.setAttribute(
                'aria-label',
                isSelectedDisc ? `Selected edge disc at ${d}` : `Movable edge disc at ${d}`
            );
        } else {
            node.g.removeAttribute('tabindex');
            node.g.removeAttribute('role');
            node.g.removeAttribute('aria-label');
        }

        node.base.setAttribute(
            'fill',
            isMovable && !isSelectedDisc ? 'var(--disc-fill-movable)' : 'var(--disc-fill)'
        );
        node.base.setAttribute(
            'stroke',
            isSelectedDisc ? '#2563eb' : isMovable ? 'var(--disc-stroke-movable)' : 'var(--disc-stroke)'
        );
        node.base.setAttribute('stroke-width', isSelectedDisc ? '3.2' : isMovable ? '2.4' : '2');
        node.movableFill.style.display = isMovable && !isSelectedDisc ? '' : 'none';
        node.pinIcon.style.display = isPinned && !isOccupied && !isSelectedDisc ? '' : 'none';
    }

    // 7. Ghost placement hexes (Step 2)
    els.layerGhosts.replaceChildren();
    for (let i = 0; i < validGhostDiscs.length; i++) {
        const d = validGhostDiscs[i];
        const { x, y } = hexStrToPixel(d);
        const g = svgEl('g', {
            transform: `translate(${x},${y})`,
            tabindex: '0',
            role: 'button',
            'aria-label': `Place disc at ${d}`,
            'data-ghost-coord': d,
            class: 'svg-interactive target-hit-group ghost-hit cursor-pointer',
        });
        g.appendChild(
            svgEl('polygon', {
                points: HEX_POINTS,
                fill: 'var(--ghost-fill)',
                'fill-opacity': '0.38',
                stroke: 'var(--ghost-stroke)',
                'stroke-width': '2',
                'stroke-dasharray': '4 4',
                class: 'ghost-poly',
            })
        );
        g.appendChild(
            svgEl('polygon', {
                points: HEX_POINTS,
                fill: 'none',
                stroke: '#2563eb',
                'stroke-width': '3',
                opacity: '0',
                class: 'focus-ring pointer-events-none',
            })
        );
        g.appendChild(
            svgEl('circle', {
                r: '7.5',
                fill: '#2563eb',
                opacity: '0.78',
                class: 'target-dot-visual pointer-events-none',
            })
        );
        els.layerGhosts.appendChild(g);
    }

    // 8. Last token move trail
    els.layerTrails.replaceChildren();
    const trailMove = state.pendingMove || state.lastMove;
    if (trailMove && trailMove.tokenFrom && trailMove.tokenTo && state.step !== 'token_dest') {
        const pFrom = hexStrToPixel(trailMove.tokenFrom);
        const pTo = hexStrToPixel(trailMove.tokenTo);
        const trailColor = trailMove.side === 'p1' ? '#ef4444' : 'var(--trail-black)';
        const g = svgEl('g', { class: 'pointer-events-none', opacity: '0.32' });
        g.appendChild(
            svgEl('line', {
                x1: pFrom.x,
                y1: pFrom.y,
                x2: pTo.x,
                y2: pTo.y,
                stroke: trailColor,
                'stroke-width': '2.5',
                'stroke-dasharray': '4 4',
                'stroke-linecap': 'round',
            })
        );
        g.appendChild(
            svgEl('circle', {
                cx: pFrom.x,
                cy: pFrom.y,
                r: '4.5',
                fill: 'none',
                stroke: trailColor,
                'stroke-width': '2',
            })
        );
        els.layerTrails.appendChild(g);
    }

    // 9. Active token slide guide rays
    els.layerRays.replaceChildren();
    if (state.step === 'token_dest' && state.selectedItem) {
        const pFrom = hexStrToPixel(state.selectedItem);
        for (let i = 0; i < validTokenTargets.length; i++) {
            const pTo = hexStrToPixel(validTokenTargets[i]);
            els.layerRays.appendChild(
                svgEl('line', {
                    x1: pFrom.x,
                    y1: pFrom.y,
                    x2: pTo.x,
                    y2: pTo.y,
                    stroke: '#3b82f6',
                    'stroke-width': '2.2',
                    'stroke-dasharray': '4 4',
                    'stroke-opacity': '0.55',
                    'stroke-linecap': 'round',
                    class: 'pointer-events-none',
                })
            );
        }
    }

    // 10. Winning cluster bridges
    els.layerWin.replaceChildren();
    const winningEdges =
        state.step === 'game_over' && state.winner && state.winReason === 'connect'
            ? getWinningConnection(state.tokens[state.winner])
            : null;
    const winningTokenSet =
        winningEdges && state.winner ? new Set(state.tokens[state.winner]) : new Set();

    if (winningEdges) {
        for (let i = 0; i < winningEdges.length; i++) {
            const [a, b] = winningEdges[i];
            const pa = hexStrToPixel(a);
            const pb = hexStrToPixel(b);
            els.layerWin.appendChild(
                svgEl('line', {
                    x1: pa.x,
                    y1: pa.y,
                    x2: pb.x,
                    y2: pb.y,
                    stroke: '#f59e0b',
                    'stroke-width': '8',
                    'stroke-linecap': 'round',
                    opacity: '0.72',
                    class: 'pointer-events-none win-pulse',
                })
            );
        }
    }

    // 11. Persistent tokens (smooth CSS transform glides)
    for (const side of ['p1', 'p2']) {
        for (let idx = 0; idx < 3; idx++) {
            const coord = state.tokens[side][idx];
            const { x, y } = hexStrToPixel(coord);
            const node = tokenNodeMap.get(`${side}-${idx}`);
            if (!node) continue;

            const isTurnPiece =
                side === state.turn && (state.step === 'token_select' || state.step === 'token_dest');
            const moves = isTurnPiece ? tokenMovesByPiece.get(coord) || [] : [];
            const canSelect = isTurnPiece && moves.length > 0;
            const isBlockedTurnPiece = isTurnPiece && moves.length === 0;
            const isSelected =
                state.selectedItem === coord &&
                (state.step === 'token_select' || state.step === 'token_dest');
            const isWinningPiece = winningTokenSet.has(coord);

            node.g.style.transform = `translate(${x}px, ${y}px)`;
            node.g.style.opacity = isBlockedTurnPiece ? '0.55' : '1';
            node.g.dataset.tokenCoord = coord;

            const pointerClass = canSelect
                ? 'is-selectable cursor-pointer'
                : isBlockedTurnPiece
                ? 'cursor-not-allowed'
                : 'pointer-events-none';
            node.g.setAttribute('class', `token-piece svg-interactive ${pointerClass}`);

            if (canSelect) {
                node.g.setAttribute('tabindex', '0');
                node.g.setAttribute('role', 'button');
                node.g.setAttribute(
                    'aria-label',
                    `${sideName(side)} token at ${coord}, ${moves.length} legal moves`
                );
            } else {
                node.g.removeAttribute('tabindex');
                node.g.removeAttribute('role');
                node.g.removeAttribute('aria-label');
            }

            node.winRing.style.display = isWinningPiece ? '' : 'none';
            node.selectRing.style.display = isSelected ? '' : 'none';
            node.hoverRing.style.display = canSelect && !isSelected ? '' : 'none';
        }
    }

    // 12. Step 1 target dots
    els.layerTargets.replaceChildren();
    for (let i = 0; i < validTokenTargets.length; i++) {
        const d = validTokenTargets[i];
        const { x, y } = hexStrToPixel(d);
        const g = svgEl('g', {
            transform: `translate(${x},${y})`,
            tabindex: '0',
            role: 'button',
            'aria-label': `Slide token to ${d}`,
            'data-target-coord': d,
            class: 'svg-interactive target-hit-group cursor-pointer',
        });
        g.appendChild(svgEl('circle', { r: '20', fill: 'transparent' }));
        g.appendChild(
            svgEl('circle', {
                r: '14',
                fill: 'none',
                stroke: '#2563eb',
                'stroke-width': '2.5',
                opacity: '0',
                class: 'focus-ring pointer-events-none',
            })
        );
        const dotGroup = svgEl('g', { class: 'target-dot-visual pointer-events-none' });
        dotGroup.appendChild(svgEl('circle', { r: '11', fill: 'rgba(59, 130, 246, 0.22)' }));
        dotGroup.appendChild(
            svgEl('circle', { r: '6.5', fill: '#2563eb', stroke: '#ffffff', 'stroke-width': '1.8' })
        );
        g.appendChild(dotGroup);
        els.layerTargets.appendChild(g);
    }

    // 13. Game over overlay pill
    const showOverlay = state.step === 'game_over' && !state.hideGameOverOverlay;
    els.gameoverPill.classList.toggle('is-hidden', !showOverlay);
    if (state.step === 'game_over' && state.winner) {
        els.gameoverDot.className = `dot ${state.winner === 'p1' ? 'dot--red' : 'dot--black'}`;
        els.gameoverTitle.textContent =
            state.gameMode === '2p'
                ? `${sideName(state.winner)} wins!`
                : state.winner === state.humanSide
                ? 'Victory!'
                : 'AI wins';
        els.btnGameoverUndo.classList.toggle('is-hidden', state.history.length === 0);
    }

    // 14. Camera framing (after the overlay, which takes space from the board)
    updateCamera();

    // 15. Rules & settings modals
    els.rulesModal.classList.toggle('is-hidden', !state.showRules);
    els.btnRules.setAttribute('aria-expanded', String(state.showRules));
    els.settingsModal.classList.toggle('is-hidden', !showSettings);
    els.btnSettings.setAttribute('aria-expanded', String(showSettings));
    for (const btn of els.themeBtns) {
        const active = btn.dataset.themeOpt === currentTheme;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
    }

    persistState(state);
}

// --- Event Wiring ---

function bindEvents() {
    els.btnUndo.addEventListener('click', handleUndo);
    els.btnGameoverUndo.addEventListener('click', handleUndo);
    els.btnRestart.addEventListener('click', () => startNewGame());
    els.btnPlayAgain.addEventListener('click', () => startNewGame());

    els.btnViewBoard.addEventListener('click', () => {
        state.hideGameOverOverlay = true;
        render();
    });
    els.btnShowResult.addEventListener('click', () => {
        state.hideGameOverOverlay = false;
        render();
    });

    els.btnRules.addEventListener('click', () => {
        state.showRules = !state.showRules;
        if (state.showRules) showSettings = false;
        render();
    });
    els.btnRulesDone.addEventListener('click', () => {
        state.showRules = false;
        render();
    });
    els.rulesModal.addEventListener('click', (e) => {
        if (e.target === els.rulesModal) {
            state.showRules = false;
            render();
        }
    });

    els.btnSettings.addEventListener('click', () => {
        showSettings = !showSettings;
        if (showSettings) state.showRules = false;
        render();
    });
    els.btnSettingsDone.addEventListener('click', () => {
        showSettings = false;
        render();
    });
    els.settingsModal.addEventListener('click', (e) => {
        if (e.target === els.settingsModal) {
            showSettings = false;
            render();
        }
    });

    for (const btn of els.themeBtns) {
        btn.addEventListener('click', () => {
            const nextTheme = btn.dataset.themeOpt;
            if (VALID_THEMES.has(nextTheme) && currentTheme !== nextTheme) {
                currentTheme = nextTheme;
                applyTheme(currentTheme);
                saveTheme(currentTheme);
                render();
            }
        });
    }

    els.modeAi.addEventListener('click', () => {
        if (state.gameMode !== 'ai') startNewGame('ai', state.humanSide);
    });
    els.mode2p.addEventListener('click', () => {
        if (state.gameMode !== '2p') startNewGame('2p', state.humanSide);
    });

    els.sideP1.addEventListener('click', () => {
        if (state.humanSide !== 'p1') startNewGame('ai', 'p1');
    });
    els.sideP2.addEventListener('click', () => {
        if (state.humanSide !== 'p2') startNewGame('ai', 'p2');
    });

    // Changing difficulty updates state cleanly without double-scheduling any in-flight AI timer
    for (const btn of els.diffBtns) {
        btn.addEventListener('click', () => {
            const nextDiff = btn.dataset.diff;
            if (nextDiff && state.difficulty !== nextDiff) {
                state.difficulty = nextDiff;
                render();
            }
        });
    }

    // Reset board zoom button
    els.btnResetView.addEventListener('click', (e) => {
        e.stopPropagation();
        resetViewport();
    });

    // Board-only pinch-to-zoom & pan (keeps page chrome locked)
    els.boardStage.addEventListener('pointerdown', handleBoardPointerDown);
    window.addEventListener('pointermove', handleBoardPointerMove);
    window.addEventListener('pointerup', handleBoardPointerUp);
    window.addEventListener('pointercancel', handleBoardPointerUp);
    els.boardStage.addEventListener('wheel', handleBoardWheel, { passive: false });

    // Prevent iOS Safari page-level pinch-zoom (WebKit ignores CSS touch-action for multi-touch pinch)
    document.addEventListener(
        'touchmove',
        (e) => {
            if (e.touches.length > 1) {
                e.preventDefault();
            }
        },
        { passive: false }
    );
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('gesturechange', (e) => e.preventDefault());

    // Delegated SVG click handling
    els.boardStage.addEventListener('click', (e) => {
        if (e.target.closest('#gameover-pill, #btn-reset-view')) return;
        if (performance.now() < suppressClickUntil) {
            suppressClickUntil = 0;
            return;
        }

        const targetEl = e.target.closest('[data-target-coord]');
        if (targetEl) {
            handleHexClick(targetEl.dataset.targetCoord);
            return;
        }
        const ghostEl = e.target.closest('[data-ghost-coord]');
        if (ghostEl) {
            handleHexClick(ghostEl.dataset.ghostCoord);
            return;
        }
        const tokenEl = e.target.closest('[data-token-coord]');
        if (tokenEl) {
            handleHexClick(tokenEl.dataset.tokenCoord);
            return;
        }
        const discEl = e.target.closest('[data-disc-coord]');
        if (discEl) {
            handleHexClick(discEl.dataset.discCoord);
            return;
        }
        handleBoardBackgroundClick();
    });

    // Keyboard activation for focused SVG elements
    els.boardSvg.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const active = e.target.closest('[role="button"]');
        if (!active) return;
        e.preventDefault();
        const coord =
            active.dataset.targetCoord ||
            active.dataset.ghostCoord ||
            active.dataset.tokenCoord ||
            active.dataset.discCoord;
        if (coord) handleHexClick(coord);
    });

    // Global shortcuts: Escape & Ctrl/Cmd+Z
    window.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
            if (!els.btnUndo.disabled) {
                e.preventDefault();
                handleUndo();
            }
            return;
        }
        if (e.key === 'Escape') {
            if (showSettings) {
                showSettings = false;
                render();
            } else if (state.showRules) {
                state.showRules = false;
                render();
            } else if (state.step === 'token_dest') {
                state.selectedItem = null;
                state.step = 'token_select';
                render();
            } else if (state.step === 'disc_dest') {
                state.selectedItem = null;
                state.step = 'disc_select';
                render();
            } else if (viewport.zoom > MIN_VIEWPORT_ZOOM + 0.02) {
                resetViewport();
            }
        }
    });
}

// --- Board Viewport (Pinch-to-Zoom & Pan) ---

const PAN_DRAG_THRESHOLD_PX = 8;
let viewport = { zoom: MIN_VIEWPORT_ZOOM, panX: 0, panY: 0 };
const activePointers = new Map();
let gestureMode = 'idle';
let panStart = null;
let pinchPrev = null;
let suppressClickUntil = 0;
let wheelSettleTimer = null;

function clientToSvg(clientX, clientY) {
    const rect = els.boardSvg.getBoundingClientRect();
    const minDim = Math.min(rect.width, rect.height);
    if (!minDim) return { x: 0, y: 0 };
    const scale = VIEWBOX_SIZE / minDim;
    return {
        x: (clientX - (rect.left + rect.width / 2)) * scale,
        y: (clientY - (rect.top + rect.height / 2)) * scale,
    };
}

function clientDeltaToSvg(dx, dy) {
    const rect = els.boardSvg.getBoundingClientRect();
    const minDim = Math.min(rect.width, rect.height);
    if (!minDim) return { dx: 0, dy: 0 };
    const scale = VIEWBOX_SIZE / minDim;
    return { dx: dx * scale, dy: dy * scale };
}

function applyViewport(isDragging = false) {
    els.boardViewport.classList.toggle('is-dragging', isDragging);
    els.boardViewport.style.transform =
        `translate(${viewport.panX.toFixed(2)}px, ${viewport.panY.toFixed(2)}px) scale(${viewport.zoom.toFixed(4)})`;
    const isZoomed = viewport.zoom > MIN_VIEWPORT_ZOOM + 0.02;
    els.boardStage.classList.toggle('is-zoomed', isZoomed);
    els.boardStage.classList.toggle('is-panning', isDragging && gestureMode === 'pan');
    els.btnResetView.classList.toggle('is-hidden', !isZoomed);
}

function resetViewport() {
    viewport = { zoom: MIN_VIEWPORT_ZOOM, panX: 0, panY: 0 };
    applyViewport(false);
}

function handleBoardPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('#gameover-pill, #btn-reset-view')) return;

    if (activePointers.size === 0) {
        suppressClickUntil = 0;
    }

    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
        gestureMode = 'idle';
        panStart = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            lastX: e.clientX,
            lastY: e.clientY,
        };
        pinchPrev = null;
    } else if (activePointers.size === 2) {
        gestureMode = 'pinch';
        panStart = null;
        const pts = Array.from(activePointers.values());
        pinchPrev = {
            dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
            midX: (pts[0].x + pts[1].x) / 2,
            midY: (pts[0].y + pts[1].y) / 2,
        };
        suppressClickUntil = performance.now() + 400;
        applyViewport(true);
    }
}

function handleBoardPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size >= 2) {
        const pts = Array.from(activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;

        if (pinchPrev && pinchPrev.dist > 8 && dist > 8) {
            const prevFocal = clientToSvg(pinchPrev.midX, pinchPrev.midY);
            const nextFocal = clientToSvg(midX, midY);
            const nextZoom = viewport.zoom * (dist / pinchPrev.dist);
            viewport = zoomViewportAt(
                viewport,
                nextZoom,
                prevFocal.x,
                prevFocal.y,
                nextFocal.x - prevFocal.x,
                nextFocal.y - prevFocal.y,
                getBoardFrame()
            );
            applyViewport(true);
        }

        pinchPrev = { dist, midX, midY };
        suppressClickUntil = performance.now() + 400;
        return;
    }

    if (activePointers.size === 1 && panStart && panStart.pointerId === e.pointerId) {
        if (viewport.zoom <= MIN_VIEWPORT_ZOOM + 0.01) return;

        if (gestureMode !== 'pan') {
            if (Math.hypot(e.clientX - panStart.startX, e.clientY - panStart.startY) < PAN_DRAG_THRESHOLD_PX) {
                return;
            }
            gestureMode = 'pan';
            panStart.lastX = e.clientX;
            panStart.lastY = e.clientY;
        }

        const { dx, dy } = clientDeltaToSvg(e.clientX - panStart.lastX, e.clientY - panStart.lastY);
        panStart.lastX = e.clientX;
        panStart.lastY = e.clientY;
        viewport = panViewport(viewport, dx, dy, getBoardFrame());
        applyViewport(true);
        suppressClickUntil = performance.now() + 400;
    }
}

function handleBoardPointerUp(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.delete(e.pointerId);

    if (activePointers.size === 1) {
        const [[remId, remPos]] = activePointers.entries();
        gestureMode = viewport.zoom > MIN_VIEWPORT_ZOOM + 0.01 ? 'pan' : 'idle';
        panStart = {
            pointerId: remId,
            startX: remPos.x,
            startY: remPos.y,
            lastX: remPos.x,
            lastY: remPos.y,
        };
        pinchPrev = null;
        suppressClickUntil = performance.now() + 400;
        return;
    }

    if (activePointers.size === 0) {
        if (gestureMode === 'pinch' || gestureMode === 'pan') {
            suppressClickUntil = performance.now() + 400;
        }
        gestureMode = 'idle';
        panStart = null;
        pinchPrev = null;

        if (viewport.zoom < MIN_VIEWPORT_ZOOM + 0.04) {
            resetViewport();
        } else {
            applyViewport(false);
        }
    }
}

function handleBoardWheel(e) {
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025));
    const focal = clientToSvg(e.clientX, e.clientY);
    viewport = zoomViewportAt(viewport, viewport.zoom * factor, focal.x, focal.y, 0, 0, getBoardFrame());
    applyViewport(true);

    if (wheelSettleTimer !== null) {
        clearTimeout(wheelSettleTimer);
    }
    wheelSettleTimer = setTimeout(() => {
        wheelSettleTimer = null;
        if (viewport.zoom < MIN_VIEWPORT_ZOOM + 0.04) {
            resetViewport();
        } else {
            applyViewport(false);
        }
    }, 140);
}

// --- Boot ---

buildPersistentSvgNodes();
bindEvents();
applyViewport(false);
render();
maybeScheduleAI();

// Refit the board when the panel changes size, such as when the phone rotates
let framedSize = null;
new ResizeObserver(([{ contentRect }]) => {
    viewport = clampViewport(viewport.zoom, viewport.panX, viewport.panY, getBoardFrame());
    applyViewport(false);
    const { width, height } = contentRect;
    // Small changes, such as the status bar growing by a few pixels, keep the current framing
    if (!framedSize || Math.hypot(width - framedSize.width, height - framedSize.height) > 40) {
        framedSize = { width, height };
        camera = null;
    }
    updateCamera();
}).observe(els.boardStage);

if ('serviceWorker' in navigator) {
    // Don't wait for the load event: a stalled analytics script would delay it, and offline support with it.
    navigator.serviceWorker
        .register('./nonaga-sw.js', { scope: './nonaga', updateViaCache: 'none' })
        .then((reg) => {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    reg.update().catch(() => {});
                }
            });
        })
        .catch(() => {
            /* ignore SW registration errors */
        });
}
