// Pure Nonaga rules engine, hex geometry, camera framing, and AI.
// Zero DOM/framework dependencies so it runs natively in both browsers and Node tests.

export const HEX_SIZE = 28;
export const DIRS = [
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, 0],
    [-1, 1],
    [0, 1],
];

const SQRT3 = Math.sqrt(3);
const COORD_CACHE = new Map();
const NEIGHBOR_CACHE = new Map();
const PIXEL_CACHE = new Map();

export const parseHex = (str) => {
    let parsed = COORD_CACHE.get(str);
    if (!parsed) {
        const comma = str.indexOf(',');
        parsed = [Number(str.slice(0, comma)), Number(str.slice(comma + 1))];
        COORD_CACHE.set(str, parsed);
    }
    return parsed;
};

export const getNeighbors = (str) => {
    let nbrs = NEIGHBOR_CACHE.get(str);
    if (!nbrs) {
        const [q, r] = parseHex(str);
        nbrs = DIRS.map(([dq, dr]) => `${q + dq},${r + dr}`);
        NEIGHBOR_CACHE.set(str, nbrs);
    }
    return nbrs;
};

export const hexDistStr = (a, b) => {
    if (a === b) return 0;
    const [q1, r1] = parseHex(a);
    const [q2, r2] = parseHex(b);
    const dq = q1 - q2;
    const dr = r1 - r2;
    return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
};

export const hexToPixel = (q, r) => {
    const key = `${q},${r}`;
    let pt = PIXEL_CACHE.get(key);
    if (!pt) {
        pt = {
            x: HEX_SIZE * SQRT3 * (q + r / 2),
            y: HEX_SIZE * 1.5 * r,
        };
        PIXEL_CACHE.set(key, pt);
    }
    return pt;
};

export const hexStrToPixel = (str) => {
    const [q, r] = parseHex(str);
    return hexToPixel(q, r);
};

export const getHexPoints = (radius = HEX_SIZE) => {
    const points = [];
    for (let i = 0; i < 6; i++) {
        const angleRad = (Math.PI / 180) * (60 * i - 30); // Pointy-topped hex
        points.push(`${(radius * Math.cos(angleRad)).toFixed(2)},${(radius * Math.sin(angleRad)).toFixed(2)}`);
    }
    return points.join(' ');
};

export const initBoard = () => {
    const discs = [];
    for (let r = -2; r <= 2; r++) {
        const q1 = Math.max(-2, -r - 2);
        const q2 = Math.min(2, -r + 2);
        for (let q = q1; q <= q2; q++) {
            discs.push(`${q},${r}`);
        }
    }
    return discs;
};

export const initDiscPieces = () => initBoard().map((coord, id) => ({ id, coord }));

export const initTokens = () => ({
    p1: ['0,-2', '2,0', '-2,2'], // Red
    p2: ['2,-2', '0,2', '-2,0'], // Black
});

export const replaceAt = (arr, idx, value) => {
    const next = arr.slice();
    next[idx] = value;
    return next;
};

// --- Core Rules Engine ---

export const isConnectedAfterRemoval = (discsArray, removeStr, discSetOpt = null) => {
    const discSet = discSetOpt || new Set(discsArray);
    const totalRemaining = discSet.has(removeStr) ? discSet.size - 1 : discSet.size;
    if (totalRemaining <= 1) return true;

    let start = null;
    for (let i = 0; i < discsArray.length; i++) {
        if (discsArray[i] !== removeStr) {
            start = discsArray[i];
            break;
        }
    }
    if (!start) return true;

    const visited = new Set([start]);
    const queue = [start];
    let head = 0;

    while (head < queue.length) {
        const curr = queue[head++];
        const nbrs = getNeighbors(curr);
        for (let i = 0; i < 6; i++) {
            const nStr = nbrs[i];
            if (nStr !== removeStr && discSet.has(nStr) && !visited.has(nStr)) {
                visited.add(nStr);
                queue.push(nStr);
            }
        }
    }

    return visited.size === totalRemaining;
};

export const getValidDiscPlacements = (discsArray, removedStr, discSetOpt = null) => {
    const discSet = discSetOpt || new Set(discsArray);
    const placements = new Set();

    for (let i = 0; i < discsArray.length; i++) {
        const d = discsArray[i];
        if (d === removedStr) continue;

        const nbrs = getNeighbors(d);
        for (let dir = 0; dir < 6; dir++) {
            const candidate = nbrs[dir];
            // Must relocate to a different empty space touching at least 2 remaining discs
            if (candidate === removedStr || discSet.has(candidate)) continue;
            if (placements.has(candidate)) continue;

            const candNbrs = getNeighbors(candidate);
            let touches = 0;
            for (let k = 0; k < 6; k++) {
                const cn = candNbrs[k];
                if (cn !== removedStr && discSet.has(cn)) {
                    touches++;
                    if (touches >= 2) {
                        placements.add(candidate);
                        break;
                    }
                }
            }
        }
    }

    return Array.from(placements);
};

export const canDiscSlideOut = (dStr, discSet) => {
    const nbrs = getNeighbors(dStr);
    for (let i = 0; i < 6; i++) {
        if (!discSet.has(nbrs[i]) && !discSet.has(nbrs[(i + 1) % 6])) {
            return true;
        }
    }
    return false;
};

/**
 * Returns null if the disc can legally move, or a concise human-readable reason why it cannot.
 */
export const getDiscBlockReason = (
    dStr,
    discsArray,
    tokens,
    lastPlacedStr,
    discSetOpt = null,
    occupiedSetOpt = null
) => {
    const discSet = discSetOpt || new Set(discsArray);
    if (!discSet.has(dStr)) return 'Not a board disc.';

    const occupied = occupiedSetOpt || new Set([...tokens.p1, ...tokens.p2]);
    if (occupied.has(dStr)) return 'Cannot move a disc with a token on it.';
    if (dStr === lastPlacedStr) return 'Pinned — moved on the previous turn.';
    if (!canDiscSlideOut(dStr, discSet)) return 'Surrounded — needs two adjacent open edges to slide out.';
    if (!isConnectedAfterRemoval(discsArray, dStr, discSet)) {
        return 'Locked — removing this disc would split the board.';
    }
    if (getValidDiscPlacements(discsArray, dStr, discSet).length === 0) {
        return 'No open spot touching two other discs.';
    }
    return null;
};

export const isDiscMovable = (
    dStr,
    discsArray,
    tokens,
    lastPlacedStr,
    discSetOpt = null,
    occupiedSetOpt = null
) => {
    const discSet = discSetOpt || new Set(discsArray);
    if (!discSet.has(dStr)) return false;
    if (dStr === lastPlacedStr) return false;

    const occupied = occupiedSetOpt || new Set([...tokens.p1, ...tokens.p2]);
    if (occupied.has(dStr)) return false;

    if (!canDiscSlideOut(dStr, discSet)) return false;
    if (!isConnectedAfterRemoval(discsArray, dStr, discSet)) return false;

    return getValidDiscPlacements(discsArray, dStr, discSet).length > 0;
};

export const getMovableDiscs = (discsArray, tokens, lastPlacedStr, discSetOpt = null, occupiedSetOpt = null) => {
    const discSet = discSetOpt || new Set(discsArray);
    const occupied = occupiedSetOpt || new Set([...tokens.p1, ...tokens.p2]);
    const result = [];
    for (let i = 0; i < discsArray.length; i++) {
        const d = discsArray[i];
        if (isDiscMovable(d, discsArray, tokens, lastPlacedStr, discSet, occupied)) {
            result.push(d);
        }
    }
    return result;
};

export const getValidTokenMoves = (startStr, discsArray, tokens, discSetOpt = null, occupiedSetOpt = null) => {
    const discSet = discSetOpt || new Set(discsArray);
    const occupied = occupiedSetOpt || new Set([...tokens.p1, ...tokens.p2]);
    const [q, r] = parseHex(startStr);
    const moves = [];

    for (let i = 0; i < 6; i++) {
        const [dq, dr] = DIRS[i];
        let currQ = q + dq;
        let currR = r + dr;
        let lastValid = null;

        while (true) {
            const str = `${currQ},${currR}`;
            if (!discSet.has(str) || occupied.has(str)) break;
            lastValid = str;
            currQ += dq;
            currR += dr;
        }
        if (lastValid !== null) {
            moves.push(lastValid);
        }
    }

    return moves;
};

export const hasAnyTokenMove = (side, discsArray, tokens) => {
    const discSet = new Set(discsArray);
    const occupied = new Set([...tokens.p1, ...tokens.p2]);
    const playerTokens = tokens[side];
    for (let i = 0; i < playerTokens.length; i++) {
        if (getValidTokenMoves(playerTokens[i], discsArray, tokens, discSet, occupied).length > 0) {
            return true;
        }
    }
    return false;
};

export const getWinningConnection = (playerTokens) => {
    if (!playerTokens || playerTokens.length < 3) return null;
    const [t0, t1, t2] = playerTokens;
    const d01 = hexDistStr(t0, t1) === 1;
    const d12 = hexDistStr(t1, t2) === 1;
    const d02 = hexDistStr(t0, t2) === 1;

    if (!((d01 && d12) || (d01 && d02) || (d12 && d02))) {
        return null;
    }

    const edges = [];
    if (d01) edges.push([t0, t1]);
    if (d12) edges.push([t1, t2]);
    if (d02) edges.push([t0, t2]);
    return edges;
};

export const checkWin = (playerTokens) => Boolean(getWinningConnection(playerTokens));

// --- Board Camera Framing ---

export const VIEWBOX_HALF = 185;
export const VIEWBOX_SIZE = VIEWBOX_HALF * 2;
const FULL_FRAME = { halfW: VIEWBOX_HALF, halfH: VIEWBOX_HALF };
const FRAME_PAD_X = 28; // Hex half-width (24.2) plus room for outlines and focus rings
const FRAME_PAD_Y = 32; // Hex half-height (28) plus the same room
const MAX_CAMERA_SCALE = 1.45; // Keeps a compact board from ballooning on large screens
const ZOOM_IN_THRESHOLD = 1.25; // How much larger the board must be able to get before zooming in

/**
 * Visible area in SVG units. The square viewBox is fitted to the panel's shorter side,
 * so the longer side shows extra space that the board can use.
 */
export const getVisibleFrame = (width, height) => {
    const minDim = Math.min(width, height);
    if (!(minDim > 0)) return FULL_FRAME;
    return { halfW: (VIEWBOX_HALF * width) / minDim, halfH: (VIEWBOX_HALF * height) / minDim };
};

// Every empty spot touching at least 2 discs, which covers anywhere a disc could be placed this turn
export const getOpenSpots = (discsArray) => getValidDiscPlacements(discsArray, null);

/**
 * Frames the given hexes. With a previous camera, it moves as little as possible: the view holds
 * still while everything fits, and zooms in only when that makes the board much larger.
 * `coveredHeight` is the part of the frame hidden along the bottom edge.
 */
export const computeBoardCamera = (
    discsArray,
    extraCoords = [],
    frame = FULL_FRAME,
    prev = null,
    coveredHeight = 0
) => {
    if (!discsArray || discsArray.length === 0) {
        return { cx: 0, cy: 0, scale: 1 };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const coord of [...discsArray, ...extraCoords]) {
        const { x, y } = hexStrToPixel(coord);
        minX = Math.min(minX, x - FRAME_PAD_X);
        maxX = Math.max(maxX, x + FRAME_PAD_X);
        minY = Math.min(minY, y - FRAME_PAD_Y);
        maxY = Math.max(maxY, y + FRAME_PAD_Y);
    }

    const fitScale = Math.min(
        MAX_CAMERA_SCALE,
        (frame.halfW * 2) / (maxX - minX),
        (frame.halfH * 2 - coveredHeight) / (maxY - minY)
    );
    if (!prev || fitScale > prev.scale * ZOOM_IN_THRESHOLD) {
        return {
            cx: (minX + maxX) / 2,
            cy: (minY + maxY) / 2 + coveredHeight / 2 / fitScale,
            scale: fitScale,
        };
    }

    const scale = Math.min(prev.scale, fitScale);
    const halfW = frame.halfW / scale;
    const top = frame.halfH / scale;
    const bottom = (frame.halfH - coveredHeight) / scale;
    return {
        cx: Math.min(minX + halfW, Math.max(maxX - halfW, prev.cx)),
        cy: Math.min(minY + top, Math.max(maxY - bottom, prev.cy)),
        scale,
    };
};

export const MIN_VIEWPORT_ZOOM = 1;
export const MAX_VIEWPORT_ZOOM = 2.8;
const VIEWPORT_PAN_MARGIN = 45;

export const clampViewport = (zoom, panX, panY, frame = FULL_FRAME) => {
    const z = Math.min(MAX_VIEWPORT_ZOOM, Math.max(MIN_VIEWPORT_ZOOM, zoom));
    if (z <= MIN_VIEWPORT_ZOOM + 0.001) {
        return { zoom: MIN_VIEWPORT_ZOOM, panX: 0, panY: 0 };
    }
    const maxPanX = frame.halfW * (z - 1) + VIEWPORT_PAN_MARGIN;
    const maxPanY = frame.halfH * (z - 1) + VIEWPORT_PAN_MARGIN;
    return {
        zoom: z,
        panX: Math.min(maxPanX, Math.max(-maxPanX, panX)),
        panY: Math.min(maxPanY, Math.max(-maxPanY, panY)),
    };
};

export const zoomViewportAt = (vp, nextZoom, focalX, focalY, panDeltaX = 0, panDeltaY = 0, frame = FULL_FRAME) => {
    const z = Math.min(MAX_VIEWPORT_ZOOM, Math.max(MIN_VIEWPORT_ZOOM, nextZoom));
    const boardX = (focalX - vp.panX) / vp.zoom;
    const boardY = (focalY - vp.panY) / vp.zoom;
    const nextPanX = focalX + panDeltaX - z * boardX;
    const nextPanY = focalY + panDeltaY - z * boardY;
    return clampViewport(z, nextPanX, nextPanY, frame);
};

export const panViewport = (vp, deltaX, deltaY, frame = FULL_FRAME) =>
    clampViewport(vp.zoom, vp.panX + deltaX, vp.panY + deltaY, frame);

// --- AI Evaluation & Search ---

const analyzeOneSlide = (sideTokens, discSet, occupiedSet) => {
    const [t0, t1, t2] = sideTokens;
    const d01 = hexDistStr(t0, t1);
    const d12 = hexDistStr(t1, t2);
    const d02 = hexDistStr(t0, t2);
    const distSum = d01 + d12 + d02;
    const hasPair = d01 === 1 || d12 === 1 || d02 === 1;

    const others = [
        [t1, t2, d12],
        [t0, t2, d02],
        [t0, t1, d01],
    ];

    let immediateWins = 0;
    let mobility = 0;
    let bestNextDist = distSum;

    for (let i = 0; i < 3; i++) {
        const [oa, ob, dab] = others[i];
        const [q, r] = parseHex(sideTokens[i]);

        for (let dir = 0; dir < 6; dir++) {
            const [dq, dr] = DIRS[dir];
            let currQ = q + dq;
            let currR = r + dr;
            let dest = null;

            while (true) {
                const str = `${currQ},${currR}`;
                if (!discSet.has(str) || occupiedSet.has(str)) break;
                dest = str;
                currQ += dq;
                currR += dr;
            }

            if (dest !== null) {
                mobility++;
                const da = hexDistStr(dest, oa);
                const db = hexDistStr(dest, ob);
                if ((da === 1 && db === 1) || (da === 1 && dab === 1) || (db === 1 && dab === 1)) {
                    immediateWins++;
                }
                const nextDist = da + db + dab;
                if (nextDist < bestNextDist) {
                    bestNextDist = nextDist;
                }
            }
        }
    }

    return { distSum, hasPair, immediateWins, mobility, bestNextDist };
};

export const evaluateState = (tokens, discSet, occupiedSet, aiSide, difficulty) => {
    const oppSide = aiSide === 'p1' ? 'p2' : 'p1';

    if (difficulty === 'casual') {
        const [m0, m1, m2] = tokens[aiSide];
        const [o0, o1, o2] = tokens[oppSide];
        const myDist = hexDistStr(m0, m1) + hexDistStr(m1, m2) + hexDistStr(m0, m2);
        const oppDist = hexDistStr(o0, o1) + hexDistStr(o1, o2) + hexDistStr(o0, o2);
        return (oppDist - myDist * 1.15) * 1.8;
    }

    const myStats = analyzeOneSlide(tokens[aiSide], discSet, occupiedSet);
    const oppStats = analyzeOneSlide(tokens[oppSide], discSet, occupiedSet);

    let score = 0;
    if (oppStats.immediateWins > 0) {
        score -= 10000 + oppStats.immediateWins * 600;
    }
    if (oppStats.mobility === 0) {
        return 8500;
    }

    score += myStats.immediateWins * 34;
    if (myStats.immediateWins >= 2) {
        score += 80;
    }

    score += (oppStats.distSum - myStats.distSum * 1.18) * 3.0;
    score += (oppStats.bestNextDist - myStats.bestNextDist * 1.25) * 4.6;
    score += (myStats.hasPair ? 4.0 : 0) - (oppStats.hasPair ? 4.4 : 0);
    score += (myStats.mobility - oppStats.mobility) * 0.65;

    return score;
};

// Verify opponent replies for Tactical / Master difficulty:
// Prioritizes both compact offensive replies and defensive moves that block AI winning threats.
const evaluateOpponentBestReply = (
    discsArray,
    discSet,
    tokens,
    lastPlacedByAI,
    aiSide,
    maxOppBranches = 8
) => {
    const oppSide = aiSide === 'p1' ? 'p2' : 'p1';
    const occupied = new Set([...tokens.p1, ...tokens.p2]);
    const aiPreThreats = analyzeOneSlide(tokens[aiSide], discSet, occupied).immediateWins;

    const oppTokenMoves = [];
    for (let j = 0; j < 3; j++) {
        const moves = getValidTokenMoves(tokens[oppSide][j], discsArray, tokens, discSet, occupied);
        for (let m = 0; m < moves.length; m++) {
            const nextOppTokens = replaceAt(tokens[oppSide], j, moves[m]);
            if (checkWin(nextOppTokens)) {
                return -12000; // Opponent wins immediately
            }
            const d01 = hexDistStr(nextOppTokens[0], nextOppTokens[1]);
            const d12 = hexDistStr(nextOppTokens[1], nextOppTokens[2]);
            const d02 = hexDistStr(nextOppTokens[0], nextOppTokens[2]);
            const afterTokens = { ...tokens, [oppSide]: nextOppTokens };
            const afterOcc = new Set([...afterTokens.p1, ...afterTokens.p2]);
            const aiPostThreats =
                aiPreThreats > 0 ? analyzeOneSlide(afterTokens[aiSide], discSet, afterOcc).immediateWins : 0;

            oppTokenMoves.push({
                nextOppTokens,
                afterTokens,
                afterOcc,
                // Sort defensive threat-blockers first, then compact offensive replies
                priority: aiPostThreats * 100 + (d01 + d12 + d02),
            });
        }
    }

    if (oppTokenMoves.length === 0) {
        return 9000; // Opponent has no legal token moves
    }

    oppTokenMoves.sort((a, b) => a.priority - b.priority);
    const maxBranches = Math.min(oppTokenMoves.length, maxOppBranches);

    let worstForAI = Infinity;
    let oppCanStopAIWin = false;

    for (let b = 0; b < maxBranches; b++) {
        const { afterTokens: afterOppToken, afterOcc: nextOccupied } = oppTokenMoves[b];
        const movable = getMovableDiscs(discsArray, afterOppToken, lastPlacedByAI, discSet, nextOccupied);

        if (movable.length === 0) {
            const aiAfter = analyzeOneSlide(afterOppToken[aiSide], discSet, nextOccupied);
            if (aiAfter.immediateWins === 0) oppCanStopAIWin = true;
            const replyScore =
                aiAfter.immediateWins > 0
                    ? 4500
                    : evaluateState(afterOppToken, discSet, nextOccupied, aiSide, 'tactical');
            if (replyScore < worstForAI) worstForAI = replyScore;
            continue;
        }

        for (let s = 0; s < movable.length; s++) {
            const dSrc = movable[s];
            const placements = getValidDiscPlacements(discsArray, dSrc, discSet);
            for (let p = 0; p < placements.length; p++) {
                const dDest = placements[p];
                const replyDiscSet = new Set(discSet);
                replyDiscSet.delete(dSrc);
                replyDiscSet.add(dDest);

                const aiAfter = analyzeOneSlide(afterOppToken[aiSide], replyDiscSet, nextOccupied);
                if (aiAfter.immediateWins === 0) {
                    oppCanStopAIWin = true;
                }

                let replyScore;
                if (aiAfter.immediateWins > 0) {
                    replyScore = 4500 + aiAfter.immediateWins * 100;
                } else {
                    replyScore = evaluateState(afterOppToken, replyDiscSet, nextOccupied, aiSide, 'tactical');
                }

                if (replyScore < worstForAI) {
                    worstForAI = replyScore;
                }
            }
        }
    }

    // Only claim a forced 2-turn win when ALL opponent token replies were checked
    if (!oppCanStopAIWin && oppTokenMoves.length <= maxBranches) {
        return 6000;
    }

    return worstForAI;
};

// Every full turn (slide plus disc move) for a side. Slides that win on the spot are left out.
function* generateTurns(discsArray, discSet, tokens, side, lastPlacedStr) {
    const occupied = new Set([...tokens.p1, ...tokens.p2]);
    for (let i = 0; i < 3; i++) {
        for (const tDest of getValidTokenMoves(tokens[side][i], discsArray, tokens, discSet, occupied)) {
            const nextTokens = { ...tokens, [side]: replaceAt(tokens[side], i, tDest) };
            if (checkWin(nextTokens[side])) continue;
            const nextOccupied = new Set([...nextTokens.p1, ...nextTokens.p2]);
            const movable = getMovableDiscs(discsArray, nextTokens, lastPlacedStr, discSet, nextOccupied);
            if (movable.length === 0) {
                yield { discsArray, discSet, tokens: nextTokens, occupied: nextOccupied, lastPlaced: null };
            }
            for (const dSrc of movable) {
                for (const dDest of getValidDiscPlacements(discsArray, dSrc, discSet)) {
                    const nextDiscs = discsArray.map((d) => (d === dSrc ? dDest : d));
                    yield {
                        discsArray: nextDiscs,
                        discSet: new Set(nextDiscs),
                        tokens: nextTokens,
                        occupied: nextOccupied,
                        lastPlaced: dDest,
                    };
                }
            }
        }
    }
}

const canWinNow = (pos, side) => analyzeOneSlide(pos.tokens[side], pos.discSet, pos.occupied).immediateWins > 0;

// True when `side` has just moved and wins next turn whatever the opponent replies
const isForcedWin = (pos, side) => {
    const oppSide = side === 'p1' ? 'p2' : 'p1';
    if (!canWinNow(pos, side) || canWinNow(pos, oppSide)) return false;
    for (const reply of generateTurns(pos.discsArray, pos.discSet, pos.tokens, oppSide, pos.lastPlaced)) {
        if (!canWinNow(reply, side)) return false;
    }
    return true;
};

// True when `side` is to move and has a turn that forces a win. Undefined if time runs out first.
const hasForcedWin = (pos, side, deadline) => {
    for (const turn of generateTurns(pos.discsArray, pos.discSet, pos.tokens, side, pos.lastPlaced)) {
        if (performance.now() > deadline) return undefined;
        if (isForcedWin(turn, side)) return true;
    }
    return false;
};

const MASTER_BUDGET_MS = 350;

export const chooseAIMove = (
    discsArray,
    tokens,
    lastPlacedDisc,
    aiSide = 'p2',
    difficulty = 'tactical',
    rng = Math.random,
    budgetMs = MASTER_BUDGET_MS
) => {
    const deadline = performance.now() + budgetMs;
    const discSet = new Set(discsArray);
    const occupiedSet = new Set([...tokens.p1, ...tokens.p2]);
    const myTokens = tokens[aiSide];

    // 1. Check immediate Step-1 winning slide
    for (let i = 0; i < 3; i++) {
        const validTMoves = getValidTokenMoves(myTokens[i], discsArray, tokens, discSet, occupiedSet);
        for (let m = 0; m < validTMoves.length; m++) {
            const tDest = validTMoves[m];
            const nextSideTokens = replaceAt(myTokens, i, tDest);
            if (checkWin(nextSideTokens)) {
                return { tIdx: i, tDest, dSrc: null, dDest: null };
            }
        }
    }

    // 2. Enumerate legal (token slide + disc relocation) combinations
    const candidates = [];

    for (let i = 0; i < 3; i++) {
        const validTMoves = getValidTokenMoves(myTokens[i], discsArray, tokens, discSet, occupiedSet);

        for (let m = 0; m < validTMoves.length; m++) {
            const tDest = validTMoves[m];
            const tempTokens = {
                ...tokens,
                [aiSide]: replaceAt(myTokens, i, tDest),
            };
            const tempOccupied = new Set([...tempTokens.p1, ...tempTokens.p2]);
            const movableDiscs = getMovableDiscs(discsArray, tempTokens, lastPlacedDisc, discSet, tempOccupied);

            if (movableDiscs.length === 0) {
                const baseScore = evaluateState(tempTokens, discSet, tempOccupied, aiSide, difficulty);
                candidates.push({
                    tIdx: i,
                    tDest,
                    dSrc: null,
                    dDest: null,
                    baseScore,
                    nextDiscSet: discSet,
                    tempTokens,
                });
                continue;
            }

            for (let s = 0; s < movableDiscs.length; s++) {
                const dSrc = movableDiscs[s];
                const placements = getValidDiscPlacements(discsArray, dSrc, discSet);

                for (let p = 0; p < placements.length; p++) {
                    const dDest = placements[p];
                    const nextDiscSet = new Set(discSet);
                    nextDiscSet.delete(dSrc);
                    nextDiscSet.add(dDest);

                    const baseScore = evaluateState(tempTokens, nextDiscSet, tempOccupied, aiSide, difficulty);
                    candidates.push({
                        tIdx: i,
                        tDest,
                        dSrc,
                        dDest,
                        baseScore,
                        nextDiscSet,
                        tempTokens,
                    });
                }
            }
        }
    }

    if (candidates.length === 0) return null;

    const toPosition = (c) => ({
        discsArray: c.dSrc ? discsArray.map((d) => (d === c.dSrc ? c.dDest : d)) : discsArray,
        discSet: c.nextDiscSet,
        tokens: c.tempTokens,
        occupied: new Set([...c.tempTokens.p1, ...c.tempTokens.p2]),
        lastPlaced: c.dDest,
    });

    // Master plays any guaranteed win, not only one that happens to score well at first glance
    if (difficulty === 'master') {
        const win = candidates.find((c) => isForcedWin(toPosition(c), aiSide));
        if (win) return { tIdx: win.tIdx, tDest: win.tDest, dSrc: win.dSrc, dDest: win.dDest };
    }

    let pool = candidates;
    if (difficulty === 'master' || difficulty === 'tactical') {
        const isMaster = difficulty === 'master';
        const initialTop = Math.min(candidates.length, isMaster ? 10 : 4);
        const rescueLimit = Math.min(candidates.length, isMaster ? 24 : 10);
        const oppBranches = isMaster ? 8 : 4;
        const jitter = isMaster ? 0.06 : 0.35;

        candidates.sort((a, b) => b.baseScore - a.baseScore);

        const searched = [];
        let foundSafeMove = false;

        for (let k = 0; k < rescueLimit; k++) {
            if (k >= initialTop && foundSafeMove) break;
            const cand = candidates[k];
            const nextDiscs = cand.dSrc
                ? discsArray.map((d) => (d === cand.dSrc ? cand.dDest : d))
                : discsArray;
            const replyVal = evaluateOpponentBestReply(
                nextDiscs,
                cand.nextDiscSet,
                cand.tempTokens,
                cand.dDest,
                aiSide,
                oppBranches
            );
            if (replyVal > -10000) foundSafeMove = true;
            cand.finalScore = cand.baseScore * 0.45 + replyVal * 0.55 + rng() * jitter;
            searched.push(cand);
        }

        // Compare strictly among lookahead-verified candidates so unchecked moves never bypass search
        pool = searched;

        // Master takes its best move that doesn't hand the opponent a guaranteed win
        if (isMaster) {
            const oppSide = aiSide === 'p1' ? 'p2' : 'p1';
            const ranked = [
                ...searched.sort((a, b) => b.finalScore - a.finalScore),
                ...candidates.slice(searched.length),
            ];
            for (const cand of ranked) {
                const pos = toPosition(cand);
                if (canWinNow(pos, oppSide)) continue;
                const loses = hasForcedWin(pos, oppSide, deadline);
                if (loses === undefined) break;
                if (!loses) return { tIdx: cand.tIdx, tDest: cand.tDest, dSrc: cand.dSrc, dDest: cand.dDest };
            }
        }
    } else {
        for (let k = 0; k < candidates.length; k++) {
            candidates[k].finalScore = candidates[k].baseScore + rng() * 5.2;
        }
    }

    let bestScore = -Infinity;
    let bestMoves = [];
    const tieEps = difficulty === 'casual' ? 0.6 : 0.05;

    for (let k = 0; k < pool.length; k++) {
        const c = pool[k];
        if (c.finalScore > bestScore + tieEps) {
            bestScore = c.finalScore;
            bestMoves = [c];
        } else if (Math.abs(c.finalScore - bestScore) <= tieEps) {
            bestMoves.push(c);
        }
    }

    const picked = bestMoves[Math.floor(rng() * bestMoves.length)];
    return {
        tIdx: picked.tIdx,
        tDest: picked.tDest,
        dSrc: picked.dSrc,
        dDest: picked.dDest,
    };
};
