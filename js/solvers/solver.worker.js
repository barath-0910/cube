/* ==========================================================================
   solver.worker.js — Off-Main-Thread Web Worker for All 8 Cube Solvers
   + True Uniform Random-State Scramble Generator (crypto.getRandomValues + Kociemba)
   Keeps 60fps Three.js & GSAP rendering completely silky smooth!
   ========================================================================== */

import { solveWithMethod } from './methods.js';
import { generateRandomStateScramble } from './kociemba.js';

const MAX_RECENT_STATES = 100;
const recentStateQueue = [];
const recentStateSet = new Set();

self.addEventListener('message', (e) => {
  const { type = 'solve', reqId, scramble, methodId } = e.data || {};
  try {
    if (type === 'random-scramble') {
      const result = generateRandomStateScramble(recentStateSet);
      recentStateQueue.push(result.stateHash);
      recentStateSet.add(result.stateHash);
      while (recentStateQueue.length > MAX_RECENT_STATES) {
        const evicted = recentStateQueue.shift();
        recentStateSet.delete(evicted);
      }
      self.postMessage({ type, reqId, ok: true, result });
      return;
    }

    const result = solveWithMethod(scramble, methodId);
    self.postMessage({ type, reqId, ok: true, result });
  } catch (err) {
    self.postMessage({
      type,
      reqId,
      ok: false,
      error: err?.message || String(err),
    });
  }
});
