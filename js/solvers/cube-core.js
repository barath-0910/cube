/* ==========================================================================
   cube-core.js — Exact 3D-Aligned Rubik's Cube State & Search Primitives
   Matches Three.js coordinates 1:1:
     +X = R (Blue),  -X = L (Green)
     +Y = U (White), -Y = D (Yellow)
     +Z = F (Red),   -Z = B (Orange)
   Supports all 18 outer-face moves (R/L/U/D/F/B + ', 2) plus M-slice (M, M', M2).
   ========================================================================== */

export const FACE_CONFIG = {
  R: { axis: 'x', layer:  1, cwSign: -1, name: 'Right' },
  L: { axis: 'x', layer: -1, cwSign:  1, name: 'Left' },
  U: { axis: 'y', layer:  1, cwSign: -1, name: 'Up' },
  D: { axis: 'y', layer: -1, cwSign:  1, name: 'Down' },
  F: { axis: 'z', layer:  1, cwSign: -1, name: 'Front' },
  B: { axis: 'z', layer: -1, cwSign:  1, name: 'Back' },
  M: { axis: 'x', layer:  0, cwSign:  1, name: 'Middle' },     // M turns same direction as L
  E: { axis: 'y', layer:  0, cwSign:  1, name: 'Equatorial' }, // E turns same direction as D
  S: { axis: 'z', layer:  0, cwSign: -1, name: 'Standing' },   // S turns same direction as F
};

export const BASE_FACES = ['R', 'L', 'U', 'D', 'F', 'B', 'M', 'E', 'S'];
export const OUTER_FACES = ['R', 'L', 'U', 'D', 'F', 'B'];

// 6 Centres (index 0..5): U, D, F, B, R, L
export const CENTRES = [
  { name: 'U', pos: [0,  1,  0], cubie: 'Cubie_0_1_0' },
  { name: 'D', pos: [0, -1,  0], cubie: 'Cubie_0_-1_0' },
  { name: 'F', pos: [0,  0,  1], cubie: 'Cubie_0_0_1' },
  { name: 'B', pos: [0,  0, -1], cubie: 'Cubie_0_0_-1' },
  { name: 'R', pos: [1,  0,  0], cubie: 'Cubie_1_0_0' },
  { name: 'L', pos: [-1, 0,  0], cubie: 'Cubie_-1_0_0' },
];

// 8 Corners (index 0..7): UFR, UFL, UBL, UBR, DFR, DFL, DBL, DBR
// Ordered normals [n0, n1, n2] where n0 is U/D and (n0 x n1) . n2 = -1 (CW looking from outside)
export const CORNERS = [
  { name: 'UFR', pos: [ 1,  1,  1], normals: [[0, 1, 0], [ 1, 0, 0], [0, 0,  1]], stickers: ['U', 'R', 'F'] }, // 0
  { name: 'UFL', pos: [-1,  1,  1], normals: [[0, 1, 0], [ 0, 0, 1], [-1, 0, 0]], stickers: ['U', 'F', 'L'] }, // 1
  { name: 'UBL', pos: [-1,  1, -1], normals: [[0, 1, 0], [-1, 0, 0], [0, 0, -1]], stickers: ['U', 'L', 'B'] }, // 2
  { name: 'UBR', pos: [ 1,  1, -1], normals: [[0, 1, 0], [ 0, 0,-1], [ 1, 0, 0]], stickers: ['U', 'B', 'R'] }, // 3
  { name: 'DFR', pos: [ 1, -1,  1], normals: [[0,-1, 0], [ 0, 0, 1], [ 1, 0, 0]], stickers: ['D', 'F', 'R'] }, // 4
  { name: 'DFL', pos: [-1, -1,  1], normals: [[0,-1, 0], [-1, 0, 0], [0, 0,  1]], stickers: ['D', 'L', 'F'] }, // 5
  { name: 'DBL', pos: [-1, -1, -1], normals: [[0,-1, 0], [ 0, 0,-1], [-1, 0, 0]], stickers: ['D', 'B', 'L'] }, // 6
  { name: 'DBR', pos: [ 1, -1, -1], normals: [[0,-1, 0], [ 1, 0, 0], [0, 0, -1]], stickers: ['D', 'R', 'B'] }, // 7
];

// 12 Edges (index 0..11):
// 0..3: U-layer (UF, UR, UB, UL)
// 4..7: D-layer (DF, DR, DB, DL)
// 8..11: E-slice (FR, FL, BL, BR)
// Primary normal e0 = U/D for 0..7, F/B for 8..11 -> matches Kociemba/ZZ/Petrus/Roux EO!
export const EDGES = [
  { name: 'UF', pos: [ 0,  1,  1], normals: [[0, 1, 0], [ 0, 0, 1]], stickers: ['U', 'F'] }, // 0
  { name: 'UR', pos: [ 1,  1,  0], normals: [[0, 1, 0], [ 1, 0, 0]], stickers: ['U', 'R'] }, // 1
  { name: 'UB', pos: [ 0,  1, -1], normals: [[0, 1, 0], [ 0, 0,-1]], stickers: ['U', 'B'] }, // 2
  { name: 'UL', pos: [-1,  1,  0], normals: [[0, 1, 0], [-1, 0, 0]], stickers: ['U', 'L'] }, // 3
  { name: 'DF', pos: [ 0, -1,  1], normals: [[0,-1, 0], [ 0, 0, 1]], stickers: ['D', 'F'] }, // 4
  { name: 'DR', pos: [ 1, -1,  0], normals: [[0,-1, 0], [ 1, 0, 0]], stickers: ['D', 'R'] }, // 5
  { name: 'DB', pos: [ 0, -1, -1], normals: [[0,-1, 0], [ 0, 0,-1]], stickers: ['D', 'B'] }, // 6
  { name: 'DL', pos: [-1, -1,  0], normals: [[0,-1, 0], [-1, 0, 0]], stickers: ['D', 'L'] }, // 7
  { name: 'FR', pos: [ 1,  0,  1], normals: [[0, 0, 1], [ 1, 0, 0]], stickers: ['F', 'R'] }, // 8
  { name: 'FL', pos: [-1,  0,  1], normals: [[0, 0, 1], [-1, 0, 0]], stickers: ['F', 'L'] }, // 9
  { name: 'BL', pos: [-1,  0, -1], normals: [[0, 0,-1], [-1, 0, 0]], stickers: ['B', 'L'] }, // 10
  { name: 'BR', pos: [ 1,  0, -1], normals: [[0, 0,-1], [ 1, 0, 0]], stickers: ['B', 'R'] }, // 11
];

export const CORNER_IDX = Object.fromEntries(CORNERS.map((c, i) => [c.name, i]));
export const EDGE_IDX = Object.fromEntries(EDGES.map((e, i) => [e.name, i]));

export function cubieNameFromPos(pos) {
  return `Cubie_${pos[0]}_${pos[1]}_${pos[2]}`;
}

// ---------------------------------------------------------------------------
// Exact 3D Rotation Math to Auto-Derive All Move Tables (Zero Permutation Typos!)
// ---------------------------------------------------------------------------
function rotVec90(v, axis, sign) {
  // Rotate v by sign * 90 deg around axis (right-hand rule: sin = sign, cos = 0)
  const [x, y, z] = v;
  if (axis === 'x') return [x, -sign * z, sign * y];
  if (axis === 'y') return [sign * z, y, -sign * x];
  return [-sign * y, sign * x, z];
}

function vecEq(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function buildQuarterMoveTable(face) {
  const { axis, layer, cwSign } = FACE_CONFIG[face];
  const axIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;

  const cp = new Int8Array(8);
  const co = new Int8Array(8);
  const ep = new Int8Array(12);
  const eo = new Int8Array(12);
  const ct = new Int8Array(6);

  // For each slot i, determine which source slot src moves INTO slot i (pull convention):
  // If piece at src moves to dst = rot(src), then new[dst] = old[src].
  // Equivalently: cp[dst] = src, co[dst] = delta.
  for (let src = 0; src < 8; src++) {
    const c = CORNERS[src];
    if (c.pos[axIdx] !== layer) {
      cp[src] = src;
      co[src] = 0;
    } else {
      const dstPos = rotVec90(c.pos, axis, cwSign);
      const dst = CORNERS.findIndex((k) => vecEq(k.pos, dstPos));
      const newN0 = rotVec90(c.normals[0], axis, cwSign);
      const delta = CORNERS[dst].normals.findIndex((n) => vecEq(n, newN0));
      cp[dst] = src;
      co[dst] = delta;
    }
  }

  for (let src = 0; src < 12; src++) {
    const e = EDGES[src];
    if (e.pos[axIdx] !== layer) {
      ep[src] = src;
      eo[src] = 0;
    } else {
      const dstPos = rotVec90(e.pos, axis, cwSign);
      const dst = EDGES.findIndex((k) => vecEq(k.pos, dstPos));
      const newE0 = rotVec90(e.normals[0], axis, cwSign);
      const delta = vecEq(EDGES[dst].normals[0], newE0) ? 0 : 1;
      ep[dst] = src;
      eo[dst] = delta;
    }
  }

  for (let src = 0; src < 6; src++) {
    const ctr = CENTRES[src];
    if (ctr.pos[axIdx] !== layer) {
      ct[src] = src;
    } else {
      const dstPos = rotVec90(ctr.pos, axis, cwSign);
      const dst = CENTRES.findIndex((k) => vecEq(k.pos, dstPos));
      ct[dst] = src;
    }
  }

  return { cp, co, ep, eo, ct };
}

function composeMoveTables(a, b) {
  // Apply a, then apply b
  const cp = new Int8Array(8);
  const co = new Int8Array(8);
  const ep = new Int8Array(12);
  const eo = new Int8Array(12);
  const ct = new Int8Array(6);

  for (let i = 0; i < 8; i++) {
    const mid = b.cp[i];
    cp[i] = a.cp[mid];
    co[i] = (a.co[mid] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const mid = b.ep[i];
    ep[i] = a.ep[mid];
    eo[i] = (a.eo[mid] + b.eo[i]) & 1;
  }
  for (let i = 0; i < 6; i++) {
    ct[i] = a.ct[b.ct[i]];
  }
  return { cp, co, ep, eo, ct };
}

// Build all 21 move tables (18 outer + 3 M-slice)
export const MOVE_TABLES = {};
export const ALL_OUTER_MOVES = [];
export const ALL_MOVES = [];

for (const face of BASE_FACES) {
  const m1 = buildQuarterMoveTable(face);
  const m2 = composeMoveTables(m1, m1);
  const m3 = composeMoveTables(m2, m1);
  MOVE_TABLES[face] = m1;
  MOVE_TABLES[`${face}2`] = m2;
  MOVE_TABLES[`${face}'`] = m3;

  const triplet = [face, `${face}2`, `${face}'`];
  ALL_MOVES.push(...triplet);
  if (face !== 'M' && face !== 'E' && face !== 'S') ALL_OUTER_MOVES.push(...triplet);
}

// ---------------------------------------------------------------------------
// Fast Cube Class
// ---------------------------------------------------------------------------
export class Cube {
  constructor() {
    this.cp = new Int8Array([0, 1, 2, 3, 4, 5, 6, 7]);
    this.co = new Int8Array(8);
    this.ep = new Int8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    this.eo = new Int8Array(12);
    this.ct = new Int8Array([0, 1, 2, 3, 4, 5]);
  }

  clone() {
    const c = new Cube();
    c.cp.set(this.cp);
    c.co.set(this.co);
    c.ep.set(this.ep);
    c.eo.set(this.eo);
    c.ct.set(this.ct);
    return c;
  }

  applyMove(notation) {
    const t = MOVE_TABLES[notation];
    if (!t) throw new Error(`Unknown move: ${notation}`);
    const ncp = new Int8Array(8);
    const nco = new Int8Array(8);
    const nep = new Int8Array(12);
    const neo = new Int8Array(12);
    const nct = new Int8Array(6);

    for (let i = 0; i < 8; i++) {
      const s = t.cp[i];
      ncp[i] = this.cp[s];
      nco[i] = (this.co[s] + t.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      const s = t.ep[i];
      nep[i] = this.ep[s];
      neo[i] = (this.eo[s] + t.eo[i]) & 1;
    }
    for (let i = 0; i < 6; i++) {
      nct[i] = this.ct[t.ct[i]];
    }

    this.cp = ncp;
    this.co = nco;
    this.ep = nep;
    this.eo = neo;
    this.ct = nct;
    return this;
  }

  applyMoves(moves) {
    const list = typeof moves === 'string' ? moves.trim().split(/\s+/).filter(Boolean) : moves;
    for (const m of list) this.applyMove(m);
    return this;
  }

  isSolved() {
    for (let i = 0; i < 6; i++) if (this.ct[i] !== i) return false;
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  isCornerSolved(i) {
    return this.cp[i] === i && this.co[i] === 0;
  }

  isEdgeSolved(i) {
    return this.ep[i] === i && this.eo[i] === 0;
  }

  // Return the sticker colour ('U','D','F','B','R','L') currently at corner slot `slot`, face offset `ori` (0..2)
  getCornerSticker(slot, ori) {
    const piece = this.cp[slot];
    const pOri = this.co[slot];
    return CORNERS[piece].stickers[(ori - pOri + 3) % 3];
  }

  // Return the sticker colour currently at edge slot `slot`, offset `ori` (0..1)
  getEdgeSticker(slot, ori) {
    const piece = this.ep[slot];
    const pOri = this.eo[slot];
    return EDGES[piece].stickers[(ori ^ pOri)];
  }
}

// ---------------------------------------------------------------------------
// Move Utilities (Invert, Simplify, Random Scramble)
// ---------------------------------------------------------------------------
export function invertMove(m) {
  if (m.endsWith('2')) return m;
  if (m.endsWith("'")) return m.slice(0, -1);
  return `${m}'`;
}

export function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) out.push(invertMove(moves[i]));
  return out;
}

export function moveAmount(m) {
  if (m.endsWith('2')) return 2;
  if (m.endsWith("'")) return 3;
  return 1;
}

export function formatMove(face, amt) {
  const a = ((amt % 4) + 4) % 4;
  if (a === 0) return null;
  if (a === 1) return face;
  if (a === 2) return `${face}2`;
  return `${face}'`;
}

export function simplifyMoves(moves) {
  // Collapse consecutive same-face moves and commuting opposite-face moves (R/L, U/D, F/B)
  const stack = [];
  for (const m of moves) {
    if (!m) continue;
    const face = m[0];
    let amt = moveAmount(m);
    const axis = FACE_CONFIG[face].axis;

    // Look back over commuting same-axis faces (only outer opposite pairs, keep M separate for clarity)
    let merged = false;
    for (let i = stack.length - 1; i >= 0; i--) {
      const prev = stack[i];
      if (FACE_CONFIG[prev.face].axis !== axis) break;
      if (prev.face === face) {
        const nextAmt = (prev.amt + amt) % 4;
        if (nextAmt === 0) {
          stack.splice(i, 1);
        } else {
          prev.amt = nextAmt;
        }
        merged = true;
        break;
      }
      // Don't commute across M if keeping slice clarity, though M commutes with R/L!
    }
    if (!merged) {
      stack.push({ face, amt });
    }
  }
  return stack.map((s) => formatMove(s.face, s.amt)).filter(Boolean);
}

export function generateRandomScramble(length = 20, rng = Math.random) {
  const mods = ['', "'", '2'];
  const seq = [];
  let prevFace = '';
  let prevPrevFace = '';

  for (let i = 0; i < length; i++) {
    const candidates = OUTER_FACES.filter((f) => {
      if (f === prevFace) return false;
      if (
        prevFace &&
        prevPrevFace &&
        FACE_CONFIG[f].axis === FACE_CONFIG[prevFace].axis &&
        f === prevPrevFace
      ) {
        return false;
      }
      return true;
    });
    const face = candidates[Math.floor(rng() * candidates.length)];
    const mod = mods[Math.floor(rng() * mods.length)];
    seq.push(`${face}${mod}`);
    prevPrevFace = prevFace;
    prevFace = face;
  }
  return seq;
}

// ---------------------------------------------------------------------------
// Fast Generic BFS / IDDFS Helper for Small Sub-Goals
// ---------------------------------------------------------------------------
export function searchMoves(startCube, goalFn, allowedMoves, maxDepth, keyFn = null) {
  if (goalFn(startCube)) return [];

  // Precompute move axis/face pruning info
  const moveMeta = allowedMoves.map((m) => ({
    m,
    face: m[0],
    axis: FACE_CONFIG[m[0]].axis,
    layer: FACE_CONFIG[m[0]].layer,
  }));

  // Use BFS with state deduplication when keyFn is provided (fast for depth <= 7)
  if (keyFn) {
    const visited = new Set();
    visited.add(keyFn(startCube));
    let frontier = [{ cube: startCube, path: [], lastFace: '', lastAxis: '', lastLayer: 99 }];

    for (let depth = 1; depth <= maxDepth; depth++) {
      const nextFrontier = [];
      for (const node of frontier) {
        for (const mm of moveMeta) {
          if (mm.face === node.lastFace) continue;
          // Canonical order for commuting opposite faces on same axis
          if (mm.axis === node.lastAxis && mm.layer < node.lastLayer) continue;

          const nextCube = node.cube.clone().applyMove(mm.m);
          const nextPath = [...node.path, mm.m];
          if (goalFn(nextCube)) return nextPath;

          if (depth < maxDepth) {
            const k = keyFn(nextCube);
            if (!visited.has(k)) {
              visited.add(k);
              nextFrontier.push({
                cube: nextCube,
                path: nextPath,
                lastFace: mm.face,
                lastAxis: mm.axis,
                lastLayer: mm.layer,
              });
            }
          }
        }
      }
      frontier = nextFrontier;
      if (frontier.length === 0) break;
    }
    return null;
  }

  // Fallback IDDFS without visited set (for very tiny depths <= 5)
  const path = [];
  function dfs(cube, depth, lastFace, lastAxis, lastLayer) {
    if (depth === 0) return goalFn(cube);
    for (const mm of moveMeta) {
      if (mm.face === lastFace) continue;
      if (mm.axis === lastAxis && mm.layer < lastLayer) continue;
      const next = cube.clone().applyMove(mm.m);
      path.push(mm.m);
      if (dfs(next, depth - 1, mm.face, mm.axis, mm.layer)) return true;
      path.pop();
    }
    return false;
  }

  for (let d = 1; d <= maxDepth; d++) {
    path.length = 0;
    if (dfs(startCube, d, '', '', 99)) return [...path];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Conjugate / Y-Rotation Helper (Rotate an algorithm by k*90° around Y)
// Looking from +Y (clockwise around Y: F -> L -> B -> R -> F, i.e. U-turn direction!)
// Let's verify: rotating F (+Z) by -90° around +Y gives (-1, 0, 0) = L!
// Rotating R (+X) by -90° around +Y gives (0, 0, +1) = F!
// So y (CW from U) maps: R->F, F->L, L->B, B->R (and inverse y' maps F->R, R->B, B->L, L->F)!
// ---------------------------------------------------------------------------
const Y_ROT_CW = { F: 'L', L: 'B', B: 'R', R: 'F', U: 'U', D: 'D' };
const Y_ROT_CCW = { F: 'R', R: 'B', B: 'L', L: 'F', U: 'U', D: 'D' };

export function rotateAlgY(alg, quarterTurnsCCW) {
  const list = typeof alg === 'string' ? alg.trim().split(/\s+/).filter(Boolean) : alg;
  const k = ((quarterTurnsCCW % 4) + 4) % 4;
  if (k === 0) return [...list];
  const flipMod = (mod) => (mod === '2' ? '2' : mod === "'" ? '' : "'");
  return list.map((m) => {
    let f = m[0];
    let mod = m.slice(1);
    for (let i = 0; i < k; i++) {
      if (f === 'M') {
        f = 'S';
      } else if (f === 'S') {
        f = 'M';
        mod = flipMod(mod);
      } else {
        f = Y_ROT_CCW[f] || f;
      }
    }
    return `${f}${mod}`;
  });
}

// Rotate algorithm around Z by 180° (flips U<->D and R<->L, keeps F and B!)
const Z2_MAP = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'F', B: 'B' };
export function flipAlgZ2(alg) {
  const list = typeof alg === 'string' ? alg.trim().split(/\s+/).filter(Boolean) : alg;
  return list.map((m) => `${Z2_MAP[m[0]] || m[0]}${m.slice(1)}`);
}

// Quick sanity check helper for facelet array (not needed for speed, handy for debugging)
export function parseAlg(str) {
  return str.trim().split(/\s+/).filter(Boolean);
}
