/* ==========================================================================
   tests/solvers.test.js — 100/100 Stress Test for All 8 Real Cube Solvers
   Run with: node tests/solvers.test.js
   ========================================================================== */

import { Cube, generateRandomScramble, invertMoves, simplifyMoves } from '../js/solvers/cube-core.js';
import { METHOD_CATALOG, STAGE_PREDICATES, solveWithMethod } from '../js/solvers/methods.js';

// Seeded deterministic PRNG (Mulberry32) so 100 random scrambles are reproducible & varied
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TRIALS = 100;
const rng = mulberry32(20261213);
const scrambles = Array.from({ length: TRIALS }, () => generateRandomScramble(20, rng));

let allPassed = true;
const summaryRows = [];

console.log(`\nRunning ${TRIALS} random 20-move scrambles across all ${METHOD_CATALOG.length} real solvers...\n`);

for (const method of METHOD_CATALOG) {
  let passed = 0;
  let totalMoves = 0;
  let minMoves = Infinity;
  let maxMoves = 0;
  let totalMs = 0;
  let reverseViolations = 0;
  let predicateFailures = 0;
  const errors = [];

  for (let i = 0; i < TRIALS; i++) {
    const scr = scrambles[i];
    const invScr = simplifyMoves(invertMoves(scr));

    try {
      const res = solveWithMethod(scr, method.id);

      // 1. Verify solution is NOT the reverse of the scramble
      const cleanSol = simplifyMoves(res.moves);
      const isExactReverse =
        cleanSol.length === invScr.length && cleanSol.every((m, idx) => m === invScr[idx]);
      if (isExactReverse) {
        reverseViolations++;
        throw new Error(`Solution reversed scramble on trial ${i}`);
      }

      // 2. Replay from scratch and verify EVERY stage predicate + final solved state
      const replay = new Cube().applyMoves(scr);
      for (const st of res.stages) {
        replay.applyMoves(st.moves);
        const pred = STAGE_PREDICATES[st.predicateId];
        if (pred && !pred(replay)) {
          predicateFailures++;
          throw new Error(`Stage predicate failed: ${st.id} on trial ${i}`);
        }
      }
      if (!replay.isSolved()) {
        throw new Error(`Final cube NOT solved on trial ${i}`);
      }

      passed++;
      totalMoves += res.totalMoves;
      minMoves = Math.min(minMoves, res.totalMoves);
      maxMoves = Math.max(maxMoves, res.totalMoves);
      totalMs += res.solveMs;
    } catch (err) {
      allPassed = false;
      if (errors.length < 3) {
        errors.push(`trial #${i} [${scr.join(' ')}]: ${err.message}`);
      }
    }
  }

  const avgMoves = passed > 0 ? (totalMoves / passed).toFixed(1) : '—';
  const avgMs = passed > 0 ? (totalMs / passed).toFixed(1) : '—';
  const status = passed === TRIALS ? 'PASS' : 'FAIL';

  summaryRows.push({
    method: method.name.padEnd(15),
    score: `${passed}/${TRIALS}`,
    avgMoves: String(avgMoves).padStart(5),
    range: passed > 0 ? `${minMoves}-${maxMoves}`.padStart(8) : '—',
    avgMs: `${avgMs}ms`.padStart(7),
    status,
  });

  console.log(
    `[${status}] ${method.name.padEnd(15)} | ${String(passed).padStart(3)}/${TRIALS} | avg ${String(avgMoves).padStart(5)} moves (min ${String(minMoves).padStart(3)}, max ${String(maxMoves).padStart(3)}) | ${String(avgMs).padStart(5)} ms/solve`
  );
  if (errors.length > 0) {
    errors.forEach((e) => console.log(`       ERROR: ${e}`));
  }
}

console.log('\n' + (allPassed ? 'ALL 8 METHODS PASSED 100/100!' : 'SOME METHODS FAILED!'));
if (!allPassed) process.exit(1);
