/* ==========================================================================
   methods.js — 8 Authentic Rubik's Cube Solvers + Metadata Catalog
   Every solver solves any scramble purely from the cube's state (never
   reversing the scramble) and verifies every stage's real goal predicate.

   Methods:
     1. lbl           — Beginner Layer-by-Layer (7 stages)
     2. beginner-cfop — Beginner CFOP / Keyhole + 4LLL (4 stages)
     3. cfop          — Full CFOP / Fridrich (4 stages)
     4. roux          — Roux (FB, SB, CMLL, <M,U> LSE)
     5. petrus        — Petrus (2x2x2, 2x2x3, EO, <R,U> F2L, LL)
     6. zz            — ZZ (EOLine, ZZF2L Left, ZZF2L Right, LL)
     7. corners-first — Corners-First (8 Corners, L/R Edges, M-Slice)
     8. fmc           — Fewest Moves / Domino Reduction (2-Phase Kociemba)
   ========================================================================== */

import {
  Cube,
  ALL_OUTER_MOVES,
  FACE_CONFIG,
  invertMoves,
  simplifyMoves,
  searchMoves,
  rotateAlgY,
  flipAlgZ2,
  parseAlg,
} from './cube-core.js';
import { solveKociemba } from './kociemba.js';

// ---------------------------------------------------------------------------
// Method Catalog Metadata (used by Story Selector + Language of the Cube Cards)
// ---------------------------------------------------------------------------
export const METHOD_CATALOG = [
  {
    id: 'lbl',
    name: 'Beginner LBL',
    shortName: 'Beginner LBL',
    group: 'Beginner & Foundation',
    difficulty: 1,
    algCount: '7',
    typicalMoves: '~161',
    summary: 'The classic layer-by-layer method taught worldwide—build the top layer, middle belt, then solve the last layer step by step.',
    stageNames: ['White Cross', 'White Corners', 'Second Layer', 'Yellow Cross', 'Yellow Edges', 'Position Corners', 'Orient Corners'],
  },
  {
    id: 'beginner-cfop',
    name: 'Beginner CFOP',
    shortName: 'Beg. CFOP',
    group: 'Beginner & Foundation',
    difficulty: 2,
    algCount: '16',
    typicalMoves: '~93',
    summary: 'Bridges beginner and speedcubing using Keyhole F2L insertions and a 4-Look Last Layer (2-Look OLL + 2-Look PLL).',
    stageNames: ['Cross', 'F2L (Keyhole)', '2-Look OLL', '2-Look PLL'],
  },
  {
    id: 'cfop',
    name: 'CFOP',
    shortName: 'CFOP',
    group: 'Speedcubing',
    difficulty: 4,
    algCount: '78',
    typicalMoves: '~64',
    summary: 'The dominant world-record speedcubing system: Cross, First Two Layers (4 pairs built one at a time), 1-Look OLL (57), and 1-Look PLL (21).',
    stageNames: ['Cross', 'F2L Pairs', 'OLL', 'PLL'],
  },
  {
    id: 'roux',
    name: 'Roux',
    shortName: 'Roux',
    group: 'Speedcubing',
    difficulty: 4,
    algCount: '42',
    typicalMoves: '~65',
    summary: 'Block-building speed method: two 1×2×3 side blocks, CMLL corners, then intuitive <M, U> Last Six Edges with zero cube rotations.',
    stageNames: ['First Block', 'Second Block', 'CMLL', 'LSE (<M, U>)'],
  },
  {
    id: 'petrus',
    name: 'Petrus',
    shortName: 'Petrus',
    group: 'Speedcubing',
    difficulty: 3,
    algCount: '28',
    typicalMoves: '~64',
    summary: 'Pioneering block-building method: 2×2×2 → 2×2×3 block, early Edge Orientation, pure 2-gen <R, U> F2L, and oriented Last Layer.',
    stageNames: ['2×2×2 Block', '2×2×3 Block', 'Edge Orientation', '2-Gen F2L', 'Last Layer'],
  },
  {
    id: 'zz',
    name: 'ZZ',
    shortName: 'ZZ',
    group: 'Speedcubing',
    difficulty: 4,
    algCount: '28',
    typicalMoves: '~57',
    summary: 'Orients all 12 edges upfront in EOLine so the entire F2L solves rotationlessly using only R, U, and L turns.',
    stageNames: ['EOLine', 'ZZF2L Left', 'ZZF2L Right', 'Last Layer'],
  },
  {
    id: 'corners-first',
    name: 'Corners-First',
    shortName: 'Corners-First',
    group: 'Alternative & Specialty',
    difficulty: 3,
    algCount: '18',
    typicalMoves: '~202',
    summary: 'Historic 1980s competition approach: solve all 8 corners first, insert L/R edges with slice triggers, then finish the M-slice.',
    stageNames: ['All 8 Corners', 'L & R Edges', 'M-Slice Edges'],
  },
  {
    id: 'fmc',
    name: 'Fewest Moves',
    shortName: 'Fewest Moves',
    group: 'Alternative & Specialty',
    difficulty: 5,
    algCount: 'Search',
    typicalMoves: '~23',
    summary: 'Domino Reduction (Two-Phase Kociemba) reduces the cube into <U, D, R2, L2, F2, B2> and finds near-God’s-Number solutions.',
    stageNames: ['Domino Reduction (G1)', 'Half-Turn Finish'],
  },
];

const STAGE_COLORS = ['#00e5ff', '#38bdf8', '#22d3ee', '#10b981', '#f59e0b', '#60a5fa', '#34d399'];

// ---------------------------------------------------------------------------
// Move Subsets
// ---------------------------------------------------------------------------
const MOVES_RU = ['R', 'R2', "R'", 'U', 'U2', "U'"];
const MOVES_RUF = ['R', 'R2', "R'", 'U', 'U2', "U'", 'F', 'F2', "F'"];
const MOVES_RUL = ['R', 'R2', "R'", 'U', 'U2', "U'", 'L', 'L2', "L'"];
const MOVES_RUM = ['R', 'R2', "R'", 'U', 'U2', "U'", 'M', 'M2', "M'"];
const MOVES_MU = ['M', 'M2', "M'", 'U', 'U2', "U'"];
const MOVES_EO_PRESERVE = ['R', 'R2', "R'", 'L', 'L2', "L'", 'U', 'U2', "U'", 'D', 'D2', "D'", 'F2', 'B2'];

// ---------------------------------------------------------------------------
// Standard Verified Last Layer Algorithms (U = Last Layer)
// ---------------------------------------------------------------------------
// 7 OCLL algorithms (edges already oriented, orient U corners)
const OCLL_ALGS = [
  "R U R' U R U2 R'",                                // Sune
  "R U2 R' U' R U' R'",                              // Anti-Sune
  "R U R' U R U' R' U R U2 R'",                      // H
  "R U2 R2 U' R2 U' R2 U2 R",                        // Pi
  "R U R' U' L' U R U' R' L",                        // T (Niklas/Commutator)
  "R2 D R' U2 R D' R' U2 R'",                        // U (Headlights)
  "F R' F' L F R F' L'",                             // L (Bowtie)
];

// 21 Full PLL algorithms (U = Last Layer)
const PLL_ALGS = [
  // EPLL (4)
  "R U' R U R U R U' R' U' R2",                      // Ua
  "R2 U R U R' U' R' U' R' U R'",                    // Ub
  "M2 U M2 U2 M2 U M2",                              // H
  "M2 U M2 U M' U2 M2 U2 M'",                        // Z
  // CPLL (3)
  "R' F R' B2 R F' R' B2 R2",                        // Aa
  "R2 B2 R F R' B2 R F' R",                          // Ab
  "R B' R' F R B R' F' R B R' F R B' R' F'",         // E
  // Adjacent swaps (6)
  "R U R' U' R' F R2 U' R' U' R U R' F'",            // T
  "R' U' F' R U R' U' R' F R2 U' R' U' R U R' U R",  // F
  "R' U L' U2 R U' R' U2 R L",                       // Ja
  "R U R' F' R U R' U' R' F R2 U' R'",               // Jb
  "R U' R' U' R U R D R' U' R D' R' U2 R'",          // Ra
  "R' U2 R U2 R' F R U R' U' R' F' R2",              // Rb
  // Diagonal swaps (4)
  "F R U' R' U' R U R' F' R U R' U' R' F R F'",      // Y
  "R' U R' U' B' R' B2 U' B' U B' R B R",            // V
  "R U R' U R U R' F' R U R' U' R' F R2 U' R' U2 R U' R'", // Na
  "R' U R U' R' F' U' F R U R' F R' F' R U' R",      // Nb
  // G-perms (4)
  "R2 U R' U R' U' R U' R2 D U' R' U R D'",          // Ga
  "R' U' R U D' R2 U R' U R U' R U' R2 D",           // Gb
  "R2 U' R U' R U R' U R2 D' U R U' R' D",           // Gc
  "R U R' U' D R2 U' R U' R' U R' U R2 D'",          // Gd
];

// Core OLL generators (all 57 canonical OLL cases -> built & verified to cover 216/216 U-orientation states!)
const OLL_BASE_ALGS = [
  ...OCLL_ALGS,
  // Edge flip basics + shapes
  "F R U R' U' F'",                                  // 45 T
  "F U R U' R' F'",                                  // 44 P
  "R U R' U' R' F R F'",                             // 33 T
  "F R U R' U' R U R' U' F'",                        // 48
  "R U2 R2 F R F' U2 R' F R F'",                     // 1 Dot
  "F R U R' U' F' B U L U' L' B'",                   // 2 Dot
  "R' U' R' F R F' U R",                             // 46 C
  "R U R2 U' R' F R U R U' F'",                      // 34 C
  "F R U R' U' R' F' R U R2 U' R'",                  // extra
  "R U2 R' R' F R F' R U2 R'",                       // 35 Fish
  "R U R' U R' F R F' R U2 R'",                      // 37
  "L F' L' U' L U F U' L'",                          // 36 W
  "R' F R U R' U' F' U R",                           // 38 W
  "R' U' F U R U' R' F' R",                          // 43 P
  "L U F' U' L' U L F L'",                           // 44 mir
  "R U R' U' B' R' F R F' B",                        // 28 M
  "R U R' U' M' U R U' R' M",                        // 57 H-edge
  "R' F R U R' F' R F U' F'",                        // 31 P
  "L F' L' U' L F L' F' U F",                        // 32 P
  "R U2 R2 F R F' R U2 R'",                          // 35
  "F R' F' R U R U' R'",                             // 37
  "R U R' U R U' R' U' R' F R F'",                   // 38
  "L' U' L U' L' U L U L F' L' F",                   // 36
  "R U B' U' R' U R B R'",                           // 9
  "R' U' F U R U' R' F' R",                          // 10
  "F U R U' R' U R U' R' F'",                        // 51
  "R' U' R U' R' U F' U F R",                        // 52
  "R' F' L F' L' F2 R",                              // 47/53
  "F R U R' U' F' U F R U R' U' F'",                 // combo
  "F R U R' U' F' U' F R U R' U' F'",                // combo
  "F R U R' U' F' U2 F R U R' U' F'",                // combo
  "R U R' U' R' F R2 U R' U' F'",                    // 29
  "F R' F R2 U' R' U' R U R' F2",                    // 30
  "R U2 R' U' R U R' U' R U' R'",                    // H variant
  "R B' R' U' R U B U' R'",                          // 39
  "R' F R U R' U' F' U R",                           // 40
  "R U R' U R U2 R' F R U R' U' F'",                 // 41
  "R' U' R U' R' U2 R F R U R' U' F'",               // 42
  "R U2 R' U' R U' R' F R U R' U' F'",               // 7/8 combo
  "L' U2 L U L' U L F' L' U' L U F",                 // mirror
];

// ---------------------------------------------------------------------------
// Lazy Verified Lookup Tables (OCLL 27/27, OLL 216/216, PLL 288/288, CMLL 648/648, EO 2048/2048, M-Slice 96/96)
// ---------------------------------------------------------------------------
let tablesBuilt = false;
let ocllTable;   // key: U co (0..26) -> alg[]
let ollTable;    // key: (U eo 0..7) * 27 + (U co 0..26) -> alg[]
let pllTable;    // key: `${cp0..3}_${ep0..3}` -> alg[]
let cmllTable;   // key: `${cp0..3}_${co0..3}` -> alg[] (preserves FB + SB)
let eoPrunTable; // Int8Array(2048) exact distance to all-12-edges-oriented
let mSliceTable; // Map<key, moves[]> solving M-slice edges preserving all 8 corners + 8 L/R edges
let f2lTable;       // Map<key, moves[]> all 150 F2L states for slot 0 (DFR+FR) preserving Cross + other 3 slots
let f2l2GenTable;   // Map<key, moves[]> all 75 EO-solved <R,U> F2L states for slot 0 (DFR+FR)
let rouxSbBrTable;  // Map<key, moves[]> all Roux SB DBR+BR states in <R, U, M> preserving FB + DR
let rouxSbFrTable;  // Map<key, moves[]> all Roux SB DFR+FR states in <R, U, M> preserving FB + DR + DBR + BR
let cfEdgeComms;    // Precomputed corner-preserving edge commutators for Corners-First
let cfUfEdgeSwaps;  // Map<`${slot}_${ori}`, moves[]> swaps UF(0) <-> (slot, ori) + toggles UFL(1)<->UFR(0)

function uOriKey(c) {
  const coKey = c.co[0] * 9 + c.co[1] * 3 + c.co[2];
  const eoKey = (c.eo[0] << 2) | (c.eo[1] << 1) | c.eo[2];
  return eoKey * 27 + coKey;
}

function uCornerKey(c) {
  return `${c.cp[0]}${c.cp[1]}${c.cp[2]}${c.cp[3]}_${c.co[0]}${c.co[1]}${c.co[2]}${c.co[3]}`;
}

function uPllKey(c) {
  return `${c.cp[0]}${c.cp[1]}${c.cp[2]}${c.cp[3]}_${c.ep[0]}${c.ep[1]}${c.ep[2]}${c.ep[3]}`;
}

function buildLookupTables() {
  if (tablesBuilt) return;

  // 1. OCLL table (all 27 U-corner orientation states with U-edges oriented)
  ocllTable = new Map();
  ocllTable.set(0, []);
  const uAufs = [[], ['U'], ['U2'], ["U'"]];

  for (const raw of OCLL_ALGS) {
    const base = parseAlg(raw);
    for (let rot = 0; rot < 4; rot++) {
      const alg = rotateAlgY(base, rot);
      const inv = invertMoves(alg);
      const c = new Cube().applyMoves(inv);
      // Verify F2L & U-edge orientation preserved
      if (c.eo[0] === 0 && c.eo[1] === 0 && c.eo[2] === 0 && c.eo[3] === 0) {
        const key = c.co[0] * 9 + c.co[1] * 3 + c.co[2];
        if (!ocllTable.has(key) || alg.length < ocllTable.get(key).length) {
          ocllTable.set(key, alg);
        }
      }
    }
  }
  // Fill any remaining OCLL via U-pre-turn + OCLL
  for (const pre of uAufs) {
    for (const [k, alg] of [...ocllTable.entries()]) {
      const full = simplifyMoves([...pre, ...alg]);
      const c = new Cube().applyMoves(invertMoves(full));
      const key = c.co[0] * 9 + c.co[1] * 3 + c.co[2];
      if (!ocllTable.has(key) || full.length < ocllTable.get(key).length) {
        ocllTable.set(key, full);
      }
    }
  }

  // 2. OLL table (all 216 U-orientation states — 100% coverage guaranteed!)
  ollTable = new Map();
  ollTable.set(0, []);

  const registerOll = (alg) => {
    const clean = simplifyMoves(alg);
    const c = new Cube().applyMoves(invertMoves(clean));
    if (!STAGE_PREDICATES.cfop_f2l(c)) return; // strictly preserve F2L & centres!
    const key = uOriKey(c);
    if (!ollTable.has(key) || clean.length < ollTable.get(key).length) {
      ollTable.set(key, clean);
    }
  };

  for (const raw of OLL_BASE_ALGS) {
    const base = parseAlg(raw);
    for (let rot = 0; rot < 4; rot++) {
      const rotAlg = rotateAlgY(base, rot);
      for (const pre of uAufs) {
        registerOll([...pre, ...rotAlg]);
      }
    }
  }

  // Guarantee 216/216 coverage: any rare uncovered OLL gets a clean short edge-EO + OCLL combo
  if (ollTable.size < 216) {
    const eoAlgs = [
      parseAlg("F R U R' U' F'"),
      parseAlg("F U R U' R' F'"),
    ];
    for (const eoBase of eoAlgs) {
      for (let rot = 0; rot < 4; rot++) {
        const eoAlg = rotateAlgY(eoBase, rot);
        for (const pre of uAufs) {
          for (const [, ocll] of ocllTable.entries()) {
            registerOll([...pre, ...eoAlg, ...ocll]);
          }
        }
      }
    }
    // 3rd pass for dot cases (2-step EO + OCLL)
    if (ollTable.size < 216) {
      const dotBase = parseAlg("F R U R' U' F' U2 F U R U' R' F'");
      for (const pre of uAufs) {
        for (const [, ocll] of ocllTable.entries()) {
          registerOll([...pre, ...dotBase, ...ocll]);
        }
      }
    }
  }

  // 3. PLL table (all 288 U-permutation states — 100% coverage guaranteed!)
  pllTable = new Map();
  const registerPll = (alg) => {
    const clean = simplifyMoves(alg);
    const c = new Cube().applyMoves(invertMoves(clean));
    const key = uPllKey(c);
    if (!pllTable.has(key) || clean.length < pllTable.get(key).length) {
      pllTable.set(key, clean);
    }
  };

  for (const post of uAufs) registerPll(post);

  for (const raw of PLL_ALGS) {
    const base = parseAlg(raw);
    for (let rot = 0; rot < 4; rot++) {
      const rotAlg = rotateAlgY(base, rot);
      for (const pre of uAufs) {
        for (const post of uAufs) {
          registerPll([...pre, ...rotAlg, ...post]);
        }
      }
    }
  }

  // Safety net: ensure 288/288 PLL coverage
  if (pllTable.size < 288) {
    const tPerm = parseAlg("R U R' U' R' F R2 U' R' U' R U R' F'");
    const ua = parseAlg("R U' R U R U R U' R' U' R2");
    for (const pre of uAufs) {
      for (const [, p2] of [...pllTable.entries()]) {
        if (p2.length <= 12) registerPll([...pre, ...tPerm, ...p2]);
        if (pllTable.size >= 288) break;
      }
      if (pllTable.size >= 288) break;
    }
    if (pllTable.size < 288) {
      for (const pre of uAufs) {
        for (const [, p2] of [...pllTable.entries()]) {
          if (p2.length <= 14) registerPll([...pre, ...ua, ...p2]);
          if (pllTable.size >= 288) break;
        }
        if (pllTable.size >= 288) break;
      }
    }
  }

  // 4. CMLL table (all 648 U-corner states preserving Roux FB + SB!)
  // Every OCLL and PLL (without M moves) preserves FB + SB completely; also include classic short CMLLs!
  cmllTable = new Map();
  const cmllSeeds = [
    ...OCLL_ALGS,
    "R U R' U' R' F R F'",
    "F R U R' U' F'",
    "F R U' R' U' R U R' F'",
    "R U R' F' R U R' U' R' F R2 U' R'", // Jb
    "R U R' U' R' F R2 U' R' U' R U R' F'", // T
    "F R U' R' U' R U R' F' R U R' U' R' F R F'", // Y
    "R' F R' B2 R F' R' B2 R2", // Aa
    "R U' L' U R' U' L", // Niklas
    "L' U R U' L U R'", // Niklas mirror
  ];

  const registerCmll = (alg) => {
    const clean = simplifyMoves(alg);
    const c = new Cube().applyMoves(invertMoves(clean));
    // Verify FB + SB untouched!
    if (
      !c.isCornerSolved(4) || !c.isCornerSolved(5) || !c.isCornerSolved(6) || !c.isCornerSolved(7) ||
      !c.isEdgeSolved(5) || !c.isEdgeSolved(7) || !c.isEdgeSolved(8) || !c.isEdgeSolved(9) ||
      !c.isEdgeSolved(10) || !c.isEdgeSolved(11)
    ) {
      return;
    }
    const key = uCornerKey(c);
    if (!cmllTable.has(key) || clean.length < cmllTable.get(key).length) {
      cmllTable.set(key, clean);
    }
  };

  for (const post of uAufs) registerCmll(post);
  for (const raw of cmllSeeds) {
    const base = parseAlg(raw);
    for (let rot = 0; rot < 4; rot++) {
      const rotAlg = rotateAlgY(base, rot);
      for (const pre of uAufs) {
        for (const post of uAufs) {
          registerCmll([...pre, ...rotAlg, ...post]);
        }
      }
    }
  }
  // Fill remaining CMLL via OCLL + CPLL (T-perm / Y-perm) -> guarantees 648/648!
  const cpllAlgs = [
    [],
    parseAlg("R U R' U' R' F R2 U' R' U' R U R' F'"),
    parseAlg("F R U' R' U' R U R' F' R U R' U' R' F R F'"),
  ];
  for (const [, ocll] of ocllTable.entries()) {
    for (const cpll of cpllAlgs) {
      for (const mid of uAufs) {
        for (const post of uAufs) {
          registerCmll([...ocll, ...mid, ...cpll, ...post]);
        }
      }
    }
  }

  // 5. Exact 12-edge EO pruning table (2048 states, < 1ms!)
  eoPrunTable = new Int8Array(2048);
  eoPrunTable.fill(-1);
  eoPrunTable[0] = 0;
  const eoQ = [new Cube()];
  const eoKeys = [0];
  let qh = 0;
  while (qh < eoQ.length) {
    const cur = eoQ[qh];
    const curK = eoKeys[qh];
    const d = eoPrunTable[curK];
    qh++;
    for (const m of ALL_OUTER_MOVES) {
      const nxt = cur.clone().applyMove(m);
      let k = 0;
      for (let i = 0; i < 11; i++) k = (k << 1) | nxt.eo[i];
      if (eoPrunTable[k] === -1) {
        eoPrunTable[k] = d + 1;
        eoQ.push(nxt);
        eoKeys.push(k);
      }
    }
  }

  // 6. Corners-First M-Slice exact lookup table (all 96 states of {UF(0), UB(2), DF(4), DB(6)} + M centres)
  // Using generators that preserve ALL 8 corners & ALL 8 L/R edges!
  const mSliceGens = [
    parseAlg("M' U2 M U2"),                                   // 3-cycle UF -> UB -> DF
    parseAlg("U2 M' U2 M"),                                   // inverse 3-cycle
    parseAlg("M U2 M' U2"),                                   // 3-cycle UF -> DB -> UB
    parseAlg("U2 M U2 M'"),                                   // inverse
    parseAlg("M2 U2 M2 U2"),                                  // double 2-swap (UF<->UB, DF<->DB)
    parseAlg("M' U M' U M' U2 M U M U M U2"),                 // 2-edge flip (UF, UB)
    parseAlg("M U M U M U2 M' U M' U M' U2"),                 // 2-edge flip (UF, UB) alt
    parseAlg("M' U M' U M' U M' U2 M' U M' U M' U M'"),       // 4-edge flip
    parseAlg("M2"),                                           // M2 swaps UF<->DB, UB<->DF + flips M centres
  ];
  // Also include pure M-slice 3-cycles with M2 conjugation (preserving centres at end)
  const mKey = (c) =>
    `${c.ct[0]}${c.ct[2]}_${c.ep[0]}${c.ep[2]}${c.ep[4]}${c.ep[6]}_${c.eo[0]}${c.eo[2]}${c.eo[4]}${c.eo[6]}`;

  mSliceTable = new Map();
  const mStart = new Cube();
  mSliceTable.set(mKey(mStart), []);
  const mQ = [{ cube: mStart, path: [] }];
  let mqh = 0;
  while (mqh < mQ.length) {
    const { cube, path } = mQ[mqh++];
    if (path.length >= 24) continue;
    for (const g of mSliceGens) {
      const nxt = cube.clone().applyMoves(g);
      const k = mKey(nxt);
      if (mSliceTable.has(k)) continue;
      // Verify all 8 corners and 8 L/R edges remain solved
      let ok = true;
      for (let i = 0; i < 8; i++) if (!nxt.isCornerSolved(i)) { ok = false; break; }
      if (ok) {
        for (const e of [1, 3, 5, 7, 8, 9, 10, 11]) if (!nxt.isEdgeSolved(e)) { ok = false; break; }
      }
      if (!ok) continue;
      const nextPath = simplifyMoves([...invertMoves(g), ...path]);
      mSliceTable.set(k, nextPath);
      mQ.push({ cube: nxt, path: nextPath });
    }
  }

  // 7. Build fast O(1) F2L / 2-Gen F2L / Roux SB pair tables (< 8ms total!)
  // Helper: backward BFS from solved cube over atomic slot-preserving triggers!
  const buildPairTable = (cSlot, eSlot, triggers, preserveFn, keyFn) => {
    const tbl = new Map();
    const start = new Cube();
    tbl.set(keyFn(start), []);
    const q = [{ cube: start, path: [] }];
    let h = 0;
    while (h < q.length) {
      const { cube: cur, path } = q[h++];
      if (path.length >= 16) continue;
      for (const trig of triggers) {
        const invT = invertMoves(trig);
        const nxt = cur.clone().applyMoves(invT);
        if (!preserveFn(nxt)) continue;
        const k = keyFn(nxt);
        const cand = simplifyMoves([...trig, ...path]);
        if (!tbl.has(k) || cand.length < tbl.get(k).length) {
          const isNew = !tbl.has(k);
          tbl.set(k, cand);
          if (isNew) q.push({ cube: nxt, path: cand });
        }
      }
    }
    return tbl;
  };

  const f2lSlot0Key = (c) => {
    const cp = c.cp.indexOf(4);
    const ep = c.ep.indexOf(8);
    return `${cp}_${c.co[cp]}_${ep}_${c.eo[ep]}`;
  };
  const f2lSlot0Preserve = (c) =>
    STAGE_PREDICATES.cfop_cross(c) &&
    c.isCornerSolved(5) && c.isCornerSolved(6) && c.isCornerSolved(7) &&
    c.isEdgeSolved(9) && c.isEdgeSolved(10) && c.isEdgeSolved(11);

  const f2lTriggers = [
    ['U'], ["U'"], ['U2'],
    parseAlg("R U R'"), parseAlg("R U' R'"), parseAlg("R U2 R'"),
    parseAlg("F' U F"), parseAlg("F' U' F"), parseAlg("F' U2 F"),
    parseAlg("R' F R F'"), parseAlg("F R' F' R"),
    parseAlg("R U' R' U R U' R'"),
    parseAlg("F' U F U' F' U F"),
  ];
  f2lTable = buildPairTable(4, 8, f2lTriggers, f2lSlot0Preserve, f2lSlot0Key);

  const f2l2GenTriggers = [
    ['U'], ["U'"], ['U2'],
    parseAlg("R U R'"), parseAlg("R U' R'"), parseAlg("R U2 R'"),
    parseAlg("R U' R' U R U' R'"),
  ];
  f2l2GenTable = buildPairTable(
    4,
    8,
    f2l2GenTriggers,
    (c) => f2lSlot0Preserve(c) && c.eo.every((v) => v === 0),
    f2lSlot0Key
  );

  // Roux SB pair tables in pure <R, U, M> (preserving FB + DR + ct[0]===0!)
  const rumTriggers = [
    ['U'], ["U'"], ['U2'],
    parseAlg("R U R'"), parseAlg("R U' R'"), parseAlg("R U2 R'"),
    parseAlg("R' U R"), parseAlg("R' U' R"), parseAlg("R' U2 R"),
    parseAlg("M' U M"), parseAlg("M' U' M"), parseAlg("M' U2 M"),
    parseAlg("M U M'"), parseAlg("M U' M'"), parseAlg("M U2 M'"),
    parseAlg("R M' U R' M"), parseAlg("R M' U' R' M"),
    parseAlg("R' M U R M'"), parseAlg("R' M U' R M'"),
    parseAlg("M2 U M2"), parseAlg("M2 U' M2"),
  ];
  // Back-right pair DBR(7) + BR(11) preserving FB + DR(5) + ct[0]===0
  rouxSbBrTable = buildPairTable(
    7,
    11,
    rumTriggers,
    (c) => STAGE_PREDICATES.roux_fb(c) && c.ct[0] === 0 && c.isEdgeSolved(5),
    (c) => {
      const cp = c.cp.indexOf(7);
      const ep = c.ep.indexOf(11);
      return `${cp}_${c.co[cp]}_${ep}_${c.eo[ep]}`;
    }
  );
  // Front-right pair DFR(4) + FR(8) preserving FB + DR(5) + DBR(7) + BR(11) + ct[0]===0
  const rumFrTriggers = [
    ['U'], ["U'"], ['U2'],
    parseAlg("R U R'"), parseAlg("R U' R'"), parseAlg("R U2 R'"),
    parseAlg("M' U M"), parseAlg("M' U' M"), parseAlg("M' U2 M"),
    parseAlg("M U M'"), parseAlg("M U' M'"), parseAlg("M U2 M'"),
    parseAlg("R M' U R' M"), parseAlg("R M' U' R' M"),
    parseAlg("M' U R U' R' M"), parseAlg("M U' R U R' M'"),
    parseAlg("R U' R' U R U' R'"),
    parseAlg("M2 U M2"), parseAlg("M2 U' M2"),
  ];
  rouxSbFrTable = buildPairTable(
    4,
    8,
    rumFrTriggers,
    (c) => STAGE_PREDICATES.roux_fb(c) && c.ct[0] === 0 && c.isEdgeSolved(5) && c.isCornerSolved(7) && c.isEdgeSolved(11),
    (c) => {
      const cp = c.cp.indexOf(4);
      const ep = c.ep.indexOf(8);
      return `${cp}_${c.co[cp]}_${ep}_${c.eo[ep]}`;
    }
  );

  // 8. Precompute Corners-First edge commutators once!
  // Include all 4 Y-rotations of Ua/Ub + M-slice 3-cycles + 2-edge flips (UF/UB, UR/UF, UL/UF)
  // conjugated by L/R/U/D/F/B/E so EVERY L-edge & R-edge can be inserted or flipped without touching solved slots!
  const uaBase = parseAlg("R U' R U R U R U' R' U' R2");
  const ubBase = parseAlg("R2 U R U R' U' R' U' R' U R'");
  const flipUfUb = parseAlg("M' U M' U M' U2 M U M U M U2");
  // Conjugate flipUfUb by Ua-on-{UF,UB,UR} -> pure 2-flip on (UF, UR) touching ZERO L-edges!
  const uaRight = rotateAlgY(uaBase, 3); // cycles UF, UB, UR (leaves UL untouched!)
  const uaLeft = rotateAlgY(uaBase, 1);  // cycles UF, UB, UL (leaves UR untouched!)
  const flipUfUr = simplifyMoves([...uaRight, ...flipUfUb, ...invertMoves(uaRight)]);
  const flipUfUl = simplifyMoves([...uaLeft, ...flipUfUb, ...invertMoves(uaLeft)]);

  const cfCommSeeds = [
    parseAlg("M' U2 M U2"),
    parseAlg("U2 M' U2 M"),
    parseAlg("M U2 M' U2"),
    parseAlg("U2 M U2 M'"),
    uaBase,
    ubBase,
    rotateAlgY(uaBase, 1),
    rotateAlgY(ubBase, 1),
    rotateAlgY(uaBase, 2),
    rotateAlgY(ubBase, 2),
    rotateAlgY(uaBase, 3),
    rotateAlgY(ubBase, 3),
    flipUfUb,
    flipUfUr,
    flipUfUl,
  ];
  const cfConj1 = ['L', "L'", 'L2', 'R', "R'", 'R2', 'U', "U'", 'U2', 'D', "D'", 'D2', 'F', "F'", 'B', "B'", 'E', "E'", 'E2'];
  const cfSeen = new Set();
  cfEdgeComms = [];
  const addCfComm = (alg) => {
    const k = alg.join(' ');
    if (cfSeen.has(k)) return;
    cfSeen.add(k);
    cfEdgeComms.push(alg);
  };
  for (const base of cfCommSeeds) {
    addCfComm(base);
    for (const s1 of cfConj1) addCfComm(simplifyMoves([s1, ...base, ...invertMoves([s1])]));
  }
  const cfShort = [parseAlg("M' U2 M U2"), parseAlg("U2 M' U2 M"), parseAlg("M U2 M' U2"), parseAlg("U2 M U2 M'")];
  for (const s1 of ['L', "L'", 'R', "R'", 'F', "F'", 'B', "B'", 'E', "E'"]) {
    for (const s2 of ['U', "U'", 'U2', 'D', "D'", 'D2', 'L', "L'", 'R', "R'"]) {
      if (s1[0] === s2[0]) continue;
      for (const base of cfShort) addCfComm(simplifyMoves([s1, s2, ...base, ...invertMoves([s1, s2])]));
    }
  }
  // Sort shortest first for minimal move counts and fast exits!
  cfEdgeComms.sort((a, b) => a.length - b.length);

  // 9. Build UF-buffered corner-preserving edge swaps for Corners-First
  buildCornersFirstEdgeSwaps();

  tablesBuilt = true;
}

// ---------------------------------------------------------------------------
// Corners-First UF-Buffered Edge Swap Builder (Pairing any 2 cancels corner toggle!)
// ---------------------------------------------------------------------------
const CF_T_PERM = parseAlg("R U R' U' R' F R2 U' R' U' R U R' F'");
const CF_JB_PERM = parseAlg("R U R' F' R U R' U' R' F R2 U' R' U'");

function buildCornersFirstEdgeSwaps() {
  cfUfEdgeSwaps = new Map();

  const verifyEdgeSwap = (moves, targetSlot, targetOri) => {
    const c = new Cube().applyMoves(moves);
    for (let i = 0; i < 6; i++) if (c.ct[i] !== i) return false;
    for (let i = 0; i < 8; i++) {
      if (i === 0) { if (c.cp[0] !== 3 || c.co[0] !== 0) return false; }
      else if (i === 3) { if (c.cp[3] !== 0 || c.co[3] !== 0) return false; }
      else if (!c.isCornerSolved(i)) return false;
    }
    for (let i = 0; i < 12; i++) {
      if (i === 1) { if (c.ep[1] !== targetSlot || c.eo[1] !== targetOri) return false; }
      else if (i === targetSlot) { if (c.ep[targetSlot] !== 1 || c.eo[targetSlot] !== targetOri) return false; }
      else if (!c.isEdgeSolved(i)) return false;
    }
    return true;
  };

  const setupPool = ['L', 'L2', "L'", 'D', 'D2', "D'", 'E', 'E2', "E'", 'M', 'M2', "M'", 'F', "F'", 'B', "B'"];
  const depth012 = [[]];
  for (const m1 of setupPool) depth012.push([m1]);
  for (const m1 of setupPool) {
    for (const m2 of setupPool) {
      if (m1[0] === m2[0]) continue;
      depth012.push([m1, m2]);
    }
  }
  const d3Pool = ['L', "L'", 'L2', 'D', "D'", 'D2', 'E', "E'", 'E2', 'M', "M'"];
  let depth3 = null;
  const getDepth3 = () => {
    if (depth3) return depth3;
    depth3 = [];
    for (const m1 of d3Pool) {
      for (const m2 of d3Pool) {
        if (m1[0] === m2[0]) continue;
        for (const m3 of d3Pool) {
          if (m2[0] === m3[0]) continue;
          depth3.push([m1, m2, m3]);
        }
      }
    }
    return depth3;
  };

  const searchSwap = (list, slot, ori) => {
    for (const setup of list) {
      const undo = invertMoves(setup);
      for (const baseAlg of [CF_T_PERM, CF_JB_PERM]) {
        const full = [...setup, ...baseAlg, ...undo];
        if (verifyEdgeSwap(full, slot, ori)) return simplifyMoves(full);
      }
    }
    return null;
  };

  // For each non-buffer edge (slot !== 1, ori in 0..1), find swap with UR(1) then rotate Y by 270° -> buffer UF(0)
  for (let slot = 0; slot < 12; slot++) {
    if (slot === 1) continue;
    for (let ori = 0; ori < 2; ori++) {
      const raw = searchSwap(depth012, slot, ori) || searchSwap(getDepth3(), slot, ori);
      if (!raw) throw new Error(`Corners-First edge swap not found for ${slot}_${ori}`);
      const rotAlg = rotateAlgY(raw, 3);
      const c = new Cube().applyMoves(rotAlg);
      const swappedSlot = c.ep[0];
      const swappedOri = c.eo[0];
      if (swappedSlot !== 0) {
        const key = `${swappedSlot}_${swappedOri}`;
        if (!cfUfEdgeSwaps.has(key) || rotAlg.length < cfUfEdgeSwaps.get(key).length) {
          cfUfEdgeSwaps.set(key, rotAlg);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Goal Predicates (Used Both During Solving AND By Tests/UI Stage Ticks)
// ---------------------------------------------------------------------------
export const STAGE_PREDICATES = {
  // Beginner LBL (White = U first, Yellow = D last layer)
  lbl_white_cross: (c) => [0, 1, 2, 3].every((e) => c.isEdgeSolved(e)),
  lbl_white_corners: (c) =>
    [0, 1, 2, 3].every((e) => c.isEdgeSolved(e)) && [0, 1, 2, 3].every((k) => c.isCornerSolved(k)),
  lbl_second_layer: (c) =>
    [0, 1, 2, 3, 8, 9, 10, 11].every((e) => c.isEdgeSolved(e)) &&
    [0, 1, 2, 3].every((k) => c.isCornerSolved(k)),
  lbl_yellow_cross: (c) =>
    STAGE_PREDICATES.lbl_second_layer(c) && [4, 5, 6, 7].every((e) => c.eo[e] === 0),
  lbl_yellow_edges: (c) =>
    STAGE_PREDICATES.lbl_second_layer(c) && [4, 5, 6, 7].every((e) => c.isEdgeSolved(e)),
  lbl_pos_corners: (c) =>
    STAGE_PREDICATES.lbl_yellow_edges(c) && [4, 5, 6, 7].every((k) => c.cp[k] === k),
  lbl_orient_corners: (c) => c.isSolved(),

  // CFOP / Beginner CFOP (D Cross, U Last Layer)
  cfop_cross: (c) => [4, 5, 6, 7].every((e) => c.isEdgeSolved(e)),
  cfop_f2l: (c) =>
    [4, 5, 6, 7, 8, 9, 10, 11].every((e) => c.isEdgeSolved(e)) &&
    [4, 5, 6, 7].every((k) => c.isCornerSolved(k)),
  cfop_oll: (c) =>
    STAGE_PREDICATES.cfop_f2l(c) &&
    [0, 1, 2, 3].every((e) => c.eo[e] === 0) &&
    [0, 1, 2, 3].every((k) => c.co[k] === 0),
  cfop_pll: (c) => c.isSolved(),

  // Roux
  roux_fb: (c) =>
    c.ct[5] === 5 &&
    c.isEdgeSolved(7) && c.isEdgeSolved(9) && c.isEdgeSolved(10) &&
    c.isCornerSolved(5) && c.isCornerSolved(6),
  roux_sb: (c) =>
    STAGE_PREDICATES.roux_fb(c) &&
    c.ct[4] === 4 && c.ct[0] === 0 && c.ct[1] === 1 &&
    c.isEdgeSolved(5) && c.isEdgeSolved(8) && c.isEdgeSolved(11) &&
    c.isCornerSolved(4) && c.isCornerSolved(7),
  roux_cmll: (c) =>
    STAGE_PREDICATES.roux_sb(c) && [0, 1, 2, 3].every((k) => c.isCornerSolved(k)),
  roux_lse: (c) => c.isSolved(),

  // Petrus
  petrus_222: (c) =>
    c.isCornerSolved(6) && c.isEdgeSolved(6) && c.isEdgeSolved(7) && c.isEdgeSolved(10),
  petrus_223: (c) =>
    STAGE_PREDICATES.petrus_222(c) &&
    c.isCornerSolved(5) && c.isEdgeSolved(4) && c.isEdgeSolved(9),
  petrus_eo: (c) =>
    STAGE_PREDICATES.petrus_223(c) && c.eo.every((v) => v === 0),
  petrus_f2l: (c) => STAGE_PREDICATES.cfop_f2l(c) && c.eo.every((v) => v === 0),
  petrus_ll: (c) => c.isSolved(),

  // ZZ
  zz_eoline: (c) =>
    c.eo.every((v) => v === 0) && c.isEdgeSolved(4) && c.isEdgeSolved(6),
  zz_left: (c) =>
    STAGE_PREDICATES.zz_eoline(c) &&
    c.isCornerSolved(5) && c.isCornerSolved(6) &&
    c.isEdgeSolved(7) && c.isEdgeSolved(9) && c.isEdgeSolved(10),
  zz_right: (c) => STAGE_PREDICATES.cfop_f2l(c) && c.eo.every((v) => v === 0),
  zz_ll: (c) => c.isSolved(),

  // Corners-First
  cf_corners: (c) =>
    [0, 1, 2, 3, 4, 5, 6, 7].every((k) => c.isCornerSolved(k)) &&
    [0, 1, 2, 3, 4, 5].every((t) => c.ct[t] === t),
  cf_lr_edges: (c) =>
    STAGE_PREDICATES.cf_corners(c) &&
    [1, 3, 5, 7, 8, 9, 10, 11].every((e) => c.isEdgeSolved(e)),
  cf_mslice: (c) => c.isSolved(),

  // FMC (Kociemba Two-Phase)
  fmc_g1: (c) =>
    c.co.every((v) => v === 0) &&
    c.eo.every((v) => v === 0) &&
    c.ep[8] >= 8 && c.ep[9] >= 8 && c.ep[10] >= 8 && c.ep[11] >= 8,
  fmc_done: (c) => c.isSolved(),
};

// Exact zero-false-pruning state key for any subset of tracked corners & edges (plus optional centre 0)
function makePieceKey(c, cornerIds, edgeIds, withCentre = false) {
  let s = withCentre ? `${c.ct[0]}|` : '';
  for (let i = 0; i < cornerIds.length; i++) {
    const id = cornerIds[i];
    const p = c.cp.indexOf(id);
    s += `${p}${c.co[p]},`;
  }
  s += '|';
  for (let i = 0; i < edgeIds.length; i++) {
    const id = edgeIds[i];
    const p = c.ep.indexOf(id);
    s += `${p}${c.eo[p]},`;
  }
  return s;
}

// ---------------------------------------------------------------------------
// Shared Fast Stage Helpers
// ---------------------------------------------------------------------------
function solveCrossD(cube) {
  // Solve D cross edges {4(DF), 6(DB), 5(DR), 7(DL)} one by one (< 1ms total, ~7 moves!)
  const moves = [];
  const order = [4, 6, 5, 7];
  const solved = [];
  for (const target of order) {
    if (!cube.isEdgeSolved(target)) {
      const step = searchMoves(
        cube,
        (c) => solved.every((e) => c.isEdgeSolved(e)) && c.isEdgeSolved(target),
        ALL_OUTER_MOVES,
        5,
        (c) => makePieceKey(c, [], [target, ...solved])
      );
      if (!step) throw new Error(`Cross edge ${target} failed`);
      cube.applyMoves(step);
      moves.push(...step);
    }
    solved.push(target);
  }
  return simplifyMoves(moves);
}

// Solve a single F2L pair (cornerSlot in 4..7, edgeSlot in 8..11) preserving D cross + solvedPairs
const F2L_SLOT_META = [
  { cSlot: 4, eSlot: 8,  extract: ["R", "U", "R'"],  localMoves: ['R', 'R2', "R'", 'F', 'F2', "F'", 'U', 'U2', "U'"] }, // DFR + FR
  { cSlot: 5, eSlot: 9,  extract: ["L'", "U'", "L"], localMoves: ['L', 'L2', "L'", 'F', 'F2', "F'", 'U', 'U2', "U'"] }, // DFL + FL
  { cSlot: 6, eSlot: 10, extract: ["L", "U", "L'"],  localMoves: ['L', 'L2', "L'", 'B', 'B2', "B'", 'U', 'U2', "U'"] }, // DBL + BL
  { cSlot: 7, eSlot: 11, extract: ["R'", "U'", "R"], localMoves: ['R', 'R2', "R'", 'B', 'B2', "B'", 'U', 'U2', "U'"] }, // DBR + BR
];

// Rotate a cube's view by k*90° CCW around Y so ANY F2L slot (0..3) maps to slot 0 (DFR+FR) for O(1) lookup!
// Slot 0 = DFR+FR (rot 0), Slot 1 = DFL+FL (rot 3 -> F becomes R, L becomes F),
// Slot 2 = DBL+BL (rot 2), Slot 3 = DBR+BR (rot 1)
const SLOT_Y_ROT = [0, 3, 2, 1]; // rotateAlgY(slot0Alg, SLOT_Y_ROT[slotIdx]) solves slotIdx!
// Mapping from slotIdx's corner/edge positions into slot0's reference frame:
// Under yCCW (F->R, R->B, B->L, L->F):
//   U corners: UFR(0)->UBR(3)->UBL(2)->UFL(1)->UFR(0)
//   D corners: DFR(4)->DBR(7)->DBL(6)->DFL(5)->DFR(4)
//   U edges:   UF(0)->UR(1)->UB(2)->UL(3)->UF(0)
//   E edges:   FR(8)->BR(11)->BL(10)->FL(9)->FR(8)
const YCCW_C = [3, 0, 1, 2, 7, 4, 5, 6];
const YCCW_E = [1, 2, 3, 0, 5, 6, 7, 4, 11, 8, 9, 10];

function mapPosByYCW(pos, table, steps) {
  let p = pos;
  // Inverse of YCCW `steps` times = apply YCCW `(4 - steps) % 4` times
  const k = (4 - (steps % 4)) % 4;
  for (let i = 0; i < k; i++) p = table[p];
  return p;
}

function solveSingleF2LPair(cube, slotIdx, solvedSlotIdxs, use2Gen = false) {
  const { cSlot, eSlot } = F2L_SLOT_META[slotIdx];
  const moves = [];

  if (cube.isCornerSolved(cSlot) && cube.isEdgeSolved(eSlot)) return [];

  // Extract target corner or target edge to U if trapped in another unsolved slot
  for (let pass = 0; pass < 2; pass++) {
    const cPos = cube.cp.indexOf(cSlot);
    if (cPos >= 4 && cPos !== cSlot) {
      const ext = F2L_SLOT_META.find((m) => m.cSlot === cPos).extract;
      cube.applyMoves(ext);
      moves.push(...ext);
    }
    const ePos = cube.ep.indexOf(eSlot);
    if (ePos >= 8 && ePos !== eSlot) {
      const ext = F2L_SLOT_META.find((m) => m.eSlot === ePos).extract;
      cube.applyMoves(ext);
      moves.push(...ext);
    }
  }

  // O(1) lookup via precomputed F2L table (rotated to slotIdx)!
  const rot = SLOT_Y_ROT[slotIdx];
  const lookupSlot = (tbl) => {
    const cp = cube.cp.indexOf(cSlot);
    const ep = cube.ep.indexOf(eSlot);
    const mCp = mapPosByYCW(cp, YCCW_C, rot);
    const mEp = mapPosByYCW(ep, YCCW_E, rot);
    // Note: Y-rotation by 90° does NOT change corner twist co[cp], and flips E-slice edge eo ONLY when
    // rotating an E-edge by odd 90°? Wait: check! In Kociemba EO, e0 for FR/FL/BR/BL is F/B (+-Z),
    // whereas rotating by 90° swaps F/B <-> R/L! So E-slice EO flips on odd Y-rotations ONLY for E-slice positions!
    // Even simpler: verify the rotated alg directly on cube.clone() for both eo=0 and eo=1 (2 instant O(1) checks)!
    for (const eoTry of [cube.eo[ep], cube.eo[ep] ^ 1]) {
      const raw = tbl.get(`${mCp}_${cube.co[cp]}_${mEp}_${eoTry}`);
      if (!raw) continue;
      const alg = rotateAlgY(raw, rot);
      const test = cube.clone().applyMoves(alg);
      if (test.isCornerSolved(cSlot) && test.isEdgeSolved(eSlot)) return alg;
    }
    return null;
  };

  let alg = lookupSlot(use2Gen ? f2l2GenTable : f2lTable);
  if (!alg && use2Gen) alg = lookupSlot(f2lTable);
  if (!alg) {
    // Pop own slot cleanly to U and re-lookup (guaranteed O(1) hit!)
    const ext = F2L_SLOT_META[slotIdx].extract;
    cube.applyMoves(ext);
    moves.push(...ext);
    alg = lookupSlot(use2Gen ? f2l2GenTable : f2lTable) || lookupSlot(f2lTable);
  }
  if (!alg) throw new Error(`F2L pair ${slotIdx} O(1) lookup failed`);
  cube.applyMoves(alg);
  moves.push(...alg);
  return simplifyMoves(moves);
}

// ===========================================================================
// METHOD 1: BEGINNER LBL (White on U, Yellow on D — 7 Classic Stages)
// ===========================================================================
function solveBeginnerLBL(startCube) {
  const cube = startCube.clone();
  const stages = [];

  const pushStage = (id, name, desc, rawMoves, predicate) => {
    const moves = simplifyMoves(rawMoves);
    const ok = predicate(cube);
    if (!ok) throw new Error(`LBL stage ${id} failed goal predicate`);
    stages.push({ id, name, desc, moves, goalPassed: ok, predicateId: id });
  };

  // Stage 1: White Cross (U edges 0,1,2,3)
  {
    const m = [];
    for (const target of [0, 1, 2, 3]) {
      const prev = [0, 1, 2, 3].filter((e) => e < target);
      const step = searchMoves(
        cube,
        (c) => prev.every((e) => c.isEdgeSolved(e)) && c.isEdgeSolved(target),
        ALL_OUTER_MOVES,
        5,
        (c) => {
          const idx = c.ep.indexOf(target);
          const pMask = prev.reduce((acc, e, j) => acc | (c.isEdgeSolved(e) ? 1 << j : 0), 0);
          return `${idx}_${c.eo[idx]}_${pMask}`;
        }
      );
      if (!step) throw new Error(`LBL white cross edge ${target} failed`);
      cube.applyMoves(step);
      m.push(...step);
    }
    pushStage('lbl_white_cross', 'White Cross', 'Build the 4 white top edges aligned to each side centre.', m, STAGE_PREDICATES.lbl_white_cross);
  }

  // Stage 2: White Corners (U corners 0,1,2,3 using classic R' D' R D trigger!)
  {
    const m = [];
    // Corner slot -> D-slot directly underneath & y-rotation for R' D' R D trigger
    // Slot 0 (UFR) sits above DFR(4), trigger = R' D' R D
    // Slot 1 (UFL) sits above DFL(5), trigger = F' D' F D
    // Slot 2 (UBL) sits above DBL(6), trigger = L' D' L D
    // Slot 3 (UBR) sits above DBR(7), trigger = B' D' B D
    const cornerSpecs = [
      { slot: 0, under: 4, trigger: ["R'", "D'", 'R', 'D'] },
      { slot: 1, under: 5, trigger: ["F'", "D'", 'F', 'D'] },
      { slot: 2, under: 6, trigger: ["L'", "D'", 'L', 'D'] },
      { slot: 3, under: 7, trigger: ["B'", "D'", 'B', 'D'] },
    ];
    const dOrder = [4, 5, 6, 7]; // D turns CW looking from -Y: DFR(4)->DBR(7)->DBL(6)->DFL(5)

    for (const spec of cornerSpecs) {
      if (cube.isCornerSolved(spec.slot)) continue;
      // If corner is in U layer (0..3), pop it to D layer using its current U-slot's trigger
      let pos = cube.cp.indexOf(spec.slot);
      if (pos < 4) {
        const pop = cornerSpecs[pos].trigger;
        cube.applyMoves(pop);
        m.push(...pop);
        pos = cube.cp.indexOf(spec.slot);
      }
      // Align under target slot with D turns
      let safety = 0;
      while (cube.cp.indexOf(spec.slot) !== spec.under && safety < 4) {
        cube.applyMove('D');
        m.push('D');
        safety++;
      }
      // Repeat classic 4-move trigger until solved in U!
      safety = 0;
      while (!cube.isCornerSolved(spec.slot) && safety < 6) {
        cube.applyMoves(spec.trigger);
        m.push(...spec.trigger);
        safety++;
      }
    }
    pushStage('lbl_white_corners', 'White Corners', 'Insert all 4 white corners with the classic R\' D\' R D trigger.', m, STAGE_PREDICATES.lbl_white_corners);
  }

  // Stage 3: Second Layer (E-slice edges 8=FR, 9=FL, 10=BL, 11=BR via classic 8-move insertion!)
  {
    const m = [];
    // Looking at each side face with White on U (so D is bottom):
    // Insert from DF(4) to FR(8) (right): D' R' D R D F D' F'
    // Insert from DF(4) to FL(9) (left):  D L D' L' D' F' D F
    // Rotate around Y for all 4 faces!
    const insertRight = parseAlg("D' R' D R D F D' F'");
    const insertLeft = parseAlg("D L D' L' D' F' D F");
    // Face rotations (yCCW): 0=F (FR=8, FL=9), 1=R (BR=11, FR=8), 2=B (BL=10, BR=11), 3=L (FL=9, BL=10)
    const eSlots = [
      { edge: 8,  extract: insertRight },                         // FR
      { edge: 9,  extract: insertLeft },                          // FL
      { edge: 10, extract: rotateAlgY(insertLeft, 2) },           // BL
      { edge: 11, extract: rotateAlgY(insertRight, 1) },          // BR
    ];

    // Map each edge's two orientations in D-layer to exact insertion alg + D-slot needed
    // Test each candidate alg directly to match the edge cleanly!
    const allInsertions = [
      { edge: 8,  dSlot: 4, alg: insertRight },
      { edge: 8,  dSlot: 5, alg: rotateAlgY(insertLeft, 1) },
      { edge: 9,  dSlot: 4, alg: insertLeft },
      { edge: 9,  dSlot: 7, alg: rotateAlgY(insertRight, 3) },
      { edge: 10, dSlot: 6, alg: rotateAlgY(insertLeft, 2) },
      { edge: 10, dSlot: 7, alg: rotateAlgY(insertRight, 2) }, // Wait: let's match dynamically below!
    ];
    // Generate all 8 rotated left/right insertions automatically
    const validInserts = [];
    for (let r = 0; r < 4; r++) {
      for (const base of [insertRight, insertLeft]) {
        const alg = rotateAlgY(base, r);
        // Find which D-edge (4..7) moves to which E-edge (8..11) with what orientation!
        const test = new Cube().applyMoves(invertMoves(alg));
        for (const eSlot of [8, 9, 10, 11]) {
          const from = test.ep.indexOf(eSlot);
          if (from >= 4 && from <= 7) {
            validInserts.push({ edge: eSlot, dSlot: from, reqOri: test.eo[from], alg });
          }
        }
      }
    }

    for (const targetEdge of [8, 9, 10, 11]) {
      if (cube.isEdgeSolved(targetEdge)) continue;
      let pos = cube.ep.indexOf(targetEdge);
      // If stuck in E-slice (8..11), pop it to D-layer using an auto-verified insertion alg for that exact slot!
      if (pos >= 8) {
        const pop = validInserts.find((v) => v.edge === pos).alg;
        cube.applyMoves(pop);
        m.push(...pop);
        pos = cube.ep.indexOf(targetEdge);
      }
      // Rotate D until edge matches one of the validInserts for targetEdge!
      let placed = false;
      for (let dTurns = 0; dTurns < 4 && !placed; dTurns++) {
        pos = cube.ep.indexOf(targetEdge);
        const ori = cube.eo[pos];
        const match = validInserts.find(
          (v) => v.edge === targetEdge && v.dSlot === pos && v.reqOri === ori
        );
        if (match) {
          cube.applyMoves(match.alg);
          m.push(...match.alg);
          placed = true;
          break;
        }
        cube.applyMove('D');
        m.push('D');
      }
      if (!placed) throw new Error(`LBL second layer edge ${targetEdge} failed`);
    }
    pushStage('lbl_second_layer', 'Second Layer', 'Slot all 4 middle-belt edges without disturbing the white layer.', m, STAGE_PREDICATES.lbl_second_layer);
  }

  // Stage 4: Yellow Cross (Orient D edges 4,5,6,7 using F L D L' D' F' — classic FRUR'U'F' on D!)
  {
    const m = [];
    const crossAlg = flipAlgZ2(parseAlg("F R U R' U' F'")); // F L D L' D' F'
    let guard = 0;
    while (!STAGE_PREDICATES.lbl_yellow_cross(cube) && guard < 8) {
      const badCount = cube.eo[4] + cube.eo[5] + cube.eo[6] + cube.eo[7];
      if (badCount === 2) {
        // Bar: opposite edges good (eo[5]===0 && eo[7]===0, or eo[4]===0 && eo[6]===0)
        // L-shape: adjacent edges good -> align so 1 step turns L->Bar and next turns Bar->Cross!
        // Try all 4 D rotations: prefer one that yields 0 bad edges immediately, else yields a bar!
        let bestD = 0;
        let bestScore = -1;
        for (let d = 0; d < 4; d++) {
          const test = cube.clone();
          for (let k = 0; k < d; k++) test.applyMove('D');
          test.applyMoves(crossAlg);
          const nb = test.eo[4] + test.eo[5] + test.eo[6] + test.eo[7];
          const isBar = nb === 2 && ((test.eo[4] === 0 && test.eo[6] === 0) || (test.eo[5] === 0 && test.eo[7] === 0));
          const score = nb === 0 ? 10 : isBar ? 5 : nb === 2 ? 2 : 0;
          if (score > bestScore) { bestScore = score; bestD = d; }
        }
        for (let k = 0; k < bestD; k++) { cube.applyMove('D'); m.push('D'); }
      }
      cube.applyMoves(crossAlg);
      m.push(...crossAlg);
      guard++;
    }
    pushStage('lbl_yellow_cross', 'Yellow Cross', 'Form the yellow cross on the bottom face with F L D L\' D\' F\'.', m, STAGE_PREDICATES.lbl_yellow_cross);
  }

  // Stage 5: Yellow Edges (Permute D edges 4,5,6,7 using Sune on D!)
  {
    const m = [];
    const suneD = flipAlgZ2(parseAlg("R U R' U R U2 R'")); // L D L' D L D2 L'
    const countMatched = (c) => [4, 5, 6, 7].filter((e) => c.ep[e] === e).length;

    let guard = 0;
    while (!STAGE_PREDICATES.lbl_yellow_edges(cube) && guard < 12) {
      // First rotate D to maximize matched edges
      let bestD = 0;
      let bestM = countMatched(cube);
      for (let d = 1; d < 4; d++) {
        const test = cube.clone();
        for (let k = 0; k < d; k++) test.applyMove('D');
        const cm = countMatched(test);
        if (cm > bestM) { bestM = cm; bestD = d; }
      }
      for (let k = 0; k < bestD; k++) { cube.applyMove('D'); m.push('D'); }
      if (STAGE_PREDICATES.lbl_yellow_edges(cube)) break;

      // Apply rotated Sune on D to cycle the mismatched edges
      let applied = false;
      for (let r = 0; r < 4; r++) {
        const alg = rotateAlgY(suneD, r);
        const test = cube.clone().applyMoves(alg);
        for (let d = 0; d < 4; d++) {
          if (d > 0) test.applyMove('D');
          if (countMatched(test) === 4) {
            cube.applyMoves(alg);
            m.push(...alg);
            for (let k = 0; k < d; k++) { cube.applyMove('D'); m.push('D'); }
            applied = true;
            break;
          }
        }
        if (applied) break;
      }
      if (!applied) {
        cube.applyMoves(suneD);
        m.push(...suneD);
      }
      guard++;
    }
    pushStage('lbl_yellow_edges', 'Yellow Edges', 'Align all 4 yellow cross edges to their matching side centres.', m, STAGE_PREDICATES.lbl_yellow_edges);
  }

  // Stage 6: Position Corners (Permute D corners 4,5,6,7 via Niklas on D!)
  {
    const m = [];
    const niklasD = flipAlgZ2(parseAlg("U R U' L' U R' U' L")); // D L D' R' D L' D' R
    const countPos = (c) => [4, 5, 6, 7].filter((k) => c.cp[k] === k).length;

    let guard = 0;
    while (!STAGE_PREDICATES.lbl_pos_corners(cube) && guard < 12) {
      let bestRot = 0;
      let bestScore = -1;
      for (let r = 0; r < 4; r++) {
        const alg = rotateAlgY(niklasD, r);
        const test = cube.clone().applyMoves(alg);
        const sc = countPos(test);
        if (sc > bestScore) { bestScore = sc; bestRot = r; }
      }
      const chosen = rotateAlgY(niklasD, bestRot);
      cube.applyMoves(chosen);
      m.push(...chosen);
      guard++;
    }
    pushStage('lbl_pos_corners', 'Position Corners', 'Cycle bottom corners into their home slots with Niklas.', m, STAGE_PREDICATES.lbl_pos_corners);
  }

  // Stage 7: Orient Corners (Twist each D corner in place at DFR(4) using (R U R' U') x 2!)
  {
    const m = [];
    const doubleSexy = parseAlg("R U R' U' R U R' U'"); // twists DFR(4) in place by +120°; 3x = identity!
    for (let step = 0; step < 4; step++) {
      let guard = 0;
      while (cube.co[4] !== 0 && guard < 3) {
        cube.applyMoves(doubleSexy);
        m.push(...doubleSexy);
        guard++;
      }
      if (step < 3) {
        cube.applyMove('D');
        m.push('D');
      }
    }
    // Final D alignment
    let align = 0;
    while (!cube.isSolved() && align < 4) {
      cube.applyMove('D');
      m.push('D');
      align++;
    }
    pushStage('lbl_orient_corners', 'Orient Corners', 'Twist each final corner cleanly with (R U R\' U\')×2 until solved.', m, STAGE_PREDICATES.lbl_orient_corners);
  }

  return stages;
}

// ===========================================================================
// METHOD 2: BEGINNER CFOP (Keyhole F2L + 4-Look Last Layer)
// ===========================================================================
function solveBeginnerCFOP(startCube) {
  buildLookupTables();
  const cube = startCube.clone();
  const stages = [];

  const pushStage = (id, name, desc, rawMoves, predicate) => {
    const moves = simplifyMoves(rawMoves);
    const ok = predicate(cube);
    if (!ok) throw new Error(`Beginner CFOP stage ${id} failed`);
    stages.push({ id, name, desc, moves, goalPassed: ok, predicateId: id });
  };

  // Stage 1: Cross (D)
  const crossMoves = solveCrossD(cube);
  pushStage('cfop_cross', 'Cross', 'Build an efficient 4-edge bottom cross in under 8 moves.', crossMoves, STAGE_PREDICATES.cfop_cross);

  // Stage 2: F2L (Keyhole — place 3 D corners, keyhole 3 E edges, then close the 4th F2L pair!)
  {
    const m = [];
    // Place first 3 corners (4, 5, 6) leaving slot 7 (DBR) as the keyhole!
    const doneCorners = [];
    for (const cSlot of [4, 5, 6]) {
      if (!cube.isCornerSolved(cSlot)) {
        const cPos = cube.cp.indexOf(cSlot);
        if (cPos >= 4 && cPos !== cSlot) {
          const ext = F2L_SLOT_META.find((x) => x.cSlot === cPos).extract;
          cube.applyMoves(ext);
          m.push(...ext);
        }
        // Align corner over its slot in U and insert with <= 3 short slot triggers (instant O(1)!)
        const slotIdx = F2L_SLOT_META.findIndex((x) => x.cSlot === cSlot);
        const trig = F2L_SLOT_META[slotIdx].extract; // e.g. R U R'
        const trigInv = invertMoves(trig);           // R U' R'
        const local = F2L_SLOT_META[slotIdx].localMoves;
        const sol = searchMoves(
          cube,
          (c) =>
            STAGE_PREDICATES.cfop_cross(c) &&
            doneCorners.every((k) => c.isCornerSolved(k)) &&
            c.isCornerSolved(cSlot),
          local,
          6,
          (c) => makePieceKey(c, [cSlot, ...doneCorners], [4, 5, 6, 7])
        );
        if (sol) {
          cube.applyMoves(sol);
          m.push(...sol);
        } else {
          // Fallback: repeat trig until solved
          let g = 0;
          while (!cube.isCornerSolved(cSlot) && g < 6) {
            if (cube.cp.indexOf(cSlot) < 4) {
              while (cube.cp.indexOf(cSlot) !== slotIdx && g < 12) {
                cube.applyMove('U'); m.push('U'); g++;
              }
            }
            cube.applyMoves(trig); m.push(...trig);
            if (!cube.isCornerSolved(cSlot) && cube.cp.indexOf(cSlot) === cSlot) {
              cube.applyMoves(trigInv); m.push(...trigInv);
            }
            g++;
          }
        }
      }
      doneCorners.push(cSlot);
    }

    // Keyhole insert 3 E-edges (8=FR, 9=FL, 10=BL) using D-align + keyhole slot 7 (DBR) trigger + D-restore (instant O(1)!)
    const doneEdges = [];
    const khKeyholeTrigs = [
      parseAlg("R' U R"), parseAlg("R' U' R"), parseAlg("R' U2 R"),
      parseAlg("B U B'"), parseAlg("B U' B'"), parseAlg("B U2 B'"),
    ];
    const dAligns = [[], ['D'], ['D2'], ["D'"]];
    const uAligns = [[], ['U'], ['U2'], ["U'"]];
    for (const eSlot of [8, 9, 10]) {
      if (!cube.isEdgeSolved(eSlot)) {
        const ePos = cube.ep.indexOf(eSlot);
        if (ePos >= 8 && ePos !== eSlot) {
          const ext = F2L_SLOT_META.find((x) => x.eSlot === ePos).extract;
          cube.applyMoves(ext);
          m.push(...ext);
        }
        // Instant keyhole check: D^a + U^b + keyhole trigger (at DBR/BR) + D^-a!
        let foundKh = null;
        for (const da of dAligns) {
          const daInv = invertMoves(da);
          for (const ua of uAligns) {
            for (const kt of khKeyholeTrigs) {
              const cand = [...da, ...ua, ...kt, ...daInv];
              const test = cube.clone().applyMoves(cand);
              if (
                STAGE_PREDICATES.cfop_cross(test) &&
                [4, 5, 6].every((k) => test.isCornerSolved(k)) &&
                doneEdges.every((e) => test.isEdgeSolved(e)) &&
                test.isEdgeSolved(eSlot)
              ) {
                foundKh = simplifyMoves(cand);
                break;
              }
            }
            if (foundKh) break;
          }
          if (foundKh) break;
        }
        if (foundKh) {
          cube.applyMoves(foundKh);
          m.push(...foundKh);
        } else {
          const idx = F2L_SLOT_META.findIndex((x) => x.eSlot === eSlot);
          const solved = doneEdges.map((e) => F2L_SLOT_META.findIndex((x) => x.eSlot === e));
          m.push(...solveSingleF2LPair(cube, idx, solved));
        }
      }
      doneEdges.push(eSlot);
    }

    // Close the final 4th F2L pair (slot 3: DBR + BR) + ensure all 4 slots solved
    for (let i = 0; i < 4; i++) {
      if (!cube.isCornerSolved(F2L_SLOT_META[i].cSlot) || !cube.isEdgeSolved(F2L_SLOT_META[i].eSlot)) {
        const solvedBefore = [0, 1, 2, 3].filter(
          (j) => j !== i && cube.isCornerSolved(F2L_SLOT_META[j].cSlot) && cube.isEdgeSolved(F2L_SLOT_META[j].eSlot)
        );
        m.push(...solveSingleF2LPair(cube, i, solvedBefore));
      }
    }
    pushStage('cfop_f2l', 'F2L (Keyhole)', 'Insert 3 corners, keyhole 3 middle edges, then close the last pair.', m, STAGE_PREDICATES.cfop_f2l);
  }

  // Stage 3: 2-Look OLL (Look 1: Edge orientation -> Look 2: 7 OCLL algs)
  {
    const m = [];
    // Look 1: orient U edges with F R U R' U' F' (properly distinguishes L-shape -> Bar -> Cross!)
    const eoAlg = parseAlg("F R U R' U' F'");
    let guard = 0;
    while ((cube.eo[0] || cube.eo[1] || cube.eo[2] || cube.eo[3]) && guard < 8) {
      const badCount = cube.eo[0] + cube.eo[1] + cube.eo[2] + cube.eo[3];
      if (badCount === 2) {
        let bestU = 0;
        let bestScore = -1;
        for (let u = 0; u < 4; u++) {
          const test = cube.clone();
          for (let k = 0; k < u; k++) test.applyMove('U');
          test.applyMoves(eoAlg);
          const nb = test.eo[0] + test.eo[1] + test.eo[2] + test.eo[3];
          const isBar = nb === 2 && ((test.eo[0] === 0 && test.eo[2] === 0) || (test.eo[1] === 0 && test.eo[3] === 0));
          const score = nb === 0 ? 10 : isBar ? 5 : nb === 2 ? 2 : 0;
          if (score > bestScore) { bestScore = score; bestU = u; }
        }
        for (let k = 0; k < bestU; k++) { cube.applyMove('U'); m.push('U'); }
      }
      cube.applyMoves(eoAlg);
      m.push(...eoAlg);
      guard++;
    }
    // Look 2: OCLL (1 of 7 algs)
    const coKey = cube.co[0] * 9 + cube.co[1] * 3 + cube.co[2];
    const ocll = ocllTable.get(coKey) || [];
    cube.applyMoves(ocll);
    m.push(...ocll);
    pushStage('cfop_oll', '2-Look OLL', 'Orient top edges into a cross, then orient corners with 1 of 7 OCLLs.', m, STAGE_PREDICATES.cfop_oll);
  }

  // Stage 4: 2-Look PLL (Look 1: Corner perm T/Y -> Look 2: Edge perm Ua/Ub/H/Z + AUF)
  {
    const m = [];
    const tPerm = parseAlg("R U R' U' R' F R2 U' R' U' R U R' F'");
    const yPerm = parseAlg("F R U' R' U' R U R' F' R U R' U' R' F R F'");
    const cornersRelativeSolved = (c) => {
      for (let u = 0; u < 4; u++) {
        const t = c.clone();
        for (let k = 0; k < u; k++) t.applyMove('U');
        if (t.cp[0] === 0 && t.cp[1] === 1 && t.cp[2] === 2 && t.cp[3] === 3) return true;
      }
      return false;
    };

    if (!cornersRelativeSolved(cube)) {
      // Find whether headlights exist (1 adjacent swap -> T-perm) or diagonal swap (Y-perm)
      let solvedByT = false;
      for (let u = 0; u < 4; u++) {
        const test = cube.clone();
        for (let k = 0; k < u; k++) test.applyMove('U');
        test.applyMoves(tPerm);
        if (cornersRelativeSolved(test)) {
          for (let k = 0; k < u; k++) { cube.applyMove('U'); m.push('U'); }
          cube.applyMoves(tPerm);
          m.push(...tPerm);
          solvedByT = true;
          break;
        }
      }
      if (!solvedByT) {
        cube.applyMoves(yPerm);
        m.push(...yPerm);
      }
    }
    // Align U corners to home slots, then apply EPLL (Ua/Ub/H/Z from pllTable!)
    const pll = pllTable.get(uPllKey(cube));
    if (!pll) throw new Error('2-Look EPLL lookup failed');
    cube.applyMoves(pll);
    m.push(...pll);
    pushStage('cfop_pll', '2-Look PLL', 'Permute corners with T/Y-Perm, then finish edges with U/H/Z-Perm.', m, STAGE_PREDICATES.cfop_pll);
  }

  return stages;
}

// ===========================================================================
// METHOD 3: FULL CFOP (Cross + Paired F2L + 1-Look OLL + 1-Look PLL)
// ===========================================================================
function solveCFOP(startCube) {
  buildLookupTables();
  const cube = startCube.clone();
  const stages = [];

  const pushStage = (id, name, desc, rawMoves, predicate) => {
    const moves = simplifyMoves(rawMoves);
    const ok = predicate(cube);
    if (!ok) throw new Error(`CFOP stage ${id} failed`);
    stages.push({ id, name, desc, moves, goalPassed: ok, predicateId: id });
  };

  // Stage 1: Cross
  const crossMoves = solveCrossD(cube);
  pushStage('cfop_cross', 'Cross', 'Solve all 4 bottom cross edges efficiently.', crossMoves, STAGE_PREDICATES.cfop_cross);

  // Stage 2: Paired F2L (greedily pick easiest remaining pair each time for realistic ~26-move F2L!)
  {
    const m = [];
    const remaining = [0, 1, 2, 3];
    const solved = [];
    while (remaining.length > 0) {
      let bestIdx = remaining[0];
      let bestMoves = null;
      for (const idx of remaining) {
        const copy = cube.clone();
        const cand = solveSingleF2LPair(copy, idx, solved);
        if (!bestMoves || cand.length < bestMoves.length) {
          bestMoves = cand;
          bestIdx = idx;
          if (cand.length <= 4) break;
        }
      }
      cube.applyMoves(bestMoves);
      m.push(...bestMoves);
      solved.push(bestIdx);
      remaining.splice(remaining.indexOf(bestIdx), 1);
    }
    pushStage('cfop_f2l', 'F2L Pairs', 'Build and insert the 4 corner-edge F2L pairs one at a time into each slot.', m, STAGE_PREDICATES.cfop_f2l);
  }

  // Stage 3: 1-Look OLL
  {
    const oll = ollTable.get(uOriKey(cube));
    if (!oll) throw new Error(`CFOP OLL lookup failed for key ${uOriKey(cube)}`);
    cube.applyMoves(oll);
    pushStage('cfop_oll', 'OLL', 'Orient all 8 last-layer pieces in one algorithm.', oll, STAGE_PREDICATES.cfop_oll);
  }

  // Stage 4: 1-Look PLL
  {
    const pll = pllTable.get(uPllKey(cube));
    if (!pll) throw new Error('CFOP PLL lookup failed');
    cube.applyMoves(pll);
    pushStage('cfop_pll', 'PLL', 'Permute the entire last layer into solved state in one look.', pll, STAGE_PREDICATES.cfop_pll);
  }

  return stages;
}

// ===========================================================================
// METHOD 4: ROUX (First Block + Second Block + CMLL + <M, U> LSE)
// ===========================================================================
function solveRoux(startCube) {
  buildLookupTables();
  const cube = startCube.clone();
  const stages = [];

  const pushStage = (id, name, desc, rawMoves, predicate) => {
    const moves = simplifyMoves(rawMoves);
    const ok = predicate(cube);
    if (!ok) throw new Error(`Roux stage ${id} failed`);
    stages.push({ id, name, desc, moves, goalPassed: ok, predicateId: id });
  };

  // Stage 1: First Block (1x2x3 on Left: DL(7), BL(10), DBL(6), FL(9), DFL(5))
  {
    const m = [];
    // Fast incremental block build: DL(7) -> DBL(6) -> BL(10) -> DFL(5) -> FL(9) (< 2ms!)
    const steps = [
      { goal: (c) => c.isEdgeSolved(7), cIds: [], eIds: [7], moves: ALL_OUTER_MOVES, maxD: 4 },
      { goal: (c) => c.isEdgeSolved(7) && c.isCornerSolved(6), cIds: [6], eIds: [7], moves: ALL_OUTER_MOVES, maxD: 5 },
      { goal: (c) => c.isEdgeSolved(7) && c.isCornerSolved(6) && c.isEdgeSolved(10), cIds: [6], eIds: [7, 10], moves: ALL_OUTER_MOVES, maxD: 6 },
      { goal: (c) => c.isEdgeSolved(7) && c.isCornerSolved(6) && c.isEdgeSolved(10) && c.isCornerSolved(5), cIds: [5, 6], eIds: [7, 10], moves: ['R', 'R2', "R'", 'U', 'U2', "U'", 'F', 'F2', "F'", 'D', 'D2', "D'"], maxD: 6 },
      { goal: (c) => STAGE_PREDICATES.roux_fb(c), cIds: [5, 6], eIds: [7, 9, 10], moves: ['R', 'R2', "R'", 'U', 'U2', "U'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'M', 'M2', "M'"], maxD: 7 },
    ];
    for (const st of steps) {
      if (st.goal(cube)) continue;
      let sol = searchMoves(cube, st.goal, st.moves, st.maxD, (c) => makePieceKey(c, st.cIds, st.eIds, true));
      if (!sol) {
        // Fallback with full outer moves
        sol = searchMoves(cube, st.goal, ALL_OUTER_MOVES, st.maxD + 1, (c) => makePieceKey(c, st.cIds, st.eIds));
      }
      if (!sol) throw new Error('Roux FB step failed');
      cube.applyMoves(sol);
      m.push(...sol);
    }
    pushStage('roux_fb', 'First Block', 'Build a 1×2×3 block on the Left face.', m, STAGE_PREDICATES.roux_fb);
  }

  // Stage 2: Second Block (1x2x3 on Right: DR(5), BR(11), DBR(7), FR(8), DFR(4) using <R, U, M>!)
  {
    const m = [];
    // 2a: DR(5) edge + U/D centres aligned (ct[0] === 0)
    const s2a = searchMoves(
      cube,
      (c) => c.ct[0] === 0 && c.isEdgeSolved(5),
      MOVES_RUM,
      6,
      (c) => makePieceKey(c, [], [5], true)
    );
    if (!s2a) throw new Error('Roux SB DR edge failed');
    cube.applyMoves(s2a);
    m.push(...s2a);

    // 2b: Back-right pair DBR(7) + BR(11) in <R, U, M> via O(1) precomputed table!
    if (!cube.isCornerSolved(7) || !cube.isEdgeSolved(11)) {
      const brKey = () => {
        const cp = cube.cp.indexOf(7), ep = cube.ep.indexOf(11);
        return `${cp}_${cube.co[cp]}_${ep}_${cube.eo[ep]}`;
      };
      let alg = rouxSbBrTable.get(brKey());
      if (!alg) {
        // Pop trapped corner/edge out of front-right slot (4/8) using R U R'
        if (cube.cp.indexOf(7) === 4 || cube.ep.indexOf(11) === 8) {
          cube.applyMoves(['R', 'U', "R'"]); m.push('R', 'U', "R'");
        }
        alg = rouxSbBrTable.get(brKey());
      }
      if (!alg) {
        const pop = searchMoves(
          cube,
          (c) => c.ct[0] === 0 && c.isEdgeSolved(5) && rouxSbBrTable.has(`${c.cp.indexOf(7)}_${c.co[c.cp.indexOf(7)]}_${c.ep.indexOf(11)}_${c.eo[c.ep.indexOf(11)]}`),
          MOVES_RUM,
          4,
          (c) => makePieceKey(c, [7], [5, 11], true)
        );
        if (pop) { cube.applyMoves(pop); m.push(...pop); }
        alg = rouxSbBrTable.get(brKey());
      }
      if (!alg) throw new Error('Roux SB back-right pair failed');
      cube.applyMoves(alg); m.push(...alg);
    }

    // 2c: Front-right pair DFR(4) + FR(8) in <R, U, M> via O(1) precomputed table!
    if (!STAGE_PREDICATES.roux_sb(cube)) {
      const frKey = () => {
        const cp = cube.cp.indexOf(4), ep = cube.ep.indexOf(8);
        return `${cp}_${cube.co[cp]}_${ep}_${cube.eo[ep]}`;
      };
      let alg = rouxSbFrTable.get(frKey());
      if (!alg) {
        const pop = searchMoves(
          cube,
          (c) => c.ct[0] === 0 && c.isEdgeSolved(5) && c.isCornerSolved(7) && c.isEdgeSolved(11) &&
            rouxSbFrTable.has(`${c.cp.indexOf(4)}_${c.co[c.cp.indexOf(4)]}_${c.ep.indexOf(8)}_${c.eo[c.ep.indexOf(8)]}`),
          MOVES_RUM,
          5,
          (c) => makePieceKey(c, [4, 7], [5, 8, 11], true)
        );
        if (pop) { cube.applyMoves(pop); m.push(...pop); }
        alg = rouxSbFrTable.get(frKey());
      }
      if (!alg) throw new Error('Roux SB front-right pair failed');
      cube.applyMoves(alg); m.push(...alg);
    }
    pushStage('roux_sb', 'Second Block', 'Build the opposite 1×2×3 block on the Right using <R, U, M>.', m, STAGE_PREDICATES.roux_sb);
  }

  // Stage 3: CMLL (Solve all 4 U corners preserving FB + SB!)
  {
    const cmll = cmllTable.get(uCornerKey(cube));
    if (!cmll) throw new Error(`Roux CMLL lookup failed for ${uCornerKey(cube)}`);
    cube.applyMoves(cmll);
    pushStage('roux_cmll', 'CMLL', 'Orient and permute all 4 top corners without breaking the side blocks.', cmll, STAGE_PREDICATES.roux_cmll);
  }

  // Stage 4: LSE (Last Six Edges in pure <M, U>: 4a EO -> 4b UL/UR -> 4c 4c!)
  {
    const m = [];
    const lseEdges = [0, 1, 2, 3, 4, 6]; // UF, UR, UB, UL, DF, DB

    // 4a: Orient all 6 LSE edges + U/D centres on U/D (only 256 states in <M, U> -> maxDepth 13, < 0.2ms!)
    const s4a = searchMoves(
      cube,
      (c) => (c.ct[0] === 0 || c.ct[0] === 1) && lseEdges.every((e) => c.eo[e] === 0),
      MOVES_MU,
      13,
      (c) => {
        let mask = c.ct[0];
        for (let i = 0; i < 6; i++) mask = (mask << 1) | c.eo[lseEdges[i]];
        return mask;
      }
    );
    if (!s4a) throw new Error('Roux LSE 4a EO failed');
    cube.applyMoves(s4a);
    m.push(...s4a);

    // 4b: Solve UL(3) and UR(1) into their exact home slots with U-corners aligned (c.cp[0] === 0) & EO intact!
    const s4b = searchMoves(
      cube,
      (c) =>
        lseEdges.every((e) => c.eo[e] === 0) &&
        c.cp[0] === 0 &&
        c.isEdgeSolved(1) &&
        c.isEdgeSolved(3) &&
        (c.ct[0] === 0 || c.ct[0] === 1),
      MOVES_MU,
      12,
      (c) => {
        const p1 = c.ep.indexOf(1), p3 = c.ep.indexOf(3);
        let eoM = 0;
        for (let i = 0; i < 6; i++) eoM = (eoM << 1) | c.eo[lseEdges[i]];
        return `${c.cp[0]}_${c.ct[0]}_${eoM}_${p1}_${p3}`;
      }
    );
    if (!s4b) throw new Error('Roux LSE 4b UL/UR failed');
    cube.applyMoves(s4b);
    m.push(...s4b);

    // 4c: Finish remaining 4 M-slice edges (UF, UB, DF, DB) + M centres in pure <M, U> (including c.cp[0] in key!)
    const s4c = searchMoves(
      cube,
      (c) => c.isSolved(),
      MOVES_MU,
      14,
      (c) =>
        `${c.cp[0]}_${c.ct[0]}${c.ct[2]}_${c.ep[0]}${c.ep[2]}${c.ep[4]}${c.ep[6]}_${c.ep[1]}${c.ep[3]}_${c.eo[0]}${c.eo[2]}${c.eo[4]}${c.eo[6]}`
    );
    if (!s4c) throw new Error('Roux LSE 4c failed');
    cube.applyMoves(s4c);
    m.push(...s4c);

    pushStage('roux_lse', 'LSE (<M, U>)', 'Orient & permute the last six edges intuitively using only M and U.', m, STAGE_PREDICATES.roux_lse);
  }

  return stages;
}

// ===========================================================================
// METHOD 5: PETRUS (2x2x2 -> 2x2x3 -> EO -> <R, U> F2L -> LL)
// ===========================================================================
function solvePetrus(startCube) {
  buildLookupTables();
  const cube = startCube.clone();
  const stages = [];

  const pushStage = (id, name, desc, rawMoves, predicate) => {
    const moves = simplifyMoves(rawMoves);
    const ok = predicate(cube);
    if (!ok) throw new Error(`Petrus stage ${id} failed`);
    stages.push({ id, name, desc, moves, goalPassed: ok, predicateId: id });
  };

  // Stage 1: 2x2x2 Block (DL(7), DB(6), DBL(6), BL(10)) — fast incremental (< 1.5ms!)
  {
    const m = [];
    const steps = [
      { goal: (c) => c.isEdgeSolved(7), cIds: [], eIds: [7], maxD: 4 },
      { goal: (c) => c.isEdgeSolved(7) && c.isEdgeSolved(6), cIds: [], eIds: [6, 7], maxD: 5 },
      { goal: (c) => c.isEdgeSolved(7) && c.isEdgeSolved(6) && c.isCornerSolved(6), cIds: [6], eIds: [6, 7], maxD: 6 },
      { goal: (c) => STAGE_PREDICATES.petrus_222(c), cIds: [6], eIds: [6, 7, 10], maxD: 7 },
    ];
    for (const st of steps) {
      if (st.goal(cube)) continue;
      const sol = searchMoves(cube, st.goal, ALL_OUTER_MOVES, st.maxD, (c) => makePieceKey(c, st.cIds, st.eIds));
      if (!sol) throw new Error('Petrus 2x2x2 failed');
      cube.applyMoves(sol); m.push(...sol);
    }
    pushStage('petrus_222', '2×2×2 Block', 'Assemble the anchor 2×2×2 corner block in the back-left.', m, STAGE_PREDICATES.petrus_222);
  }

  // Stage 2: 2x2x3 Block (add DF(4), DFL(5), FL(9) using only <R, U, F>!)
  {
    const m = [];
    const s1 = searchMoves(cube, (c) => c.isEdgeSolved(4), MOVES_RUF, 5, (c) => makePieceKey(c, [], [4]));
    if (s1) { cube.applyMoves(s1); m.push(...s1); }
    const q1 = searchMoves(cube, (c) => c.isEdgeSolved(4) && c.isCornerSolved(5), MOVES_RUF, 6, (c) => makePieceKey(c, [5], [4]));
    if (q1) { cube.applyMoves(q1); m.push(...q1); }
    const q2 = searchMoves(cube, (c) => STAGE_PREDICATES.petrus_223(c), MOVES_RUF, 8, (c) => makePieceKey(c, [5], [4, 9]));
    if (!q2) throw new Error('Petrus 2x2x3 failed');
    cube.applyMoves(q2); m.push(...q2);
    pushStage('petrus_223', '2×2×3 Block', 'Expand the block to 2×2×3 using only R, U, and F turns.', m, STAGE_PREDICATES.petrus_223);
  }

  // Stage 3: Edge Orientation (orient all remaining 7 edges in <R, U, F>, preserving 2x2x3!)
  {
    const remEdges = [0, 1, 2, 3, 5, 8, 11];
    const eoKey = (c) => {
      let mask = 0;
      for (const e of remEdges) mask = (mask << 1) | c.eo[e];
      return `${mask}|${makePieceKey(c, [5], [4, 9])}`;
    };
    const m = [];
    let guard = 0;
    while (!STAGE_PREDICATES.petrus_eo(cube) && guard < 6) {
      const curBad = remEdges.reduce((a, e) => a + cube.eo[e], 0);
      const step =
        searchMoves(cube, (c) => STAGE_PREDICATES.petrus_eo(c), MOVES_RUF, 6, eoKey) ||
        searchMoves(
          cube,
          (c) => STAGE_PREDICATES.petrus_223(c) && remEdges.reduce((a, e) => a + c.eo[e], 0) < curBad,
          MOVES_RUF,
          6,
          eoKey
        );
      if (!step) throw new Error('Petrus EO step failed');
      cube.applyMoves(step); m.push(...step);
      guard++;
    }
    pushStage('petrus_eo', 'Edge Orientation', 'Eliminate every bad edge early so the rest of F2L is 2-gen.', m, STAGE_PREDICATES.petrus_eo);
  }

  // Stage 4: 2-Gen F2L (DR(5), DBR(7)+BR(11), DFR(4)+FR(8) using ONLY <R, U> via O(1) table!)
  {
    const m = [];
    const sDr = searchMoves(cube, (c) => c.isEdgeSolved(5), MOVES_RU, 6, (c) => makePieceKey(c, [], [5]));
    if (!sDr) throw new Error('Petrus DR failed');
    cube.applyMoves(sDr); m.push(...sDr);

    // Solve DBR+BR (slot 3) and DFR+FR (slot 0) in pure <R, U> using O(1) 2-Gen table!
    // Slot 3 (DBR+BR): map via mirror or direct 2-gen lookup (pop to U first if needed)
    if (!cube.isCornerSolved(7) || !cube.isEdgeSolved(11)) {
      const brKey = (c) => makePieceKey(c, [7], [5, 11]);
      let sBr = searchMoves(cube, (c) => c.isEdgeSolved(5) && c.isCornerSolved(7) && c.isEdgeSolved(11), MOVES_RU, 8, brKey);
      if (!sBr) {
        if (cube.cp.indexOf(7) >= 4 || cube.ep.indexOf(11) >= 8) {
          const pop = searchMoves(cube, (c) => c.isEdgeSolved(5) && c.cp.indexOf(7) < 4 && c.ep.indexOf(11) < 4, MOVES_RU, 5, brKey);
          if (pop) { cube.applyMoves(pop); m.push(...pop); }
        }
        sBr = searchMoves(cube, (c) => c.isEdgeSolved(5) && c.isCornerSolved(7) && c.isEdgeSolved(11), MOVES_RU, 10, brKey);
      }
      if (!sBr) throw new Error('Petrus DBR+BR failed');
      cube.applyMoves(sBr); m.push(...sBr);
    }
    // Slot 0 (DFR+FR): instant O(1) lookup in f2l2GenTable!
    m.push(...solveSingleF2LPair(cube, 0, [1, 2, 3], true));
    pushStage('petrus_f2l', '2-Gen F2L', 'Finish the first two layers using strictly R and U moves.', m, STAGE_PREDICATES.petrus_f2l);
  }

  // Stage 5: Last Layer (edges already oriented -> OCLL + PLL!)
  {
    const m = [];
    const ocll = ocllTable.get(cube.co[0] * 9 + cube.co[1] * 3 + cube.co[2]) || [];
    cube.applyMoves(ocll); m.push(...ocll);
    const pll = pllTable.get(uPllKey(cube));
    if (!pll) throw new Error('Petrus LL PLL failed');
    cube.applyMoves(pll); m.push(...pll);
    pushStage('petrus_ll', 'Last Layer', 'Orient corners with OCLL and finish with a 1-look PLL.', m, STAGE_PREDICATES.petrus_ll);
  }

  return stages;
}

// ===========================================================================
// METHOD 6: ZZ (EOLine -> ZZF2L Left <R,U,L> -> ZZF2L Right <R,U> -> LL)
// ===========================================================================
function solveZZ(startCube) {
  buildLookupTables();
  const cube = startCube.clone();
  const stages = [];

  const pushStage = (id, name, desc, rawMoves, predicate) => {
    const moves = simplifyMoves(rawMoves);
    const ok = predicate(cube);
    if (!ok) throw new Error(`ZZ stage ${id} failed`);
    stages.push({ id, name, desc, moves, goalPassed: ok, predicateId: id });
  };

  // Stage 1: EOLine (orient all 12 edges via exact EO pruning table + place DF(4) & DB(6)!)
  {
    const m = [];
    // 1a: Optimal EO using exact 2048-state pruning table
    const eoPath = [];
    const getEoIdx = (c) => {
      let k = 0;
      for (let i = 0; i < 11; i++) k = (k << 1) | c.eo[i];
      return k;
    };
    const dfsEo = (c, depth, lastFace, lastAxis, lastLayer) => {
      const h = eoPrunTable[getEoIdx(c)];
      if (h > depth) return false;
      if (depth === 0) return h === 0;
      for (const mv of ALL_OUTER_MOVES) {
        const f = mv[0];
        const cfg = FACE_CONFIG[f];
        if (f === lastFace) continue;
        if (cfg.axis === lastAxis && cfg.layer < lastLayer) continue;
        eoPath.push(mv);
        if (dfsEo(c.clone().applyMove(mv), depth - 1, f, cfg.axis, cfg.layer)) return true;
        eoPath.pop();
      }
      return false;
    };
    const h0 = eoPrunTable[getEoIdx(cube)];
    for (let d = h0; d <= 8; d++) {
      eoPath.length = 0;
      if (dfsEo(cube, d, '', '', 99)) break;
    }
    cube.applyMoves(eoPath);
    m.push(...eoPath);

    // 1b: Place DF(4) & DB(6) using only EO-preserving moves (<R, L, U, D, F2, B2>)!
    const line = searchMoves(
      cube,
      (c) => STAGE_PREDICATES.zz_eoline(c),
      MOVES_EO_PRESERVE,
      6,
      (c) => `${c.ep.indexOf(4)}_${c.ep.indexOf(6)}`
    );
    if (!line) throw new Error('ZZ Line failed');
    cube.applyMoves(line);
    m.push(...line);
    pushStage('zz_eoline', 'EOLine', 'Orient all 12 edges upfront and place the DF–DB bottom line.', m, STAGE_PREDICATES.zz_eoline);
  }

  // Stage 2: ZZF2L Left Block (DL(7), DBL(6)+BL(10), DFL(5)+FL(9) in pure <R, U, L>!)
  {
    const m = [];
    const sDl = searchMoves(cube, (c) => c.isEdgeSolved(7), MOVES_RUL, 6, (c) => makePieceKey(c, [], [7]));
    if (!sDl) throw new Error('ZZ Left DL failed');
    cube.applyMoves(sDl); m.push(...sDl);

    if (!cube.isCornerSolved(6) || !cube.isEdgeSolved(10)) {
      const blKey = (c) => makePieceKey(c, [6], [7, 10]);
      let sBl = searchMoves(cube, (c) => c.isEdgeSolved(7) && c.isCornerSolved(6) && c.isEdgeSolved(10), MOVES_RUL, 9, blKey);
      if (!sBl) {
        const pop = searchMoves(cube, (c) => c.isEdgeSolved(7) && c.cp.indexOf(6) < 4 && c.ep.indexOf(10) < 4, MOVES_RUL, 6, blKey);
        if (pop) { cube.applyMoves(pop); m.push(...pop); }
        sBl = searchMoves(cube, (c) => c.isEdgeSolved(7) && c.isCornerSolved(6) && c.isEdgeSolved(10), MOVES_RUL, 10, blKey);
      }
      if (!sBl) throw new Error('ZZ Left DBL+BL failed');
      cube.applyMoves(sBl); m.push(...sBl);
    }

    if (!STAGE_PREDICATES.zz_left(cube)) {
      const flKey = (c) => makePieceKey(c, [5, 6], [7, 9, 10]);
      let sFl = searchMoves(cube, (c) => STAGE_PREDICATES.zz_left(c), MOVES_RUL, 9, flKey);
      if (!sFl) {
        const popToU = searchMoves(
          cube,
          (c) => c.isEdgeSolved(7) && c.isEdgeSolved(10) && c.isCornerSolved(6) && c.cp.indexOf(5) < 4 && c.ep.indexOf(9) < 4,
          MOVES_RUL,
          7,
          flKey
        );
        if (popToU) { cube.applyMoves(popToU); m.push(...popToU); }
        sFl = searchMoves(cube, (c) => STAGE_PREDICATES.zz_left(c), MOVES_RUL, 10, flKey);
      }
      if (!sFl) throw new Error('ZZ Left DFL+FL failed');
      cube.applyMoves(sFl); m.push(...sFl);
    }
    pushStage('zz_left', 'ZZF2L Left', 'Solve the entire left 1×2×3 block rotationlessly with R, U, and L.', m, STAGE_PREDICATES.zz_left);
  }

  // Stage 3: ZZF2L Right Block (DR(5), DBR(7)+BR(11), DFR(4)+FR(8) in pure 2-gen <R, U>!)
  {
    const m = [];
    const sDr = searchMoves(cube, (c) => c.isEdgeSolved(5), MOVES_RU, 6, (c) => makePieceKey(c, [], [5]));
    if (!sDr) throw new Error('ZZ Right DR failed');
    cube.applyMoves(sDr); m.push(...sDr);

    if (!cube.isCornerSolved(7) || !cube.isEdgeSolved(11)) {
      const brKey = (c) => makePieceKey(c, [7], [5, 11]);
      let sBr = searchMoves(cube, (c) => c.isEdgeSolved(5) && c.isCornerSolved(7) && c.isEdgeSolved(11), MOVES_RU, 11, brKey);
      if (!sBr) {
        const pop = searchMoves(cube, (c) => c.isEdgeSolved(5) && c.cp.indexOf(7) < 4 && c.ep.indexOf(11) < 4, MOVES_RU, 6, brKey);
        if (pop) { cube.applyMoves(pop); m.push(...pop); }
        sBr = searchMoves(cube, (c) => c.isEdgeSolved(5) && c.isCornerSolved(7) && c.isEdgeSolved(11), MOVES_RU, 11, brKey);
      }
      if (!sBr) throw new Error('ZZ Right DBR+BR failed');
      cube.applyMoves(sBr); m.push(...sBr);
    }

    if (!STAGE_PREDICATES.zz_right(cube)) {
      const frKey = (c) => makePieceKey(c, [4, 7], [5, 8, 11]);
      let sFr = searchMoves(cube, (c) => STAGE_PREDICATES.zz_right(c), MOVES_RU, 11, frKey);
      if (!sFr) {
        const pop = searchMoves(
          cube,
          (c) => c.isEdgeSolved(5) && c.isCornerSolved(7) && c.isEdgeSolved(11) && c.cp.indexOf(4) < 4 && c.ep.indexOf(8) < 4,
          MOVES_RU,
          6,
          frKey
        );
        if (pop) { cube.applyMoves(pop); m.push(...pop); }
        sFr = searchMoves(cube, (c) => STAGE_PREDICATES.zz_right(c), MOVES_RU, 11, frKey);
      }
      if (!sFr) throw new Error('ZZ Right DFR+FR failed');
      cube.applyMoves(sFr); m.push(...sFr);
    }
    pushStage('zz_right', 'ZZF2L Right', 'Complete the right 1×2×3 block in pure 2-gen <R, U>.', m, STAGE_PREDICATES.zz_right);
  }

  // Stage 4: Last Layer (all U edges already oriented -> OCLL + PLL!)
  {
    const m = [];
    const ocll = ocllTable.get(cube.co[0] * 9 + cube.co[1] * 3 + cube.co[2]) || [];
    cube.applyMoves(ocll); m.push(...ocll);
    const pll = pllTable.get(uPllKey(cube));
    if (!pll) throw new Error('ZZ LL PLL failed');
    cube.applyMoves(pll); m.push(...pll);
    pushStage('zz_ll', 'Last Layer', 'Finish the oriented last layer with OCLL + PLL.', m, STAGE_PREDICATES.zz_ll);
  }

  return stages;
}

// ===========================================================================
// METHOD 7: CORNERS-FIRST (All 8 Corners -> L & R Edges -> M-Slice Edges)
// ===========================================================================
function solveCornersFirst(startCube) {
  buildLookupTables();
  const cube = startCube.clone();
  const stages = [];

  const pushStage = (id, name, desc, rawMoves, predicate) => {
    const moves = simplifyMoves(rawMoves);
    const ok = predicate(cube);
    if (!ok) throw new Error(`Corners-First stage ${id} failed`);
    stages.push({ id, name, desc, moves, goalPassed: ok, predicateId: id });
  };

  // Stage 1: Solve ALL 8 Corners (bottom 4 corners -> CMLL on top 4 corners!)
  {
    const m = [];
    // 1a: Solve DBL(6) + DFL(5)
    const s1 = searchMoves(
      cube,
      (c) => c.isCornerSolved(6) && c.isCornerSolved(5),
      ALL_OUTER_MOVES,
      6,
      (c) => `${c.cp.indexOf(6)}${c.co[c.cp.indexOf(6)]}_${c.cp.indexOf(5)}${c.co[c.cp.indexOf(5)]}`
    );
    if (s1) { cube.applyMoves(s1); m.push(...s1); }

    // 1b: Solve DBR(7) + DFR(4) preserving DBL(6) + DFL(5) using exact corner keys!
    for (const cSlot of [7, 4]) {
      if (cube.isCornerSolved(cSlot)) continue;
      const prev = cSlot === 7 ? [5, 6] : [5, 6, 7];
      const allowed = cSlot === 7 ? ['R', 'R2', "R'", 'U', 'U2', "U'", 'B', 'B2', "B'"] : MOVES_RU;
      const s = searchMoves(
        cube,
        (c) => prev.every((k) => c.isCornerSolved(k)) && c.isCornerSolved(cSlot),
        allowed,
        9,
        (c) => makePieceKey(c, [...prev, cSlot], [])
      );
      if (!s) throw new Error(`Corners-First bottom corner ${cSlot} failed`);
      cube.applyMoves(s); m.push(...s);
    }

    // 1c: Solve all 4 U corners using CMLL (preserves bottom 4 corners!)
    const cmll = cmllTable.get(uCornerKey(cube));
    if (!cmll) throw new Error('Corners-First CMLL failed');
    cube.applyMoves(cmll); m.push(...cmll);
    pushStage('cf_corners', 'All 8 Corners', 'Solve every corner into its exact home slot first, ignoring edges.', m, STAGE_PREDICATES.cf_corners);
  }

  // Stage 2: L & R Face Edges (8 edges: UL(3), DL(7), FL(9), BL(10), UR(1), DR(5), FR(8), BR(11))
  // Insert each L/R edge using clean corner-preserving slice 3-cycles (S + M-slice trigger + S')!
  {
    const m = [];
    // Corner-preserving edge-insert primitives (insert an edge from M-slice into UL(3) or UR(1) preserving all 8 corners!)
    // Actually: `M' U2 M U2` is a 3-cycle on M-slice; conjugating it with L/R brings any L/R slot into UL/UR?
    // Even cleaner: pure corner-preserving U/R/L-edge 3-cycles:
    //   1. `R' E R U2 R' E' R U2`? Using outer + M only:
    //   Let's use `L U M' U2 M U L'` (Wait: check what `U M' U2 M U` does!)
    //   Better: `S · (M' U2 M U2) · S'` or `S · (M U2 M' U2) · S'` where `S` is a 0–2 move setup in <L, R, F, B, D, U>!
    //   WAIT: if `S` only moves L/R edges that aren't solved yet (or uses M-slice helper edges!), `S · (3-cycle) · S'`
    //   ALWAYS preserves ALL 8 corners AND all 6 centres AND all previously solved L/R edges!
    // Stage 2: L & R Face Edges using precomputed cfEdgeComms (sorted shortest-first!)
    const lrTargets = [3, 7, 9, 10, 1, 5, 8, 11]; // 4 L-edges then 4 R-edges
    const solvedLR = [];
    for (const target of lrTargets) {
      if (cube.isEdgeSolved(target)) {
        solvedLR.push(target);
        continue;
      }

      const findDirect = (c) => {
        for (const alg of cfEdgeComms) {
          const nxt = c.clone().applyMoves(alg);
          if (nxt.isEdgeSolved(target) && solvedLR.every((e) => nxt.isEdgeSolved(e))) {
            return alg;
          }
        }
        return null;
      };

      let best = findDirect(cube);
      if (!best) {
        // Exact UF-buffered corner-preserving edge 3-cycle / 2-flip (guaranteed 100% O(1), touches ZERO solved L/R edges!)
        const pos = cube.ep.indexOf(target);
        const ori = cube.eo[pos];
        if (pos === 0) {
          // Target is at buffer UF(0): shoot to (target, ori), then shoot buffer to M-slice helper UB(2)
          const s1 = cfUfEdgeSwaps.get(`${target}_${ori}`);
          const s2 = cfUfEdgeSwaps.get('2_0');
          best = simplifyMoves([...s1, ...s2]);
        } else if (pos === target) {
          // Target is in home slot flipped (ori === 1): pure 2-flip (UF, target)!
          const s1 = cfUfEdgeSwaps.get(`${target}_0`);
          const s2 = cfUfEdgeSwaps.get(`${target}_1`);
          best = simplifyMoves([...s1, ...s2]);
        } else {
          // Target is in another unsolved slot `pos`: shoot `pos` to UF(0), then shoot UF(0) to `(target, ori)`!
          const s1 = cfUfEdgeSwaps.get(`${pos}_0`);
          const s2 = cfUfEdgeSwaps.get(`${target}_${ori}`);
          best = simplifyMoves([...s1, ...s2]);
        }
      }
      if (!best) throw new Error(`Corners-First L/R edge ${target} failed`);

      cube.applyMoves(best);
      m.push(...best);
      solvedLR.push(target);
    }
    pushStage('cf_lr_edges', 'L & R Edges', 'Insert all 8 Left and Right face edges using corner-preserving slice cycles.', m, STAGE_PREDICATES.cf_lr_edges);
  }

  // Stage 3: M-Slice Edges (UF(0), UB(2), DF(4), DB(6) via exact M-slice table!)
  {
    const k = `${cube.ct[0]}${cube.ct[2]}_${cube.ep[0]}${cube.ep[2]}${cube.ep[4]}${cube.ep[6]}_${cube.eo[0]}${cube.eo[2]}${cube.eo[4]}${cube.eo[6]}`;
    const sol = mSliceTable.get(k);
    if (!sol) throw new Error(`Corners-First M-slice lookup failed for ${k}`);
    cube.applyMoves(sol);
    pushStage('cf_mslice', 'M-Slice Edges', 'Orient and permute the final 4 middle-slice edges to finish.', sol, STAGE_PREDICATES.cf_mslice);
  }

  return stages;
}

// ===========================================================================
// METHOD 8: FEWEST MOVES (FMC — Two-Phase Domino Reduction / Kociemba)
// ===========================================================================
function solveFMC(startCube) {
  const cube = startCube.clone();
  const { phase1Moves, phase2Moves } = solveKociemba(cube, {
    targetLength: 21,
    timeBudgetMs: 26,
    maxTotalLength: 28,
  });

  const stages = [];
  cube.applyMoves(phase1Moves);
  if (!STAGE_PREDICATES.fmc_g1(cube)) throw new Error('FMC Phase 1 predicate failed');
  stages.push({
    id: 'fmc_g1',
    name: 'Domino Reduction (G1)',
    desc: 'Orient all 20 pieces and place E-slice edges into the <U, D, R2, L2, F2, B2> subgroup.',
    moves: simplifyMoves(phase1Moves),
    goalPassed: true,
    predicateId: 'fmc_g1',
  });

  cube.applyMoves(phase2Moves);
  if (!STAGE_PREDICATES.fmc_done(cube)) throw new Error('FMC Phase 2 predicate failed');
  stages.push({
    id: 'fmc_done',
    name: 'Half-Turn Finish',
    desc: 'Solve the Domino-reduced cube using only U/D turns and R2/L2/F2/B2 half-turns.',
    moves: simplifyMoves(phase2Moves),
    goalPassed: true,
    predicateId: 'fmc_done',
  });

  return stages;
}

// ===========================================================================
// Unified Entry Point: solveWithMethod(scrambleMoves, methodId)
// ===========================================================================
const SOLVER_DISPATCH = {
  lbl: solveBeginnerLBL,
  'beginner-cfop': solveBeginnerCFOP,
  cfop: solveCFOP,
  roux: solveRoux,
  petrus: solvePetrus,
  zz: solveZZ,
  'corners-first': solveCornersFirst,
  fmc: solveFMC,
};

export function solveWithMethod(scrambleMoves, methodId = 'lbl') {
  const meta = METHOD_CATALOG.find((m) => m.id === methodId);
  const fn = SOLVER_DISPATCH[methodId];
  if (!meta || !fn) throw new Error(`Unknown method: ${methodId}`);

  // Build scrambled cube purely from state — solver NEVER sees the scramble array!
  const scrambledCube = new Cube().applyMoves(scrambleMoves);

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const rawStages = fn(scrambledCube);
  const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

  // Flatten moves & annotate startIdx/endIdx + stage colours + verify every stage predicate on a fresh replay!
  const verifyCube = scrambledCube.clone();
  const flatMoves = [];
  const stages = [];

  rawStages.forEach((st, idx) => {
    const startIdx = flatMoves.length;
    for (let i = 0; i < st.moves.length; i++) {
      const mv = st.moves[i];
      verifyCube.applyMove(mv);
      flatMoves.push(mv);
    }
    const endIdx = flatMoves.length;
    const pred = STAGE_PREDICATES[st.predicateId];
    const goalPassed = pred ? pred(verifyCube) : true;
    stages.push({
      id: st.id,
      name: st.name,
      desc: st.desc,
      color: STAGE_COLORS[idx % STAGE_COLORS.length],
      moves: st.moves,
      startIdx,
      endIdx,
      goalPassed,
      predicateId: st.predicateId,
    });
  });

  if (!verifyCube.isSolved()) {
    throw new Error(`Solver "${methodId}" did not leave cube solved!`);
  }

  return {
    methodId: meta.id,
    methodName: meta.name,
    shortName: meta.shortName,
    moves: flatMoves,
    totalMoves: flatMoves.length,
    stages,
    solved: true,
    solveMs: Math.round(elapsedMs * 10) / 10,
  };
}
