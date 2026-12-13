/* ==========================================================================
   kociemba.js — Fast Two-Phase Domino Reduction Solver (Fewest Moves / FMC)
   Phase 1 (G0 -> G1): Orient all 8 corners & 12 edges + place E-slice edges
   Phase 2 (G1 -> Solved): Solve in <U, D, R2, L2, F2, B2>
   Builds compact pruning tables lazily on first use (~80ms once), then solves
   any scramble to ~21–24 moves in ~5–20ms.
   ========================================================================== */

import { Cube, ALL_OUTER_MOVES, FACE_CONFIG, invertMoves, simplifyMoves } from './cube-core.js';

const P1_MOVES = ALL_OUTER_MOVES; // 18 outer moves
const P2_MOVES = ['U', 'U2', "U'", 'D', 'D2', "D'", 'R2', 'L2', 'F2', 'B2']; // 10 G1 moves
const P2_TO_P1 = P2_MOVES.map((m) => P1_MOVES.indexOf(m));

const P1_META = P1_MOVES.map((m) => ({
  m,
  face: m[0],
  axis: FACE_CONFIG[m[0]].axis,
  layer: FACE_CONFIG[m[0]].layer,
}));

const P2_META = P2_MOVES.map((m) => ({
  m,
  face: m[0],
  axis: FACE_CONFIG[m[0]].axis,
  layer: FACE_CONFIG[m[0]].layer,
}));

// Binomial coefficients C(n, k) for slice coordinate (0..494)
const BINOM = Array.from({ length: 13 }, () => new Int32Array(5));
for (let n = 0; n <= 12; n++) {
  BINOM[n][0] = 1;
  for (let k = 1; k <= Math.min(n, 4); k++) {
    BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}

// ---------------------------------------------------------------------------
// Coordinate Encoders / Decoders
// ---------------------------------------------------------------------------
export function getTwist(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}

function setTwist(co, twist) {
  let parity = 0;
  let v = twist;
  for (let i = 6; i >= 0; i--) {
    const r = v % 3;
    co[i] = r;
    parity += r;
    v = (v - r) / 3;
  }
  co[7] = (3 - (parity % 3)) % 3;
}

export function getFlip(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = (v << 1) | eo[i];
  return v;
}

function setFlip(eo, flip) {
  let parity = 0;
  let v = flip;
  for (let i = 10; i >= 0; i--) {
    const bit = v & 1;
    eo[i] = bit;
    parity ^= bit;
    v >>= 1;
  }
  eo[11] = parity;
}

// Slice coordinate: 0 when edges {8,9,10,11} occupy slots {8,9,10,11}
export function getSlice(ep) {
  // Combinatorial number system over positions 11..0 where ep[i] >= 8
  // Map solved {8,9,10,11} -> 0 by inverting (494 - comb)
  let s = 0;
  let k = 4;
  for (let i = 11; i >= 0 && k > 0; i--) {
    if (ep[i] >= 8) {
      s += BINOM[i][k];
      k--;
    }
  }
  return 494 - s;
}

function setSlice(ep, sliceCoord) {
  let rem = 494 - sliceCoord;
  let k = 4;
  let nonSlice = 0;
  let inSlice = 8;
  for (let i = 11; i >= 0; i--) {
    if (k > 0 && rem >= BINOM[i][k]) {
      rem -= BINOM[i][k];
      ep[i] = inSlice++;
      k--;
    } else {
      ep[i] = nonSlice++;
    }
  }
}

// Lehmer code for permutation of length N (0..N!-1), 0 = identity
function permToIndex(arr, offset, len) {
  let idx = 0;
  for (let i = 0; i < len; i++) {
    let smaller = 0;
    const vi = arr[offset + i];
    for (let j = i + 1; j < len; j++) {
      if (arr[offset + j] < vi) smaller++;
    }
    idx = idx * (len - i) + smaller;
  }
  return idx;
}

function indexToPerm(arr, offset, len, idx, baseVal = 0) {
  const digits = new Int8Array(len);
  let v = idx;
  for (let i = len - 1; i >= 0; i--) {
    const f = len - i;
    digits[i] = v % f;
    v = (v - digits[i]) / f;
  }
  const pool = [];
  for (let i = 0; i < len; i++) pool.push(baseVal + i);
  for (let i = 0; i < len; i++) {
    arr[offset + i] = pool.splice(digits[i], 1)[0];
  }
}

export function getCP(cp) {
  return permToIndex(cp, 0, 8);
}

export function getUDEP(ep) {
  return permToIndex(ep, 0, 8);
}

export function getESlicePerm(ep) {
  return permToIndex(ep, 8, 4);
}

// ---------------------------------------------------------------------------
// Lazy Table Initialization (Built Once)
// ---------------------------------------------------------------------------
let initialized = false;
let twistMove, flipMove, sliceMove;
let cpMove, udEpMove, eSliceMove;
let prunSliceTwist, prunSliceFlip;
let prunESliceCP, prunESliceUDEP;

function buildPruning2D(nA, nB, moveA, moveB, numMoves) {
  const total = nA * nB;
  const table = new Int8Array(total);
  table.fill(-1);
  table[0] = 0;

  // Compact BFS queue (typed array avoids GC!)
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;

  while (head < tail) {
    const cur = queue[head++];
    const dist = table[cur];
    const nextDist = dist + 1;
    const b = cur % nB;
    const a = (cur - b) / nB;
    const baseA = a * numMoves;
    const baseB = b * numMoves;

    for (let m = 0; m < numMoves; m++) {
      const na = moveA[baseA + m];
      const nb = moveB[baseB + m];
      const next = na * nB + nb;
      if (table[next] === -1) {
        table[next] = nextDist;
        queue[tail++] = next;
      }
    }
  }
  return table;
}

export function initKociembaTables() {
  if (initialized) return;
  initialized = true;

  const tmp = new Cube();

  // Phase 1 move tables
  twistMove = new Uint16Array(2187 * 18);
  for (let i = 0; i < 2187; i++) {
    setTwist(tmp.co, i);
    for (let m = 0; m < 18; m++) {
      const nxt = tmp.clone().applyMove(P1_MOVES[m]);
      twistMove[i * 18 + m] = getTwist(nxt.co);
    }
  }

  flipMove = new Uint16Array(2048 * 18);
  for (let i = 0; i < 2048; i++) {
    setFlip(tmp.eo, i);
    for (let m = 0; m < 18; m++) {
      const nxt = tmp.clone().applyMove(P1_MOVES[m]);
      flipMove[i * 18 + m] = getFlip(nxt.eo);
    }
  }

  sliceMove = new Uint16Array(495 * 18);
  for (let i = 0; i < 495; i++) {
    setSlice(tmp.ep, i);
    for (let m = 0; m < 18; m++) {
      const nxt = tmp.clone().applyMove(P1_MOVES[m]);
      sliceMove[i * 18 + m] = getSlice(nxt.ep);
    }
  }

  // Phase 2 move tables (only 10 G1 moves — zero-allocation direct permutation apply!)
  const p2Tables = P2_MOVES.map((m) => {
    const c = new Cube().applyMove(m);
    return { cp: c.cp, ep: c.ep };
  });
  const src8 = new Int8Array(8);
  const dst8 = new Int8Array(8);

  cpMove = new Uint16Array(40320 * 10);
  for (let i = 0; i < 40320; i++) {
    indexToPerm(src8, 0, 8, i, 0);
    const base = i * 10;
    for (let m = 0; m < 10; m++) {
      const mcp = p2Tables[m].cp;
      for (let k = 0; k < 8; k++) dst8[k] = src8[mcp[k]];
      cpMove[base + m] = permToIndex(dst8, 0, 8);
    }
  }

  udEpMove = new Uint16Array(40320 * 10);
  for (let i = 0; i < 40320; i++) {
    indexToPerm(src8, 0, 8, i, 0);
    const base = i * 10;
    for (let m = 0; m < 10; m++) {
      const mep = p2Tables[m].ep;
      for (let k = 0; k < 8; k++) dst8[k] = src8[mep[k]];
      udEpMove[base + m] = permToIndex(dst8, 0, 8);
    }
  }

  eSliceMove = new Uint8Array(24 * 10);
  for (let i = 0; i < 24; i++) {
    indexToPerm(tmp.ep, 8, 4, i, 8);
    for (let m = 0; m < 10; m++) {
      const nxt = tmp.clone().applyMove(P2_MOVES[m]);
      eSliceMove[i * 10 + m] = getESlicePerm(nxt.ep);
    }
  }

  // Pruning tables
  prunSliceTwist = buildPruning2D(495, 2187, sliceMove, twistMove, 18);
  prunSliceFlip = buildPruning2D(495, 2048, sliceMove, flipMove, 18);
  prunESliceCP = buildPruning2D(24, 40320, eSliceMove, cpMove, 10);
  prunESliceUDEP = buildPruning2D(24, 40320, eSliceMove, udEpMove, 10);
}

// ---------------------------------------------------------------------------
// Two-Phase Search (Returns { phase1Moves, phase2Moves, moves })
// ---------------------------------------------------------------------------
function solvePhase2(startCP, startUDEP, startESlice, maxDepth, lastP1Face, lastP1Axis, lastP1Layer) {
  const path = [];

  function dfs2(cp, udep, es, depth, lastFace, lastAxis, lastLayer) {
    const h1 = prunESliceCP[es * 40320 + cp];
    const h2 = prunESliceUDEP[es * 40320 + udep];
    const h = h1 > h2 ? h1 : h2;
    if (h > depth) return false;
    if (depth === 0) return cp === 0 && udep === 0 && es === 0;

    const cpBase = cp * 10;
    const epBase = udep * 10;
    const esBase = es * 10;

    for (let m = 0; m < 10; m++) {
      const mm = P2_META[m];
      if (mm.face === lastFace) continue;
      if (mm.axis === lastAxis && mm.layer < lastLayer) continue;

      path.push(mm.m);
      if (
        dfs2(
          cpMove[cpBase + m],
          udEpMove[epBase + m],
          eSliceMove[esBase + m],
          depth - 1,
          mm.face,
          mm.axis,
          mm.layer
        )
      ) {
        return true;
      }
      path.pop();
    }
    return false;
  }

  const h0 = Math.max(
    prunESliceCP[startESlice * 40320 + startCP],
    prunESliceUDEP[startESlice * 40320 + startUDEP]
  );
  for (let d = h0; d <= maxDepth; d++) {
    path.length = 0;
    if (dfs2(startCP, startUDEP, startESlice, d, lastP1Face, lastP1Axis, lastP1Layer)) {
      return [...path];
    }
  }
  return null;
}

export function solveKociemba(startCube, options = {}) {
  const { targetLength = 22, timeBudgetMs = 28, maxTotalLength = 28 } = options;
  initKociembaTables();

  if (startCube.isSolved()) {
    return { phase1Moves: [], phase2Moves: [], moves: [] };
  }

  const startTwist = getTwist(startCube.co);
  const startFlip = getFlip(startCube.eo);
  const startSlice = getSlice(startCube.ep);

  const startTime = Date.now();
  let best = null;
  let bestLen = maxTotalLength + 1;
  const p1Path = [];
  let timedOut = false;

  // Check if already in G1
  if (startTwist === 0 && startFlip === 0 && startSlice === 0) {
    const p2 = solvePhase2(
      getCP(startCube.cp),
      getUDEP(startCube.ep),
      getESlicePerm(startCube.ep),
      18,
      '',
      '',
      99
    );
    if (p2) return { phase1Moves: [], phase2Moves: p2, moves: p2 };
  }

  function dfs1(twist, flip, slice, depth, lastFace, lastAxis, lastLayer) {
    if (timedOut) return false;

    const h1 = prunSliceTwist[slice * 2187 + twist];
    const h2 = prunSliceFlip[slice * 2048 + flip];
    const h = h1 > h2 ? h1 : h2;
    if (h > depth) return false;

    if (depth === 0) {
      if (twist !== 0 || flip !== 0 || slice !== 0) return false;

      // Apply p1Path to startCube to obtain Phase 2 coordinates
      const g1Cube = startCube.clone().applyMoves(p1Path);
      const maxP2 = Math.min(18, bestLen - 1 - p1Path.length);
      if (maxP2 < 0) return false;

      const p2 = solvePhase2(
        getCP(g1Cube.cp),
        getUDEP(g1Cube.ep),
        getESlicePerm(g1Cube.ep),
        maxP2,
        lastFace,
        lastAxis,
        lastLayer
      );

      if (p2) {
        const totalLen = p1Path.length + p2.length;
        if (totalLen < bestLen) {
          bestLen = totalLen;
          best = {
            phase1Moves: [...p1Path],
            phase2Moves: p2,
            moves: [...p1Path, ...p2],
          };
          if (bestLen <= targetLength) return true;
        }
      }
      if (best && Date.now() - startTime > timeBudgetMs) {
        timedOut = true;
        return true;
      }
      return false;
    }

    const tBase = twist * 18;
    const fBase = flip * 18;
    const sBase = slice * 18;

    for (let m = 0; m < 18; m++) {
      const mm = P1_META[m];
      if (mm.face === lastFace) continue;
      if (mm.axis === lastAxis && mm.layer < lastLayer) continue;

      // In Phase 1, avoid ending on a pure G1 move if depth === 1 (redundant with Phase 2)
      if (depth === 1 && P2_TO_P1.includes(m)) continue;

      p1Path.push(mm.m);
      if (
        dfs1(
          twistMove[tBase + m],
          flipMove[fBase + m],
          sliceMove[sBase + m],
          depth - 1,
          mm.face,
          mm.axis,
          mm.layer
        )
      ) {
        return true;
      }
      p1Path.pop();
    }
    return false;
  }

  const h0 = Math.max(
    prunSliceTwist[startSlice * 2187 + startTwist],
    prunSliceFlip[startSlice * 2048 + startFlip]
  );

  for (let d = h0; d <= 12; d++) {
    if (best && d >= bestLen) break;
    p1Path.length = 0;
    if (dfs1(startTwist, startFlip, startSlice, d, '', '', 99)) {
      if (best) break;
    }
    if (best && Date.now() - startTime > timeBudgetMs) break;
  }

  if (!best) {
    throw new Error('Kociemba failed to find solution within depth limit');
  }
  return best;
}

// ---------------------------------------------------------------------------
// True Uniform Random-State Scramble Generator (crypto.getRandomValues + Kociemba Inverse)
// Uniformly samples all 43,252,003,274,489,856,000 legal 3x3x3 states with zero modulo bias.
// ---------------------------------------------------------------------------
function cryptoRandInt(maxExclusive) {
  const range = 0x100000000;
  const limit = range - (range % maxExclusive);
  const buf = new Uint32Array(1);
  let x;
  do {
    globalThis.crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % maxExclusive;
}

function permParity(arr) {
  let inv = 0;
  for (let i = 0; i < arr.length; i++) {
    for (let j = i + 1; j < arr.length; j++) {
      if (arr[i] > arr[j]) inv++;
    }
  }
  return inv & 1;
}

export function hashCubeState(cube) {
  return `${cube.cp.join('')}|${cube.co.join('')}|${cube.ep.join(',')}|${cube.eo.join('')}`;
}

export function generateRandomLegalCube() {
  const c = new Cube();

  // 1. Uniform random corner permutation (8!) via Fisher-Yates + crypto.getRandomValues
  const cp = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = cp.length - 1; i > 0; i--) {
    const j = cryptoRandInt(i + 1);
    const tmp = cp[i];
    cp[i] = cp[j];
    cp[j] = tmp;
  }

  // 2. Uniform random edge permutation (12!/2) with parity strictly matching cp
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let i = ep.length - 1; i > 0; i--) {
    const j = cryptoRandInt(i + 1);
    const tmp = ep[i];
    ep[i] = ep[j];
    ep[j] = tmp;
  }
  if (permParity(cp) !== permParity(ep)) {
    const tmp = ep[0];
    ep[0] = ep[1];
    ep[1] = tmp;
  }

  // 3. Uniform random corner orientations (3^7 valid states, sum mod 3 === 0)
  let coSum = 0;
  for (let i = 0; i < 7; i++) {
    const o = cryptoRandInt(3);
    c.co[i] = o;
    coSum += o;
  }
  c.co[7] = (3 - (coSum % 3)) % 3;

  // 4. Uniform random edge orientations (2^11 valid states, sum mod 2 === 0)
  let eoSum = 0;
  for (let i = 0; i < 11; i++) {
    const o = cryptoRandInt(2);
    c.eo[i] = o;
    eoSum += o;
  }
  c.eo[11] = eoSum & 1;

  c.cp.set(cp);
  c.ep.set(ep);
  return c;
}

export function generateRandomStateScramble(recentHashes = null) {
  const recentSet = recentHashes instanceof Set ? recentHashes : new Set(recentHashes || []);
  let targetCube = null;
  let stateHash = '';

  for (let attempt = 0; attempt < 32; attempt++) {
    const cand = generateRandomLegalCube();
    if (cand.isSolved()) continue;
    const h = hashCubeState(cand);
    if (recentSet.has(h)) continue;
    targetCube = cand;
    stateHash = h;
    break;
  }

  if (!targetCube) {
    targetCube = generateRandomLegalCube();
    stateHash = hashCubeState(targetCube);
  }

  // Inverse of a Kociemba Two-Phase solution produces the exact random legal state in ~18–21 moves
  const { moves: sol } = solveKociemba(targetCube, {
    targetLength: 20,
    timeBudgetMs: 45,
    maxTotalLength: 24,
  });
  const scramble = simplifyMoves(invertMoves(sol));

  // Verify exact state match from solved
  const verify = new Cube().applyMoves(scramble);
  if (hashCubeState(verify) !== stateHash) {
    throw new Error('Random-state scramble verification mismatch');
  }

  return { scramble, stateHash };
}
