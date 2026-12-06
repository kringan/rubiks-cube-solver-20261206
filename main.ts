// Rubik's cube solver for make.fun "Build the best Rubik's Cube solver" (program/v1, Node 22).
// Reads /input/<id>/cube.txt (Kociemba facelet order, faces U R F D L B) and writes
// /output/<id>/solution.txt: a half-turn-metric move string per instance, as short as the
// search budget allows. Node built-ins only, one file, no clock and no randomness: every
// budget is counted in search nodes, so two runs write the same bytes.
//
// The cube is carried as cubies (corner perm + orientation, edge perm + orientation) with the
// competition subject's six face turns. Two-phase search: phase one drives the cube into the
// subgroup G1 = <U, D, R2, F2, L2, B2> over the (twist, flip, slice) coordinates, phase two
// solves inside G1 over (corner permutation, UD-edge permutation, slice-edge permutation).
// Both phases are pruned by breadth-first distance tables built once at start.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/* ------------------------------------------------------------------ face turns */

// U R F D L B as corner/edge permutations and orientation deltas (the subject cube model).
const FACE_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const FACE_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const FACE_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const FACE_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

const MOVES = 18;
const M_CP = new Uint8Array(MOVES * 8);
const M_CO = new Uint8Array(MOVES * 8);
const M_EP = new Uint8Array(MOVES * 12);
const M_EO = new Uint8Array(MOVES * 12);
{
  for (let f = 0; f < 6; f += 1) {
    let cp = [0, 1, 2, 3, 4, 5, 6, 7];
    let co = [0, 0, 0, 0, 0, 0, 0, 0];
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let p = 0; p < 3; p += 1) {
      const nc = [];
      const no = [];
      const ne = [];
      const neo = [];
      for (let to = 0; to < 8; to += 1) {
        const from = FACE_CP[f][to];
        nc[to] = cp[from];
        no[to] = (co[from] + FACE_CO[f][to]) % 3;
      }
      for (let to = 0; to < 12; to += 1) {
        const from = FACE_EP[f][to];
        ne[to] = ep[from];
        neo[to] = (eo[from] + FACE_EO[f][to]) % 2;
      }
      cp = nc;
      co = no;
      ep = ne;
      eo = neo;
      const m = f * 3 + p;
      for (let i = 0; i < 8; i += 1) {
        M_CP[m * 8 + i] = cp[i];
        M_CO[m * 8 + i] = co[i];
      }
      for (let i = 0; i < 12; i += 1) {
        M_EP[m * 12 + i] = ep[i];
        M_EO[m * 12 + i] = eo[i];
      }
    }
  }
}

/* ---------------------------------------------------------------- the facelets */

const FACE_ORDER = 'URFDLB';
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const at = (face, n) => 9 * FACE_ORDER.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [at('U', 9), at('R', 1), at('F', 3)],
  [at('U', 7), at('F', 1), at('L', 3)],
  [at('U', 1), at('L', 1), at('B', 3)],
  [at('U', 3), at('B', 1), at('R', 3)],
  [at('D', 3), at('F', 9), at('R', 7)],
  [at('D', 1), at('L', 9), at('F', 7)],
  [at('D', 7), at('B', 9), at('L', 7)],
  [at('D', 9), at('R', 9), at('B', 7)],
];
const EDGE_FACELET = [
  [at('U', 6), at('R', 2)],
  [at('U', 8), at('F', 2)],
  [at('U', 4), at('L', 2)],
  [at('U', 2), at('B', 2)],
  [at('D', 6), at('R', 8)],
  [at('D', 2), at('F', 8)],
  [at('D', 4), at('L', 8)],
  [at('D', 8), at('B', 8)],
  [at('F', 6), at('R', 4)],
  [at('F', 4), at('L', 6)],
  [at('B', 6), at('L', 4)],
  [at('B', 4), at('R', 6)],
];

/** The cubies a facelet string names, or null when it names no cube. */
function fromFacelets(text) {
  const s = text.trim();
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Uint8Array(8);
  for (let i = 0; i < 8; i += 1) {
    const f0 = CORNER_FACELET[i][0];
    const f1 = CORNER_FACELET[i][1];
    const f2 = CORNER_FACELET[i][2];
    let ori = 0;
    while (ori < 3 && s[[f0, f1, f2][ori]] !== 'U' && s[[f0, f1, f2][ori]] !== 'D') ori += 1;
    if (ori === 3) return null;
    const a = [f0, f1, f2][ori];
    const b = [f0, f1, f2][(ori + 1) % 3];
    const c = [f0, f1, f2][(ori + 2) % 3];
    const name = s[a] + s[b] + s[c];
    const j = CORNER_COLOR.indexOf(name);
    if (j < 0 || seenC[j] === 1) return null;
    seenC[j] = 1;
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Uint8Array(12);
  for (let i = 0; i < 12; i += 1) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0 || seenE[j] === 1) return null;
    seenE[j] = 1;
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

/* ---------------------------------------------------------------- coordinates */

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_PERM8 = 40320;
const N_PERM4 = 24;
/** The slice coordinate of the phase-one goal: the four slice edges at home, positions 8 to 11. */
const GOAL_SLICE = 494;

const BINOM = [];
for (let n = 0; n <= 12; n += 1) {
  const row = new Int32Array(5);
  for (let k = 0; k <= 4; k += 1) {
    if (k === 0) row[k] = 1;
    else if (k > n) row[k] = 0;
    else row[k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
  BINOM.push(row);
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

const twistOf = (co) => {
  let t = 0;
  for (let i = 0; i < 7; i += 1) t = t * 3 + co[i];
  return t;
};
function twistDecode(t, co) {
  let sum = 0;
  for (let i = 6; i >= 0; i -= 1) {
    const v = t % 3;
    co[i] = v;
    sum += v;
    t = (t - v) / 3;
  }
  co[7] = (3 - (sum % 3)) % 3;
}
const flipOf = (eo) => {
  let f = 0;
  for (let i = 0; i < 11; i += 1) f = f * 2 + eo[i];
  return f;
};
function flipDecode(f, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i -= 1) {
    const v = f & 1;
    eo[i] = v;
    sum += v;
    f >>= 1;
  }
  eo[11] = (2 - (sum % 2)) % 2;
}
function sliceOf(ep) {
  let idx = 0;
  let k = 0;
  for (let i = 0; i < 12; i += 1) {
    if (ep[i] >= 8) {
      k += 1;
      idx += BINOM[i][k];
    }
  }
  return idx;
}
/** The canonical edge permutation of a slice coordinate: slice edges at the drawn positions. */
function sliceDecode(idx, ep) {
  const pos = [];
  let k = 4;
  for (let i = 11; i >= 0; i -= 1) {
    if (k > 0 && idx >= BINOM[i][k]) {
      idx -= BINOM[i][k];
      pos.push(i);
      k -= 1;
    }
  }
  const isSlice = new Uint8Array(12);
  for (const p of pos) isSlice[p] = 1;
  let nextEdge = 0;
  let nextSlice = 8;
  for (let i = 0; i < 12; i += 1) ep[i] = isSlice[i] ? nextSlice++ : nextEdge++;
}

/** Lehmer index of a permutation of the first n labels, and its inverse. */
function permIndexOf(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i += 1) {
    let smaller = 0;
    for (let j = i + 1; j < n; j += 1) if (p[j] < p[i]) smaller += 1;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}
function permDecode(idx, p, n) {
  const pool = [];
  for (let i = 0; i < n; i += 1) pool.push(i);
  for (let i = 0; i < n; i += 1) {
    const f = FACT[n - 1 - i];
    const pick = (idx / f) | 0;
    idx -= pick * f;
    p[i] = pool[pick];
    pool.splice(pick, 1);
  }
}

/* ---------------------------------------------------------------- move tables */

const TW_MOVE = new Int16Array(N_TWIST * MOVES);
const FL_MOVE = new Int16Array(N_FLIP * MOVES);
const SL_MOVE = new Int16Array(N_SLICE * MOVES);
const CP_MOVE = new Int32Array(N_PERM8 * MOVES);
// phase two: U U2 U' D D2 D' R2 F2 L2 B2
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const P2_COUNT = 10;
const CP2_MOVE = new Int32Array(N_PERM8 * P2_COUNT);
const EP2_MOVE = new Int32Array(N_PERM8 * P2_COUNT);
const SP2_MOVE = new Int8Array(N_PERM4 * P2_COUNT);

function buildMoveTables() {
  const co = new Array(8);
  const eo = new Array(12);
  const cp = new Array(8);
  const ep = new Array(12);
  const tmp = new Array(12);
  for (let t = 0; t < N_TWIST; t += 1) {
    twistDecode(t, co);
    for (let m = 0; m < MOVES; m += 1) {
      for (let to = 0; to < 8; to += 1) {
        const from = M_CP[m * 8 + to];
        tmp[to] = (co[from] + M_CO[m * 8 + to]) % 3;
      }
      TW_MOVE[t * MOVES + m] = twistOf(tmp);
    }
  }
  for (let f = 0; f < N_FLIP; f += 1) {
    flipDecode(f, eo);
    for (let m = 0; m < MOVES; m += 1) {
      for (let to = 0; to < 12; to += 1) {
        const from = M_EP[m * 12 + to];
        tmp[to] = (eo[from] + M_EO[m * 12 + to]) % 2;
      }
      FL_MOVE[f * MOVES + m] = flipOf(tmp);
    }
  }
  for (let s = 0; s < N_SLICE; s += 1) {
    sliceDecode(s, ep);
    for (let m = 0; m < MOVES; m += 1) {
      for (let to = 0; to < 12; to += 1) tmp[to] = ep[M_EP[m * 12 + to]];
      SL_MOVE[s * MOVES + m] = sliceOf(tmp);
    }
  }
  for (let c = 0; c < N_PERM8; c += 1) {
    permDecode(c, cp, 8);
    for (let m = 0; m < MOVES; m += 1) {
      for (let to = 0; to < 8; to += 1) tmp[to] = cp[M_CP[m * 8 + to]];
      CP_MOVE[c * MOVES + m] = permIndexOf(tmp, 8);
    }
    for (let k = 0; k < P2_COUNT; k += 1) {
      const m = P2_MOVES[k];
      for (let to = 0; to < 8; to += 1) tmp[to] = cp[M_CP[m * 8 + to]];
      CP2_MOVE[c * P2_COUNT + k] = permIndexOf(tmp, 8);
    }
  }
  const ep8 = new Array(8);
  for (let c = 0; c < N_PERM8; c += 1) {
    permDecode(c, ep8, 8);
    for (let k = 0; k < P2_COUNT; k += 1) {
      const m = P2_MOVES[k];
      for (let to = 0; to < 8; to += 1) tmp[to] = ep8[M_EP[m * 12 + to]];
      EP2_MOVE[c * P2_COUNT + k] = permIndexOf(tmp, 8);
    }
  }
  const ep4 = new Array(4);
  for (let c = 0; c < N_PERM4; c += 1) {
    permDecode(c, ep4, 4);
    for (let k = 0; k < P2_COUNT; k += 1) {
      const m = P2_MOVES[k];
      for (let to = 0; to < 4; to += 1) tmp[to] = ep4[M_EP[m * 12 + 8 + to] - 8];
      SP2_MOVE[c * P2_COUNT + k] = permIndexOf(tmp, 4);
    }
  }
}

/* ---------------------------------------------------------------- pruning tables */

const PR_TW_SL = new Uint8Array(N_TWIST * N_SLICE);
const PR_FL_SL = new Uint8Array(N_FLIP * N_SLICE);
const PR_CP_SP = new Uint8Array(N_PERM8 * N_PERM4);
const PR_EP_SP = new Uint8Array(N_PERM8 * N_PERM4);

function breadthFirst(table, sizeA, sizeB, moveA, moveB, nMove, startA, startB) {
  table.fill(255);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0;
  let tail = 0;
  const root = startA * sizeB + startB;
  table[root] = 0;
  queue[tail] = root;
  tail += 1;
  while (head < tail) {
    const cur = queue[head];
    head += 1;
    const a = (cur / sizeB) | 0;
    const b = cur - a * sizeB;
    const d = table[cur] + 1;
    for (let m = 0; m < nMove; m += 1) {
      const na = moveA[a * nMove + m];
      const nb = moveB[b * nMove + m];
      const next = na * sizeB + nb;
      if (table[next] === 255) {
        table[next] = d;
        queue[tail] = next;
        tail += 1;
      }
    }
  }
}

/* ---------------------------------------------------------------- the search */

// Phase one walks every depth from the orientation/slice lower bound up to twelve, in order; at
// each phase-one leaf the edges are rebuilt and phase two is searched from its own lower bound
// up, each leaf capped so no single one can eat the budget. A solution shortens the bound at
// once, so later leaves are searched only for answers shorter than the best already in hand.

const PER_LEAF_NODES = 1000000;
const PHASE_TWO_MAX = 16;
const PHASE_ONE_MAX = 12;

let budget = 0;
let leafLeft = 0;
let nodesUsed = 0;
let found = null;
let bestLen = 99;
let rootEp = new Uint8Array(12);
const path = new Uint8Array(20);
const sol2 = new Uint8Array(20);
const epA = new Uint8Array(12);
const tmpEp = new Uint8Array(12);
const perms = new Array(8);

function dfs2(cp, ep8, sp, depth, lastFace, len) {
  if (budget <= 0 || leafLeft <= 0) return false;
  budget -= 1;
  nodesUsed += 1;
  leafLeft -= 1;
  if (depth === 0) return cp === 0 && ep8 === 0 && sp === 0;
  if (PR_CP_SP[cp * N_PERM4 + sp] > depth) return false;
  if (PR_EP_SP[ep8 * N_PERM4 + sp] > depth) return false;
  for (let k = 0; k < P2_COUNT; k += 1) {
    const m = P2_MOVES[k];
    const face = (m / 3) | 0;
    if (face === lastFace || face === lastFace - 3) continue;
    sol2[len] = m;
    if (dfs2(CP2_MOVE[cp * P2_COUNT + k], EP2_MOVE[ep8 * P2_COUNT + k], SP2_MOVE[sp * P2_COUNT + k], depth - 1, face, len + 1)) return true;
    if (budget <= 0 || leafLeft <= 0) return false;
  }
  return false;
}

/** One phase-one leaf: rebuild its edges, then finish it in phase two. */
function tryLeaf(cpIdx, d1, lastFace) {
  epA.set(rootEp);
  for (let i = 0; i < d1; i += 1) {
    const base = path[i] * 12;
    for (let to = 0; to < 12; to += 1) tmpEp[to] = epA[M_EP[base + to]];
    epA.set(tmpEp);
  }
  for (let i = 0; i < 8; i += 1) perms[i] = epA[i];
  const ep8 = permIndexOf(perms, 8);
  for (let i = 0; i < 4; i += 1) perms[i] = epA[8 + i] - 8;
  const sp = permIndexOf(perms, 4);
  const low = Math.max(PR_CP_SP[cpIdx * N_PERM4 + sp], PR_EP_SP[ep8 * N_PERM4 + sp]);
  const high = Math.min(PHASE_TWO_MAX, bestLen - 1 - d1);
  for (let d2 = low; d2 <= high; d2 += 1) {
    leafLeft = PER_LEAF_NODES;
    if (!dfs2(cpIdx, ep8, sp, d2, lastFace, 0)) {
      if (budget <= 0) return;
      continue;
    }
    const total = d1 + d2;
    const out = new Uint8Array(total);
    out.set(path.subarray(0, d1), 0);
    out.set(sol2.subarray(0, d2), d1);
    found = out;
    bestLen = total;
    return;
  }
}

function dfs1(t, f, s, depth, lastFace, len, cpIdx) {
  if (budget <= 0) return;
  budget -= 1;
  nodesUsed += 1;
  if (PR_TW_SL[t * N_SLICE + s] > depth) return;
  if (PR_FL_SL[f * N_SLICE + s] > depth) return;
  if (depth === 0) {
    tryLeaf(cpIdx, len, lastFace);
    return;
  }
  for (let m = 0; m < MOVES; m += 1) {
    const face = (m / 3) | 0;
    if (face === lastFace || face === lastFace - 3) continue;
    path[len] = m;
    dfs1(TW_MOVE[t * MOVES + m], FL_MOVE[f * MOVES + m], SL_MOVE[s * MOVES + m], depth - 1, face, len + 1, CP_MOVE[cpIdx * MOVES + m]);
    if (budget <= 0) return;
  }
}

/** The cube's inverse: the state whose solution, reversed and inverted, solves this one. */
function invertCube(cube) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i += 1) {
    cp[cube.cp[i]] = i;
    co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i += 1) {
    ep[cube.ep[i]] = i;
    eo[cube.ep[i]] = cube.eo[i];
  }
  return { cp, co, ep, eo };
}

/** The moves that solve the cube, from the moves that solve its inverse. */
function invertMoves(moves) {
  const out = new Uint8Array(moves.length);
  for (let i = 0; i < moves.length; i += 1) {
    const m = moves[moves.length - 1 - i];
    const face = (m / 3) | 0;
    const power = m % 3;
    out[i] = face * 3 + (power === 0 ? 2 : power === 2 ? 0 : 1);
  }
  return out;
}

/** The shortest solution this node budget reaches, or null when it reaches none. */
function solve(cube, nodes) {
  const twist = twistOf(cube.co);
  const flip = flipOf(cube.eo);
  const slice = sliceOf(cube.ep);
  const cpIdx = permIndexOf(cube.cp, 8);
  rootEp = new Uint8Array(cube.ep);
  found = null;
  bestLen = 99;
  budget = nodes;
  nodesUsed = 0;
  const low = Math.max(PR_TW_SL[twist * N_SLICE + slice], PR_FL_SL[flip * N_SLICE + slice]);
  for (let d1 = low; d1 <= PHASE_ONE_MAX; d1 += 1) {
    if (d1 >= bestLen) break;
    dfs1(twist, flip, slice, d1, -1, 0, cpIdx);
    if (budget <= 0) break;
    if (found !== null && d1 >= bestLen - 2) break;
  }
  return found;
}

/* ---------------------------------------------------------------- the program */

// The budgets are counted in search nodes, never seconds: the same work on a slower machine
// answers the same moves. One first pass answers every cube; what is left goes to the longest
// answers first, since only a shorter answer raises a cube's points.
const FIRST_PASS_NODES = 5000000;
const EXTRA_NODES = 15000000;
const TOTAL_NOCAP = 0;
const TOTAL_NODES_CAP = 170000000;
const SINGLE_CUBE_CAP = 120000000;

const MOVE_NAMES = (m) => FACE_ORDER[(m / 3) | 0] + ['', '2', "'"][m % 3];

function main() {
  buildMoveTables();
  breadthFirst(PR_TW_SL, N_TWIST, N_SLICE, TW_MOVE, SL_MOVE, MOVES, 0, GOAL_SLICE);
  breadthFirst(PR_FL_SL, N_FLIP, N_SLICE, FL_MOVE, SL_MOVE, MOVES, 0, GOAL_SLICE);
  breadthFirst(PR_CP_SP, N_PERM8, N_PERM4, CP2_MOVE, SP2_MOVE, P2_COUNT, 0, 0);
  breadthFirst(PR_EP_SP, N_PERM8, N_PERM4, EP2_MOVE, SP2_MOVE, P2_COUNT, 0, 0);

  const ids = readdirSync(INPUT).sort();
  const cubes = [];
  for (const id of ids) {
    let text;
    try {
      text = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8');
    } catch {
      continue; // the set holds instances only; anything else in /input is not one
    }
    const cube = fromFacelets(text);
    // A facelet string that names no cube cannot be answered; it leaves the other instances alone.
    const empty = new Uint8Array(0);
    if (cube === null) {
      cubes.push({ id, cube: null, moves: empty, len: 0, used: 0 });
      continue;
    }
    const solved = cube.cp.every((v, i) => v === i) && cube.co.every((v) => v === 0)
      && cube.ep.every((v, i) => v === i) && cube.eo.every((v) => v === 0);
    cubes.push({ id, cube, moves: solved ? empty : null, len: solved ? 0 : 99, used: 0 });
  }

  let spent = 0;
  for (const c of cubes) {
    if (c.len === 0 || c.cube === null) continue;
    const inverse = invertCube(c.cube);
    const a = solve(c.cube, FIRST_PASS_NODES);
    const usedA = nodesUsed;
    const b = solve(inverse, FIRST_PASS_NODES);
    const usedB = nodesUsed;
    c.used = usedA + usedB;
    spent += c.used;
    let best = a;
    if (b !== null) {
      const flipped = invertMoves(b);
      if (best === null || flipped.length < best.length) best = flipped;
    }
    if (best !== null) {
      c.moves = best;
      c.len = best.length;
    }
  }

  while (spent < TOTAL_NODES_CAP) {
    let worst = null;
    for (const c of cubes) if (c.len > 0 && (worst === null || c.len > worst.len)) worst = c;
    if (worst === null) break;
    const grant = Math.min(EXTRA_NODES, SINGLE_CUBE_CAP - worst.used, TOTAL_NODES_CAP - spent);
    if (grant <= 0) break;
    const before = worst.len;
    const half = Math.max(1, (worst.used + grant) >> 1);
    const a = solve(worst.cube, half);
    const usedA = nodesUsed;
    const b = solve(invertCube(worst.cube), half);
    const usedB = nodesUsed;
    spent += usedA + usedB;
    worst.used += usedA + usedB;
    let best = a;
    if (b !== null) {
      const flipped = invertMoves(b);
      if (best === null || flipped.length < best.length) best = flipped;
    }
    if (best !== null && best.length < before) {
      worst.moves = best;
      worst.len = best.length;
    }
  }

  // An answer must exist: any cube this set holds has a two-phase answer inside this budget, so a
  // cube still unanswered gets one last, larger search rather than an empty file.
  for (const c of cubes) {
    if (c.len !== 99 || c.cube === null) continue;
    const moves = solve(c.cube, 120000000);
    if (moves !== null) {
      c.moves = moves;
      c.len = moves.length;
    }
  }

  for (const c of cubes) {
    mkdirSync(join(OUTPUT, c.id), { recursive: true });
    const text = c.moves === null ? '' : Array.from(c.moves, MOVE_NAMES).join(' ');
    writeFileSync(join(OUTPUT, c.id, 'solution.txt'), text + '\n');
  }
}

main();
