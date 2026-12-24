import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    initBoard,
    initDiscPieces,
    initTokens,
    replaceAt,
    hexStrToPixel,
    VIEWBOX_HALF,
    isConnectedAfterRemoval,
    getValidDiscPlacements,
    getDiscBlockReason,
    isDiscMovable,
    getMovableDiscs,
    getValidTokenMoves,
    hasAnyTokenMove,
    getWinningConnection,
    checkWin,
    getVisibleFrame,
    getOpenSpots,
    computeBoardCamera,
    MIN_VIEWPORT_ZOOM,
    MAX_VIEWPORT_ZOOM,
    clampViewport,
    zoomViewportAt,
    panViewport,
    chooseAIMove,
} from './nonaga-logic.js';

function seededRng(seed = 42) {
    let s = seed;
    return () => {
        s = (s * 1664525 + 1013904223) % 4294967296;
        return s / 4294967296;
    };
}

describe('Nonaga board setup & movement rules', () => {
    it('initializes 19 discs and 6 alternating outer tokens', () => {
        const discs = initBoard();
        const pieces = initDiscPieces();
        const tokens = initTokens();
        assert.equal(discs.length, 19);
        assert.equal(pieces.length, 19);
        assert.equal(new Set(pieces.map((p) => p.id)).size, 19);
        assert.equal(tokens.p1.length, 3);
        assert.equal(tokens.p2.length, 3);
        for (const t of [...tokens.p1, ...tokens.p2]) {
            assert.equal(discs.includes(t), true);
        }
    });

    it('slides tokens straight until hitting a board edge or another token', () => {
        const discs = initBoard();
        const tokens = initTokens();
        // Red at 0,-2:
        // dir [1,0] -> 1,-2 (stops before Black at 2,-2)
        // dir [0,1] -> 0,1 (stops before Black at 0,2)
        // dir [-1,1] -> -1,-1 (stops before Black at -2,0)
        const moves = getValidTokenMoves('0,-2', discs, tokens).sort();
        assert.deepEqual(moves, ['-1,-1', '0,1', '1,-2'].sort());
    });

    it('detects winning clusters (line, angle, triangle) and rejects disconnected tokens', () => {
        // Line
        assert.equal(checkWin(['-1,0', '0,0', '1,0']), true);
        assert.equal(getWinningConnection(['-1,0', '0,0', '1,0']).length, 2);
        // Angle
        assert.equal(checkWin(['0,-1', '0,0', '1,0']), true);
        // Triangle (all 3 mutually adjacent -> 3 edges)
        assert.equal(checkWin(['0,0', '1,0', '0,1']), true);
        assert.equal(getWinningConnection(['0,0', '1,0', '0,1']).length, 3);
        // Disconnected
        assert.equal(checkWin(['0,-2', '2,0', '-2,2']), false);
        assert.equal(checkWin(['0,0', '1,0', '-2,0']), false);
    });
});

describe('Nonaga disc movability, pin rule & block reasons', () => {
    it('identifies movable outer discs and explains why non-movable discs are blocked', () => {
        const discs = initBoard();
        const tokens = initTokens();

        // Center disc is surrounded
        assert.equal(isDiscMovable('0,0', discs, tokens, null), false);
        assert.match(getDiscBlockReason('0,0', discs, tokens, null), /Surrounded/i);

        // Occupied outer disc
        assert.equal(isDiscMovable('0,-2', discs, tokens, null), false);
        assert.match(getDiscBlockReason('0,-2', discs, tokens, null), /token/i);

        // Unoccupied outer corner/edge discs can move (6 empty edge discs on initial board)
        const movable = getMovableDiscs(discs, tokens, null);
        assert.equal(movable.length, 6);
        assert.equal(getDiscBlockReason(movable[0], discs, tokens, null), null);

        // Pin rule blocks the disc placed on the previous turn
        const pinned = movable[0];
        assert.equal(isDiscMovable(pinned, discs, tokens, pinned), false);
        assert.match(getDiscBlockReason(pinned, discs, tokens, pinned), /Pinned/i);
    });

    it('prevents removing a bridge disc that would split the board', () => {
        // Horizontal bridge: (0,0) has 2+ consecutive open edges on top & bottom, but removing it splits left/right
        const discs = ['-2,0', '-1,0', '0,0', '1,0', '2,0', '2,-1'];
        const tokens = { p1: ['-2,0', '-1,0', '2,0'], p2: ['1,0', '2,-1', '-2,0'] };
        assert.equal(isConnectedAfterRemoval(discs, '0,0'), false);
        assert.equal(isDiscMovable('0,0', discs, tokens, null), false);
        assert.match(getDiscBlockReason('0,0', discs, tokens, null), /split/i);
    });

    it('requires disc placement in a new spot touching at least 2 remaining discs', () => {
        const discs = initBoard();
        const placements = getValidDiscPlacements(discs, '1,-2');
        assert.equal(placements.includes('1,-2'), false);
        assert.ok(placements.length > 0);
        const remaining = new Set(discs.filter((d) => d !== '1,-2'));
        for (const p of placements) {
            assert.equal(remaining.has(p), false);
        }
    });
});

describe('Nonaga camera framing', () => {
    it('frames stretched boards AND outer ghost placement hexes inside the SVG viewBox', () => {
        // Long horizontal chain of discs
        const stretched = [];
        for (let q = -5; q <= 5; q++) {
            stretched.push(`${q},0`);
            if (q < 5) stretched.push(`${q},1`);
        }
        const ghosts = ['6,0', '-6,1'];
        const cam = computeBoardCamera(stretched, ghosts);

        for (const coord of [...stretched, ...ghosts]) {
            const { x, y } = hexStrToPixel(coord);
            const sx = (x - cam.cx) * cam.scale;
            const sy = (y - cam.cy) * cam.scale;
            // Hex radius 28 scaled must fit inside [-VIEWBOX_HALF, VIEWBOX_HALF]
            const margin = 28 * cam.scale;
            assert.ok(Math.abs(sx) + margin <= VIEWBOX_HALF + 0.5, `x out of bounds for ${coord}`);
            assert.ok(Math.abs(sy) + margin <= VIEWBOX_HALF + 0.5, `y out of bounds for ${coord}`);
        }
    });

    it('fills a tall panel instead of framing the board as a square', () => {
        const frame = getVisibleFrame(381, 599);
        assert.equal(frame.halfW, VIEWBOX_HALF);
        assert.ok(frame.halfH > VIEWBOX_HALF * 1.5);

        const opening = computeBoardCamera(initBoard(), [], frame);
        const boardWidth = 5 * 28 * Math.sqrt(3) * opening.scale;
        assert.ok(boardWidth > 0.9 * frame.halfW * 2, 'opening board uses the panel width');

        // A tall, narrow board may use the full height, but must stay inside it
        const tall = Array.from({ length: 9 }, (_, i) => `${-Math.floor(i / 2)},${i}`);
        const cam = computeBoardCamera(tall, [], frame);
        assert.ok(cam.scale > computeBoardCamera(tall).scale);
        for (const coord of tall) {
            const { x, y } = hexStrToPixel(coord);
            assert.ok((Math.abs(x - cam.cx) + 28) * cam.scale <= frame.halfW);
            assert.ok((Math.abs(y - cam.cy) + 28) * cam.scale <= frame.halfH);
        }

        // Zoomed in, the top of the panel must still be reachable by panning
        const zoomed = clampViewport(2, 0, 9999, frame);
        assert.ok(zoomed.panY >= frame.halfH);
    });

    it('holds the view still until the board outgrows it', () => {
        const frame = getVisibleFrame(381, 599);
        const discs = initBoard();
        const start = computeBoardCamera(discs, getOpenSpots(discs), frame);

        // Moving a disc into a spot that was already in view changes nothing
        assert.ok(getOpenSpots(discs).includes('3,-1'));
        const moved = discs.map((d) => (d === '-1,2' ? '1,-3' : d));
        assert.deepEqual(computeBoardCamera(moved, getOpenSpots(moved), frame, start), start);

        // A board too wide for the view zooms out, and everything is in frame again
        const wide = Array.from({ length: 10 }, (_, q) => `${q},0`);
        const zoomedOut = computeBoardCamera(wide, [], frame, start);
        assert.ok(zoomedOut.scale < start.scale);
        for (const coord of wide) {
            const { x } = hexStrToPixel(coord);
            assert.ok((Math.abs(x - zoomedOut.cx) + 24.3) * zoomedOut.scale <= frame.halfW);
        }

        // A slightly smaller board doesn't zoom back in, but a much smaller one does
        const slightly = computeBoardCamera(wide.slice(1), [], frame, zoomedOut);
        assert.equal(slightly.scale, zoomedOut.scale);
        const compact = computeBoardCamera(discs, getOpenSpots(discs), frame, zoomedOut);
        assert.equal(compact.scale, start.scale);
    });

    it('keeps focal point anchored while zooming and resets pan cleanly at 1x', () => {
        const start = { zoom: 1, panX: 0, panY: 0 };
        const zoomed = zoomViewportAt(start, 2, 50, -30);
        assert.equal(zoomed.zoom, 2);
        assert.equal(zoomed.panX, -50);
        assert.equal(zoomed.panY, 30);

        const panned = panViewport(zoomed, 20, -15);
        assert.equal(panned.panX, -30);
        assert.equal(panned.panY, 15);

        const clampedOut = zoomViewportAt(panned, 0.5, 0, 0);
        assert.deepEqual(clampedOut, { zoom: MIN_VIEWPORT_ZOOM, panX: 0, panY: 0 });

        const clampedIn = clampViewport(99, 5000, -5000);
        assert.equal(clampedIn.zoom, MAX_VIEWPORT_ZOOM);
        assert.ok(clampedIn.panX < 5000 && clampedIn.panX > 0);
        assert.ok(clampedIn.panY > -5000 && clampedIn.panY < 0);
    });
});

describe('Nonaga AI search & full simulations', () => {
    it('takes an immediate Step-1 winning slide', () => {
        const discs = initBoard();
        // p2 has tokens at (0,0), (1,0), and (-2,0); sliding (-2,0) right lands on (-1,0) adjacent to (0,0) -> win!
        const tokens = {
            p1: ['0,-2', '2,-2', '0,2'],
            p2: ['0,0', '1,0', '-2,0'],
        };
        const move = chooseAIMove(discs, tokens, null, 'p2', 'master', seededRng(1));
        assert.equal(move.tIdx, 2);
        assert.equal(move.tDest, '-1,0');
        assert.equal(move.dSrc, null);
    });

    it('blocks an opponent 1-move win on Tactical and Master difficulties', () => {
        const discs = initBoard();
        // Red (p1) has (0,0), (1,0), and (0,-2). Sliding (0,-2) down stops at (0,-1) -> immediate Red win!
        // Black (p2) can slide (-2,1) or move to block (0,-1) on its turn.
        const tokens = {
            p1: ['0,0', '1,0', '0,-2'],
            p2: ['-1,-1', '2,-1', '-2,2'],
        };
        for (const diff of ['tactical', 'master']) {
            const move = chooseAIMove(discs, tokens, null, 'p2', diff, seededRng(7));
            assert.ok(move, `AI (${diff}) returned a move`);
            const nextTokens = {
                ...tokens,
                p2: replaceAt(tokens.p2, move.tIdx, move.tDest),
            };
            const nextDiscs = move.dSrc
                ? discs.map((d) => (d === move.dSrc ? move.dDest : d))
                : discs;

            // Verify Red does NOT have an immediate 1-move win after Black's reply
            let redCanWinNow = false;
            for (let i = 0; i < 3; i++) {
                const redMoves = getValidTokenMoves(nextTokens.p1[i], nextDiscs, nextTokens);
                for (const dest of redMoves) {
                    if (checkWin(replaceAt(nextTokens.p1, i, dest))) {
                        redCanWinNow = true;
                    }
                }
            }
            assert.equal(redCanWinNow, false, `AI (${diff}) failed to block Red's immediate winning slide`);
        }
    });

    it('never passes up a guaranteed next-turn win on Master', () => {
        const turns = function* (discs, tokens, side, last) {
            for (let i = 0; i < 3; i++) {
                for (const to of getValidTokenMoves(tokens[side][i], discs, tokens)) {
                    const next = { ...tokens, [side]: replaceAt(tokens[side], i, to) };
                    const movable = getMovableDiscs(discs, next, last);
                    if (movable.length === 0) yield { discs, tokens: next, last: null, key: `${i},${to}` };
                    for (const from of movable) {
                        for (const spot of getValidDiscPlacements(discs, from)) {
                            yield {
                                discs: discs.map((d) => (d === from ? spot : d)),
                                tokens: next,
                                last: spot,
                                key: `${i},${to},${from},${spot}`,
                            };
                        }
                    }
                }
            }
        };
        const canWin = ({ discs, tokens }, side) =>
            tokens[side].some((from, i) =>
                getValidTokenMoves(from, discs, tokens).some((to) => checkWin(replaceAt(tokens[side], i, to)))
            );
        const isForced = (pos, side, opp) => {
            if (!canWin(pos, side) || canWin(pos, opp)) return false;
            for (const reply of turns(pos.discs, pos.tokens, opp, pos.last)) {
                if (!canWin(reply, side)) return false;
            }
            return true;
        };

        let winsAvailable = 0;
        for (let seed = 1; seed <= 6; seed++) {
            const rng = seededRng(seed);
            let pos = { discs: initBoard(), tokens: initTokens(), last: null };
            for (let ply = 0; ply < 16; ply++) {
                const [side, opp] = ply % 2 ? ['p2', 'p1'] : ['p1', 'p2'];
                if (canWin(pos, side)) break;
                const options = [...turns(pos.discs, pos.tokens, side, pos.last)];
                const winning = new Set(options.filter((o) => isForced(o, side, opp)).map((o) => o.key));
                // No time budget, so a slow machine can't change the outcome
                const move = chooseAIMove(pos.discs, pos.tokens, pos.last, side, 'master', rng, Infinity);
                const key = [move.tIdx, move.tDest, move.dSrc, move.dDest].filter((v) => v !== null).join(',');
                if (winning.size > 0) {
                    winsAvailable++;
                    assert.ok(winning.has(key), `missed a guaranteed win (seed ${seed}, ply ${ply})`);
                }
                pos = options.find((o) => o.key === key);
                assert.ok(pos, 'Master must play a legal move');
            }
        }
        assert.ok(winsAvailable > 0, 'the games must include guaranteed wins');
    });

    for (const difficulty of ['casual', 'tactical', 'master']) {
        it(`plays a valid multi-turn AI vs AI game (${difficulty}) with zero illegal moves`, () => {
            const rng = seededRng(difficulty === 'master' ? 101 : difficulty === 'tactical' ? 202 : 303);
            let discs = initBoard();
            let tokens = initTokens();
            let lastPlaced = null;
            let side = 'p1';

            for (let ply = 0; ply < 24; ply++) {
                if (!hasAnyTokenMove(side, discs, tokens)) break;
                const move = chooseAIMove(discs, tokens, lastPlaced, side, difficulty, rng);
                assert.ok(move, 'AI must return a legal move when moves exist');

                const legalSlides = getValidTokenMoves(tokens[side][move.tIdx], discs, tokens);
                assert.ok(legalSlides.includes(move.tDest), 'Token destination must be legal');

                tokens = {
                    ...tokens,
                    [side]: replaceAt(tokens[side], move.tIdx, move.tDest),
                };

                if (checkWin(tokens[side])) break;

                if (move.dSrc && move.dDest) {
                    assert.equal(isDiscMovable(move.dSrc, discs, tokens, lastPlaced), true);
                    assert.ok(getValidDiscPlacements(discs, move.dSrc).includes(move.dDest));
                    discs = discs.map((d) => (d === move.dSrc ? move.dDest : d));
                    lastPlaced = move.dDest;
                } else {
                    assert.equal(getMovableDiscs(discs, tokens, lastPlaced).length, 0);
                    lastPlaced = null;
                }

                side = side === 'p1' ? 'p2' : 'p1';
            }
        });
    }
});
