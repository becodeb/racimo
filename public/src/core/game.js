// Headless game state machine. One instance = one game (practice mode, drills, versus).
// Placement is synchronous: lock() resolves everything and returns a description
// of what happened so a UI can animate it afterwards.

import {
  newBoard, cloneBoard, resolveChain, idx, colHeight, DEATH_X, DEATH_Y,
} from './board.js';
import { createPairSequence, mulberry32, normalizeSeed, randomSeed } from './rng.js';
import {
  spawnPiece, movePiece, rotatePiece, landingPiece, lockPiece, canPlace, OFF_X,
} from './piece.js';
import { nuisanceFrom, ALL_CLEAR_BONUS } from './score.js';
import { offset, dropGarbage } from './garbage.js';

export const SPEEDS = {
  zen: { fall: 0 },
  slow: { fall: 800 },
  normal: { fall: 350 },
  fast: { fall: 180 }, // arcade mid-game pace: a piece crosses the board in about 2 s
};
export const LOCK_DELAY = 500;

export class Game {
  /**
   * opts: seed, numColors (3|4), speed ('zen'|'slow'|'normal'|'fast'),
   * sequence (object with pairAt(i), overrides the seeded one), board (initial Uint8Array),
   * garbageSeed (seeds the random garbage columns; defaults to a value derived from `seed`).
   */
  constructor(opts = {}) {
    this.seed = normalizeSeed(opts.seed ?? randomSeed());
    this.numColors = opts.numColors ?? 4;
    this.speed = opts.speed ?? 'zen';
    this.sequence = opts.sequence ?? createPairSequence(this.seed, this.numColors);
    this.garbageSeed = opts.garbageSeed === undefined ? (this.seed ^ 0x9e3779b9) >>> 0 : opts.garbageSeed >>> 0;
    this.initialBoard = opts.board ? cloneBoard(opts.board) : newBoard();
    this.reset();
  }

  reset() {
    this.board = cloneBoard(this.initialBoard);
    this.garbageRng = mulberry32(this.garbageSeed);
    this.pieceIndex = 0;
    this.score = 0;
    this.maxChain = 0;
    this.lastChain = 0;
    this.pieces = 0;
    this.carry = 0;
    this.pendingGarbage = 0;
    this.allClearPending = false;
    this.totalSent = 0;
    this.over = false;
    this.history = [];
    this.moveLog = [];
    this.lastResolve = null;
    this.spawn();
  }

  get pair() { return this.sequence.pairAt(this.pieceIndex); }
  nextPairs(n = 2) {
    const out = [];
    for (let i = 1; i <= n; i++) out.push(this.sequence.pairAt(this.pieceIndex + i));
    return out;
  }
  get ghost() { return this.piece ? landingPiece(this.board, this.piece) : null; }
  /** The piece cannot go down any further (it rests on the floor or on the stack). */
  get resting() { return !!this.piece && !canPlace(this.board, this.piece.x, this.piece.y - 1, this.piece.rot); }

  spawn() {
    this.piece = spawnPiece(this.pair);
    this.softDropScore = 0;
    this.fallAcc = 0;
    this.lockAcc = 0;
  }

  move(dx) {
    if (this.over) return false;
    const p = movePiece(this.board, this.piece, dx);
    if (!p) return false;
    this.piece = p;
    this.lockAcc = 0;
    return true;
  }
  moveLeft() { return this.move(-1); }
  moveRight() { return this.move(1); }

  /** Move the axis towards `col` as far as the stack allows. */
  moveTo(col) {
    let moved = false;
    while (this.piece.x < col && this.move(1)) moved = true;
    while (this.piece.x > col && this.move(-1)) moved = true;
    return moved;
  }

  rotate(dir) {
    if (this.over) return false;
    const p = rotatePiece(this.board, this.piece, dir);
    if (!p) return false;
    this.piece = p;
    this.lockAcc = 0;
    return true;
  }

  /** One row down (+1 point). With gravity on, a blocked soft drop locks the piece. */
  softDrop() {
    if (this.over) return { moved: false, result: null };
    const p = movePiece(this.board, this.piece, 0, -1);
    if (p) {
      this.piece = p;
      this.softDropScore++;
      this.lockAcc = 0;
      return { moved: true, result: null };
    }
    if (this.speed !== 'zen') return { moved: false, result: this.lock() };
    return { moved: false, result: null };
  }

  /**
   * Put the current piece at placement (col, rot) as the AI describes it (axis column, rotation),
   * starting from the spawn row when that is free so the drop can be animated. Used by the CPU.
   */
  placeAt(col, rot) {
    const { a, c } = this.piece;
    let p = { x: col, y: DEATH_Y, rot, a, c };
    if (!canPlace(this.board, p.x, p.y, p.rot)) {
      const h = colHeight(this.board, col);
      const x2 = col + OFF_X[rot];
      const h2 = colHeight(this.board, x2);
      const y = rot === 0 ? h : rot === 2 ? h + 1 : Math.max(h, h2);
      p = { x: col, y, rot, a, c };
    }
    this.piece = p;
    this.lockAcc = 0;
    return p;
  }

  hardDrop() {
    if (this.over) return null;
    return this.lock();
  }

  /** Gravity. Returns a lock result when the piece locked this tick. */
  tick(dt) {
    const fall = SPEEDS[this.speed].fall;
    if (this.over || fall === 0) return null;
    if (canPlace(this.board, this.piece.x, this.piece.y - 1, this.piece.rot)) {
      this.lockAcc = 0;
      this.fallAcc += dt;
      while (this.fallAcc >= fall) {
        const p = movePiece(this.board, this.piece, 0, -1);
        if (!p) break;
        this.piece = p;
        this.fallAcc -= fall;
      }
      return null;
    }
    this.lockAcc += dt;
    return this.lockAcc >= LOCK_DELAY ? this.lock() : null;
  }

  receiveGarbage(n) {
    this.pendingGarbage += n;
  }

  /** Lock the current piece where it would land and resolve everything. */
  lock() {
    const boardBefore = cloneBoard(this.board);
    const snapshot = {
      board: boardBefore,
      pieceIndex: this.pieceIndex,
      score: this.score,
      maxChain: this.maxChain,
      lastChain: this.lastChain,
      pieces: this.pieces,
      carry: this.carry,
      pendingGarbage: this.pendingGarbage,
      allClearPending: this.allClearPending,
      totalSent: this.totalSent,
      rngState: this.garbageRng.getState(),
    };
    this.history.push(snapshot);

    const softDrop = this.softDropScore;
    const pieceFrom = this.piece;
    const pieceTo = landingPiece(this.board, this.piece);
    const pair = this.pair;
    const lockedBoard = cloneBoard(this.board);
    lockPiece(lockedBoard, pieceTo);
    const chainResult = resolveChain(lockedBoard, { inPlace: true, detail: true });
    this.board = chainResult.board;

    let attack = 0;
    let sent = 0;
    const chained = chainResult.chain > 0;
    const total = chainResult.score + softDrop;
    if (chained) {
      const n = nuisanceFrom(total, this.carry);
      this.carry = n.carry;
      attack = n.nuisance;
      if (this.allClearPending) {
        attack += ALL_CLEAR_BONUS;
        this.allClearPending = false;
      }
      if (chainResult.allClear) this.allClearPending = true;
      const o = offset(this.pendingGarbage, attack);
      this.pendingGarbage = o.pending;
      sent = o.send;
      this.totalSent += sent;
    }
    this.score += total;
    this.lastChain = chainResult.chain;
    this.maxChain = Math.max(this.maxChain, chainResult.chain);
    this.pieces++;

    const boardBeforeGarbage = cloneBoard(this.board);
    let garbageDrop = null;
    // Tsu: whatever the chain (if any) did not offset lands after every placement, max 30 per drop.
    if (this.pendingGarbage > 0) {
      const d = dropGarbage(this.board, this.pendingGarbage, this.garbageRng);
      this.board = d.board;
      this.pendingGarbage = d.remaining;
      garbageDrop = { dropped: d.dropped, cells: d.cells, boardBefore: boardBeforeGarbage, boardAfter: cloneBoard(this.board) };
    }

    this.moveLog.push({
      index: this.pieceIndex,
      pair: { axis: pair.axis, child: pair.child },
      col: pieceTo.x,
      rot: pieceTo.rot,
      boardBefore,
      chain: chainResult.chain,
      score: total,
      popped: chainResult.popped,
      attack: sent,
    });

    this.over = this.board[idx(DEATH_X, DEATH_Y)] !== 0;
    if (!this.over) {
      this.pieceIndex++;
      this.spawn();
    }

    this.lastResolve = {
      index: this.pieceIndex - (this.over ? 0 : 1),
      pair,
      pieceFrom,
      pieceTo,
      boardBefore,
      lockedBoard,
      chainResult,
      softDropScore: softDrop,
      score: total,
      attack: sent,
      allClear: chainResult.allClear,
      boardBeforeGarbage,
      garbageDrop,
      over: this.over,
    };
    return this.lastResolve;
  }

  /** Take back the last placement (unlimited). */
  undo() {
    const s = this.history.pop();
    if (!s) return false;
    this.board = cloneBoard(s.board);
    this.pieceIndex = s.pieceIndex;
    this.score = s.score;
    this.maxChain = s.maxChain;
    this.lastChain = s.lastChain;
    this.pieces = s.pieces;
    this.carry = s.carry;
    this.pendingGarbage = s.pendingGarbage;
    this.allClearPending = s.allClearPending;
    this.totalSent = s.totalSent;
    this.garbageRng.setState(s.rngState);
    this.moveLog.pop();
    this.over = false;
    this.lastResolve = null;
    this.spawn();
    return true;
  }
}

export function createGame(opts) {
  return new Game(opts);
}
