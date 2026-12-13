import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { simplifyMoves } from './solvers/cube-core.js';

/* ==========================================================================
   CUBE — Full-Screen Play 3D Engine (play.html)
   Shares exact "The Cube" Rendering Spec, GLB, Materials & 8 Real Solvers:
   - THREE.ColorManagement.enabled = false, LinearSRGBColorSpace, NoToneMapping
   - MeshLambertMaterial with exact hex colours
   - 3 lights in lightHolder group, no env map, no shadows
   - Cube scaled to 1/3 (whole cube = 1 unit), PerspectiveCamera(10) at (7,7,7)
   ========================================================================== */

THREE.ColorManagement.enabled = false;

const gsap = window.gsap;
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------
// Back Navigation Context (?from=hero|story|knowledge|about|play|themes|cta)
// ---------------------------------------------------------------------------
const VALID_SECTIONS = new Set(['hero', 'story', 'knowledge', 'about', 'play', 'themes', 'cta']);
const urlParams = new URLSearchParams(window.location.search);
const rawFrom = (urlParams.get('from') || '').replace(/^#/, '');
const returnSection = VALID_SECTIONS.has(rawFrom) ? rawFrom : 'hero';

const btnBack = document.getElementById('btn-back');
if (btnBack) {
  btnBack.setAttribute('href', `index.html#${returnSection}`);
}

// ---------------------------------------------------------------------------
// Singmaster Move Definitions (Outer 18 + M/E/S slices for Roux / Corners-First)
// ---------------------------------------------------------------------------
const FACE_CONFIG = {
  R: { axis: 'x', layer:  1, cwSign: -1 },
  L: { axis: 'x', layer: -1, cwSign:  1 },
  U: { axis: 'y', layer:  1, cwSign: -1 },
  D: { axis: 'y', layer: -1, cwSign:  1 },
  F: { axis: 'z', layer:  1, cwSign: -1 },
  B: { axis: 'z', layer: -1, cwSign:  1 },
  M: { axis: 'x', layer:  0, cwSign:  1 },
  E: { axis: 'y', layer:  0, cwSign:  1 },
  S: { axis: 'z', layer:  0, cwSign: -1 },
};

function parseMove(notation) {
  const face = notation[0];
  const mod = notation.slice(1);
  const cfg = FACE_CONFIG[face];
  let turns = 1;
  let dir = 1;
  if (mod === "'") dir = -1;
  if (mod === '2') turns = 2;
  const angle = cfg.cwSign * dir * (Math.PI / 2) * turns;
  return { notation, face, mod, axis: cfg.axis, layer: cfg.layer, angle };
}

// Reusable math objects (zero allocations per frame)
const _mat4 = new THREE.Matrix4();
const _vx = new THREE.Vector3();
const _vy = new THREE.Vector3();
const _vz = new THREE.Vector3();
const _qPitch = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _tmpPos = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _rayDir = new THREE.Vector3();

function snapCardinal(v) {
  const ax = Math.abs(v.x);
  const ay = Math.abs(v.y);
  const az = Math.abs(v.z);
  if (ax >= ay && ax >= az) v.set(v.x >= 0 ? 1 : -1, 0, 0);
  else if (ay >= ax && ay >= az) v.set(0, v.y >= 0 ? 1 : -1, 0);
  else v.set(0, 0, v.z >= 0 ? 1 : -1);
}

function snapQuaternionTo90(q) {
  _mat4.makeRotationFromQuaternion(q);
  _mat4.extractBasis(_vx, _vy, _vz);
  snapCardinal(_vx);
  snapCardinal(_vy);
  _vz.crossVectors(_vx, _vy);
  _mat4.makeBasis(_vx, _vy, _vz);
  q.setFromRotationMatrix(_mat4);
  q.normalize();
}

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const spotlightEl = document.getElementById('play-spotlight');
const contactShadowEl = document.getElementById('play-contact-shadow');
const canvasWrap = document.getElementById('play-canvas-wrap');
const canvas = document.getElementById('play-canvas');
const topbarEl = document.getElementById('play-topbar');
const dockEl = document.getElementById('play-dock');
const orbitHintEl = document.getElementById('play-orbit-hint');
const solveStageEl = document.getElementById('play-solve-stage');
const scrambleRowEl = document.getElementById('play-scramble-row');
const scrambleChipsEl = document.getElementById('play-scramble-chips');

const statusPillEl = document.getElementById('play-status-pill');
const statusTextEl = document.getElementById('play-status-text');
const moveCountEl = document.getElementById('play-move-count');
const timerEl = document.getElementById('play-timer');
const timerWrapEl = timerEl?.closest('.telemetry-timer');

const methodSelectEl = document.getElementById('play-method-select');
const btnScramble = document.getElementById('btn-scramble');
const btnSolve = document.getElementById('btn-solve');
const btnReset = document.getElementById('btn-reset');
const btnResetView = document.getElementById('btn-reset-view');

// ---------------------------------------------------------------------------
// Three.js Scene — Exact "The Cube" Rendering Spec
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = false;

const scene = new THREE.Scene();

const CAM_D = 7;
const camera = new THREE.PerspectiveCamera(10, window.innerWidth / window.innerHeight, 0.1, 200);
camera.position.set(CAM_D, CAM_D, CAM_D);
camera.lookAt(0, 0, 0);

const CAM_DIST = camera.position.length();
const CAM_NORMAL = camera.position.clone().normalize();
const CAM_RIGHT = new THREE.Vector3(1, 0, -1).normalize();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

// Exact 3 lights in holder group (no environment map, no shadows)
const lightHolder = new THREE.Group();
const ambientLight = new THREE.AmbientLight(0xffffff, 0.69 * Math.PI);
const dirLightKey = new THREE.DirectionalLight(0xffffff, 0.36 * Math.PI);
dirLightKey.position.set(1.5, 5, 3);
const dirLightFill = new THREE.DirectionalLight(0xffffff, 0.19 * Math.PI);
dirLightFill.position.set(-1.5, -5, -3);
lightHolder.add(ambientLight, dirLightKey, dirLightFill);
scene.add(lightHolder);

// Rig Hierarchy
const stageRig = new THREE.Group();
const orbitGroup = new THREE.Group();
const cubeGroup = new THREE.Group();
cubeGroup.scale.setScalar(1 / 3);
orbitGroup.add(cubeGroup);
stageRig.add(orbitGroup);
scene.add(stageRig);

const EXACT_CUBE_COLORS = {
  Cube_Core: 0x08101a,
  Cube_Body: 0x08101a,
  Sticker_U: 0xfff7ff,
  Sticker_D: 0xffef48,
  Sticker_F: 0xef3923,
  Sticker_B: 0xff8c0a,
  Sticker_R: 0x41aac8,
  Sticker_L: 0x82ca38,
};

// ---------------------------------------------------------------------------
// State: Cubies, Move Queue, Logical State, Timer & Solver Worker
// ---------------------------------------------------------------------------
let isModelReady = false;
let isLeaving = false;
const cubies = [];

const moveQueue = [];
let isTurning = false;
let activeTurnTween = null;
let activePivot = null;
let activeTurnCubies = [];

let stateMovesFromSolved = []; // simplified moves applied since solved (for real solver worker)
let currentScrambleMoves = [];
let currentScrambleHash = '';
let scrambleChipEls = [];
let userMoveCount = 0;
let isScrambling = false;
let isWaitingForScramble = false;
let isSolving = false;
let isWaitingForWorker = false;
let activeSolveStageText = '';
let userHasDragged = false;

// Live Solve Timer (arms after Scramble -> starts on first manual move OR when Solve starts)
let timerArmedAfterScramble = false;
let timerRunning = false;
let timerStartPerf = 0;
let timerElapsedMs = 0;

function formatTime(ms) {
  const totalTenths = Math.floor(Math.max(0, ms) / 100);
  const tenths = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenths}`;
}

function startTimerIfNeeded() {
  if (timerRunning) return;
  timerRunning = true;
  timerStartPerf = performance.now() - timerElapsedMs;
  if (timerWrapEl) timerWrapEl.classList.remove('is-solved-flash');
}

function stopTimer(flashSolved = false) {
  if (timerRunning) {
    timerElapsedMs = performance.now() - timerStartPerf;
    timerRunning = false;
  }
  if (timerEl) timerEl.textContent = formatTime(timerElapsedMs);
  if (timerWrapEl) timerWrapEl.classList.toggle('is-solved-flash', flashSolved && timerElapsedMs > 0);
}

function resetTimer() {
  timerArmedAfterScramble = false;
  timerRunning = false;
  timerElapsedMs = 0;
  if (timerEl) timerEl.textContent = '00:00.0';
  if (timerWrapEl) timerWrapEl.classList.remove('is-solved-flash');
}

function clearMoveButtonHighlights() {
  document.querySelectorAll('.dock-move-btn.is-pressed').forEach((btn) => {
    btn.classList.remove('is-pressed');
  });
}

function flashMoveButton(notation, active) {
  const btn = document.querySelector(`.dock-move-btn[data-move="${notation}"]`);
  if (!btn) return;
  btn.classList.toggle('is-pressed', active);
}

function renderScrambleStrip(moves) {
  if (!scrambleRowEl || !scrambleChipsEl) return;
  scrambleChipsEl.innerHTML = '';
  scrambleChipEls = [];
  if (!moves || moves.length === 0) {
    scrambleRowEl.hidden = true;
    return;
  }
  moves.forEach((mv, idx) => {
    const chip = document.createElement('span');
    chip.className = 'scramble-chip';
    chip.textContent = mv;
    chip.dataset.idx = String(idx);
    scrambleChipsEl.appendChild(chip);
    scrambleChipEls.push(chip);
  });
  scrambleRowEl.hidden = false;
  scrambleChipsEl.scrollLeft = 0;
}

function clearScrambleStrip() {
  currentScrambleMoves = [];
  currentScrambleHash = '';
  scrambleChipEls = [];
  if (scrambleChipsEl) scrambleChipsEl.innerHTML = '';
  if (scrambleRowEl) scrambleRowEl.hidden = true;
}

function snapCubeSilentlyToSolved() {
  for (const c of cubies) {
    c.position.copy(c.userData.homePos);
    c.quaternion.identity();
    c.scale.set(1, 1, 1);
  }
}
function setSolveStageIndicator(text) {
  if (!solveStageEl) return;
  if (text) {
    solveStageEl.textContent = text;
    solveStageEl.hidden = false;
    if (orbitHintEl) orbitHintEl.classList.add('is-hidden');
  } else {
    solveStageEl.hidden = true;
    solveStageEl.textContent = '';
    if (orbitHintEl && !userHasDragged) orbitHintEl.classList.remove('is-hidden');
  }
}

// ---------------------------------------------------------------------------
// Exact Geometric Solved Check (handles 90°/180°/270° symmetric centre spins)
// ---------------------------------------------------------------------------
function isSolved() {
  if (!isModelReady || cubies.length !== 26) return false;
  for (const c of cubies) {
    const hp = c.userData.homePos;
    if (
      Math.abs(c.position.x - hp.x) > 1e-3 ||
      Math.abs(c.position.y - hp.y) > 1e-3 ||
      Math.abs(c.position.z - hp.z) > 1e-3
    ) {
      return false;
    }
    const manhattan = Math.abs(hp.x) + Math.abs(hp.y) + Math.abs(hp.z);
    if (manhattan === 1) {
      _tmpPos.copy(hp).applyQuaternion(c.quaternion);
      if (_tmpPos.dot(hp) < 0.9995) return false;
    } else if (Math.abs(c.quaternion.w) < 0.9995) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Strict Queued Pivot Turn Engine (Never runs two turns simultaneously!)
// ---------------------------------------------------------------------------
function abortActiveTurns() {
  if (activeTurnTween) {
    activeTurnTween.kill();
    activeTurnTween = null;
  }
  if (activePivot) {
    for (const c of activeTurnCubies) {
      cubeGroup.attach(c);
      c.position.set(Math.round(c.position.x), Math.round(c.position.y), Math.round(c.position.z));
      snapQuaternionTo90(c.quaternion);
    }
    cubeGroup.remove(activePivot);
    activePivot = null;
    activeTurnCubies = [];
  }
  moveQueue.length = 0;
  isTurning = false;
  isScrambling = false;
  isWaitingForScramble = false;
  isSolving = false;
  isWaitingForWorker = false;
  activeSolveStageText = '';
  setSolveStageIndicator('');
  clearMoveButtonHighlights();
}

function enqueueMove(notation, options = {}) {
  const { duration = 0.24, ease = 'power2.inOut', onStart = null, onComplete = null } = options;
  moveQueue.push({ move: parseMove(notation), duration, ease, onStart, onComplete });
  processMoveQueue();
}

function processMoveQueue() {
  if (isTurning || moveQueue.length === 0 || !isModelReady) return;
  const item = moveQueue.shift();
  const { move, duration, ease, onStart, onComplete } = item;

  isTurning = true;
  if (onStart) onStart(move);

  const selected = cubies.filter((c) => Math.round(c.position[move.axis]) === move.layer);

  const pivot = new THREE.Object3D();
  pivot.position.set(0, 0, 0);
  pivot.rotation.set(0, 0, 0);
  cubeGroup.add(pivot);
  cubeGroup.updateMatrixWorld(true);

  for (const c of selected) pivot.attach(c);

  activePivot = pivot;
  activeTurnCubies = selected;

  const actualDuration = prefersReducedMotion ? Math.min(duration, 0.05) : duration;

  const finalize = () => {
    pivot.rotation[move.axis] = move.angle;
    pivot.updateMatrixWorld(true);

    for (const c of selected) {
      cubeGroup.attach(c);
      c.position.set(Math.round(c.position.x), Math.round(c.position.y), Math.round(c.position.z));
      snapQuaternionTo90(c.quaternion);
    }

    cubeGroup.remove(pivot);
    activePivot = null;
    activeTurnCubies = [];
    activeTurnTween = null;
    isTurning = false;

    if (onComplete) onComplete(move);
    processMoveQueue();
  };

  if (actualDuration <= 0.01) {
    finalize();
    return;
  }

  activeTurnTween = gsap.to(pivot.rotation, {
    [move.axis]: move.angle,
    duration: actualDuration,
    ease,
    onComplete: finalize,
  });
}

// ---------------------------------------------------------------------------
// Off-Main-Thread Solver Worker (All 8 Real Solvers + True Random-State Scrambles)
// ---------------------------------------------------------------------------
let solverWorker = null;
let solverReqId = 0;
let scrambleReqId = 0;

function initSolverWorker() {
  try {
    solverWorker = new Worker('js/solvers/solver.worker.js', { type: 'module' });
    solverWorker.addEventListener('message', (e) => {
      const { type = 'solve', reqId, ok, result, error } = e.data || {};
      if (type === 'random-scramble') {
        if (reqId !== scrambleReqId || !isWaitingForScramble) return;
        isWaitingForScramble = false;
        if (!ok || !result || !Array.isArray(result.scramble)) {
          console.error('Random-state scramble worker error:', error);
          isScrambling = false;
          updateHUD();
          return;
        }
        applyRandomStateScramble(result.scramble, result.stateHash);
        return;
      }

      if (reqId !== solverReqId || !isWaitingForWorker) return;
      isWaitingForWorker = false;
      if (!ok || !result) {
        console.error('Play solver worker error:', error);
        isSolving = false;
        setSolveStageIndicator('');
        updateHUD();
        return;
      }
      playSolverSolution(result);
    });
  } catch (err) {
    console.error('Failed to initialize Play solver worker:', err);
  }
}

function applyRandomStateScramble(scramble, stateHash) {
  currentScrambleMoves = [...scramble];
  currentScrambleHash = stateHash || '';
  stateMovesFromSolved = [...scramble];
  renderScrambleStrip(scramble);
  isScrambling = true;
  updateHUD();

  scramble.forEach((mv, idx) => {
    const isLast = idx === scramble.length - 1;
    enqueueMove(mv, {
      duration: 0.095,
      ease: 'power1.inOut',
      onStart: () => {
        for (let i = 0; i < scrambleChipEls.length; i++) {
          scrambleChipEls[i].classList.toggle('is-done', i < idx);
          scrambleChipEls[i].classList.toggle('is-active', i === idx);
        }
        const activeChip = scrambleChipEls[idx];
        if (activeChip && scrambleChipsEl && scrambleChipsEl.scrollWidth > scrambleChipsEl.clientWidth) {
          const targetScroll = activeChip.offsetLeft - scrambleChipsEl.clientWidth * 0.5 + activeChip.offsetWidth * 0.5;
          scrambleChipsEl.scrollLeft = Math.max(0, targetScroll);
        }
        clearMoveButtonHighlights();
        flashMoveButton(mv, true);
      },
      onComplete: () => {
        flashMoveButton(mv, false);
        if (scrambleChipEls[idx]) {
          scrambleChipEls[idx].classList.remove('is-active');
          scrambleChipEls[idx].classList.add('is-done');
        }
        if (isLast) {
          isScrambling = false;
          timerArmedAfterScramble = true;
          clearMoveButtonHighlights();
        }
        updateHUD();
      },
    });
  });
}

function playSolverSolution(solution) {
  const moves = solution.moves || [];
  if (moves.length === 0) {
    isSolving = false;
    stateMovesFromSolved = [];
    setSolveStageIndicator('');
    stopTimer(true);
    updateHUD();
    return;
  }

  isSolving = true;
  timerArmedAfterScramble = false;
  startTimerIfNeeded();

  // Build stage metadata lookup per move index
  const stages = solution.stages || [];
  const totalStages = stages.length;
  const stageMetaByIdx = new Array(moves.length);
  stages.forEach((st, sIdx) => {
    for (let i = st.startIdx; i < st.endIdx; i++) {
      stageMetaByIdx[i] = { num: sIdx + 1, name: st.name };
    }
  });

  // Watchable per-move speed scaled smoothly to total moves (~0.075s for long LBL .. ~0.16s for 23-move FMC)
  const moveDur = Math.max(0.065, Math.min(0.16, 8.5 / Math.max(20, moves.length)));

  moves.forEach((mv, idx) => {
    const isLast = idx === moves.length - 1;
    const meta = stageMetaByIdx[idx] || { num: 1, name: solution.shortName };
    const moveNum = idx + 1;
    enqueueMove(mv, {
      duration: moveDur,
      ease: 'power1.inOut',
      onStart: () => {
        activeSolveStageText = `${solution.shortName.toUpperCase()} · ${meta.name.toUpperCase()}`;
        setSolveStageIndicator(
          `${solution.methodName} · Stage ${meta.num}/${totalStages} · ${meta.name} · move ${moveNum}/${moves.length}`
        );
        updateHUD();
      },
      onComplete: () => {
        userMoveCount++;
        if (isLast) {
          isSolving = false;
          activeSolveStageText = '';
          stateMovesFromSolved = [];
          setSolveStageIndicator('');
          stopTimer(isSolved());
        }
        updateHUD();
      },
    });
  });
}

// ---------------------------------------------------------------------------
// HUD & Actions
// ---------------------------------------------------------------------------
function updateHUD() {
  const solved = isSolved();
  if (moveCountEl) moveCountEl.textContent = String(userMoveCount);

  if (statusPillEl && statusTextEl) {
    statusPillEl.classList.remove('is-scrambled', 'is-busy');
    if (isWaitingForWorker) {
      statusPillEl.classList.add('is-busy');
      statusTextEl.textContent = 'SOLVING…';
    } else if (isSolving) {
      statusPillEl.classList.add('is-busy');
      statusTextEl.textContent = activeSolveStageText || 'SOLVING…';
    } else if (isScrambling || isWaitingForScramble) {
      statusPillEl.classList.add('is-busy');
      statusTextEl.textContent = 'SCRAMBLING…';
    } else if (solved) {
      statusTextEl.textContent = 'SOLVED';
    } else {
      statusPillEl.classList.add('is-scrambled');
      statusTextEl.textContent = 'IN PLAY';
    }
  }

  const busy = isScrambling || isWaitingForScramble || isSolving || isWaitingForWorker;
  if (btnScramble) btnScramble.disabled = busy || !isModelReady;
  if (btnSolve) btnSolve.disabled = busy || !isModelReady || solved || stateMovesFromSolved.length === 0;
}

function triggerManualMove(notation) {
  if (!isModelReady || isScrambling || isWaitingForScramble || isSolving || isWaitingForWorker) return;

  if (timerArmedAfterScramble) {
    timerArmedAfterScramble = false;
    startTimerIfNeeded();
  }
  userMoveCount++;
  stateMovesFromSolved = simplifyMoves([...stateMovesFromSolved, notation]);
  updateHUD();

  enqueueMove(notation, {
    duration: 0.22,
    ease: 'power2.inOut',
    onComplete: () => {
      if (isSolved()) {
        stateMovesFromSolved = [];
        timerArmedAfterScramble = false;
        stopTimer(true);
      }
      updateHUD();
    },
  });
}

function triggerScramble() {
  if (!isModelReady || isScrambling || isWaitingForScramble || isSolving || isWaitingForWorker) return;

  // 1. Silently reset to solved first so every scramble is a fresh uniform random-state position
  abortActiveTurns();
  snapCubeSilentlyToSolved();
  stateMovesFromSolved = [];
  userMoveCount = 0;
  resetTimer();
  clearScrambleStrip();

  // 2. Generate a true uniform random-state scramble (crypto.getRandomValues + Kociemba inverse) in worker
  isWaitingForScramble = true;
  scrambleReqId++;
  updateHUD();

  if (solverWorker) {
    solverWorker.postMessage({ type: 'random-scramble', reqId: scrambleReqId });
  }
}

function triggerSolve() {
  if (!isModelReady || isScrambling || isWaitingForScramble || isSolving || isWaitingForWorker) return;
  if (isSolved() || stateMovesFromSolved.length === 0) return;

  const methodId = methodSelectEl ? methodSelectEl.value : 'lbl';
  isWaitingForWorker = true;
  solverReqId++;
  updateHUD();

  if (solverWorker) {
    solverWorker.postMessage({
      type: 'solve',
      reqId: solverReqId,
      scramble: stateMovesFromSolved,
      methodId,
    });
  }
}

function triggerReset() {
  if (!isModelReady) return;
  abortActiveTurns();
  snapCubeSilentlyToSolved();
  stateMovesFromSolved = [];
  userMoveCount = 0;
  resetTimer();
  clearScrambleStrip();
  dragTarget.x = 0;
  dragTarget.y = 0;
  dragVel.x = 0;
  dragVel.y = 0;
  updateHUD();
}

// ---------------------------------------------------------------------------
// Back Navigation (← Back Button + Esc Key + Fade/Scale Transition)
// ---------------------------------------------------------------------------
function navigateBack() {
  if (isLeaving) return;
  isLeaving = true;

  try {
    sessionStorage.setItem('cubeReturnActive', '1');
  } catch {
    // ignore storage errors
  }

  const targetUrl = `index.html#${returnSection}`;

  if (prefersReducedMotion || !gsap) {
    window.location.href = targetUrl;
    return;
  }

  document.body.classList.add('is-leaving');
  gsap.to(stageRig.scale, {
    x: rigTargetScale * 0.86,
    y: rigTargetScale * 0.86,
    z: rigTargetScale * 0.86,
    duration: 0.22,
    ease: 'power2.in',
  });

  window.setTimeout(() => {
    window.location.href = targetUrl;
  }, 210);
}

// ---------------------------------------------------------------------------
// Orbit Drag & Camera Framing (Fills Open Space Between Topbar & Bottom Dock)
// ---------------------------------------------------------------------------
let rigTargetScale = 0.78;
const rigTargetPos = new THREE.Vector3(0, 0, 0);
const stageLayout = { cx: window.innerWidth * 0.5, cy: window.innerHeight * 0.45, cubePx: 260 };
const spotFollow = { x: 0, y: 0 };
const dragRot = { x: 0, y: 0 };
const dragTarget = { x: 0, y: 0 };
const dragVel = { x: 0, y: 0 };
let isDragging = false;
let activePointerId = null;
let lastPointer = { x: 0, y: 0 };

function unprojectToOriginPlane(clientX, clientY) {
  const nx = (clientX / window.innerWidth) * 2 - 1;
  const ny = -(clientY / window.innerHeight) * 2 + 1;
  _projVec.set(nx, ny, 0.5).unproject(camera);
  _rayDir.copy(_projVec).sub(camera.position).normalize();
  const denom = CAM_NORMAL.dot(_rayDir);
  const dist = -CAM_DIST / denom;
  return _tmpPos.copy(camera.position).addScaledVector(_rayDir, dist);
}

function updateFraming() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (h > 0 && Math.abs(camera.aspect - w / h) > 0.001) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
  }

  const topRect = topbarEl?.getBoundingClientRect();
  const dockRect = dockEl?.getBoundingClientRect();

  const safeTop = (topRect ? topRect.bottom : 62) + 14;
  const safeBottom = (dockRect ? dockRect.top : h - 130) - 16;
  const safeH = Math.max(140, safeBottom - safeTop);
  const safeW = Math.max(140, w - 32);

  const cx = w * 0.5;
  const cy = safeTop + safeH * 0.5;

  const worldPt = unprojectToOriginPlane(cx, cy);
  rigTargetPos.set(worldPt.x, worldPt.y, worldPt.z);

  const vFovRad = THREE.MathUtils.degToRad(camera.fov);
  const worldH = 2 * Math.tan(vFovRad / 2) * CAM_DIST;
  const worldW = worldH * camera.aspect;
  const safeWorldW = (safeW / w) * worldW;
  const safeWorldH = (safeH / h) * worldH;
  const fitDim = Math.min(safeWorldW, safeWorldH);

  // Large, crisp cube centered cleanly inside the open viewport without clipping mobile edges
  const divisor = w < h ? 2.12 : 1.94;
  rigTargetScale = Math.max(0.22, Math.min(1.02, fitDim / divisor));

  const cubePx = ((rigTargetScale * 1.732) / worldH) * h;
  stageLayout.cx = cx;
  stageLayout.cy = cy;
  stageLayout.cubePx = cubePx;

  if (orbitHintEl && dockRect) {
    orbitHintEl.style.bottom = `${Math.max(16, h - dockRect.top + 10)}px`;
  }
}

function updateSpotlightAndShadow(elapsedSec) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const { cx, cy, cubePx } = stageLayout;

  // Subtle spotlight follow (clamped to <= 3% of viewport) + gentle ±2% breathing
  let ox = 0;
  let oy = 0;
  let breath = 1;
  if (!prefersReducedMotion) {
    const maxOx = w * 0.03;
    const maxOy = h * 0.03;
    const targetOx = Math.max(-maxOx, Math.min(maxOx, Math.sin(dragRot.y) * maxOx));
    const targetOy = Math.max(-maxOy, Math.min(maxOy, Math.sin(dragRot.x) * maxOy));
    spotFollow.x = THREE.MathUtils.lerp(spotFollow.x, targetOx, 0.08);
    spotFollow.y = THREE.MathUtils.lerp(spotFollow.y, targetOy, 0.08);
    ox = spotFollow.x;
    oy = spotFollow.y;
    breath = 1 + Math.sin(elapsedSec * 0.9) * 0.02;
  }

  // Full-viewport spotlight radius ≈ 55–65% of viewport, fading seamlessly to pure #000000 at edges
  if (spotlightEl) {
    const baseRadius =
      w >= h
        ? Math.min(w * 0.56, h * 0.64)
        : Math.max(w * 0.62, Math.min(h * 0.36, w * 0.72));
    const radius = baseRadius * breath;
    spotlightEl.style.setProperty('--spot-x', `${(cx + ox).toFixed(1)}px`);
    spotlightEl.style.setProperty('--spot-y', `${(cy + oy).toFixed(1)}px`);
    spotlightEl.style.setProperty('--spot-r', `${radius.toFixed(1)}px`);
  }

  // Soft dark blurred contact shadow directly underneath the cube
  if (contactShadowEl) {
    const sw = Math.max(140, cubePx * 0.88);
    const sh = Math.max(36, cubePx * 0.22);
    const sx = cx - sw * 0.5 + ox * 0.25;
    const sy = cy + cubePx * 0.44 - sh * 0.5;
    contactShadowEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
    contactShadowEl.style.width = `${sw.toFixed(1)}px`;
    contactShadowEl.style.height = `${sh.toFixed(1)}px`;
  }
}

function initInteractions() {
  if (btnBack) {
    btnBack.addEventListener('click', (e) => {
      e.preventDefault();
      navigateBack();
    });
  }

  // Pointer & touch drag directly on the full-screen canvas
  canvasWrap.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    isDragging = true;
    activePointerId = e.pointerId;
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
    dragVel.x = 0;
    dragVel.y = 0;
    canvasWrap.classList.add('is-dragging');
    userHasDragged = true;
    if (orbitHintEl) orbitHintEl.classList.add('is-hidden');
    try {
      canvasWrap.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });

  canvasWrap.addEventListener('pointermove', (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;
    const dx = e.clientX - lastPointer.x;
    const dy = e.clientY - lastPointer.y;
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
    const sens = e.pointerType === 'touch' ? 0.011 : 0.0085;
    dragTarget.y += dx * sens;
    dragTarget.x = Math.max(-1.45, Math.min(1.45, dragTarget.x + dy * sens));
    dragVel.y = dx * sens * 0.35;
    dragVel.x = dy * sens * 0.35;
  });

  const endDrag = (e) => {
    if (e.pointerId !== activePointerId) return;
    isDragging = false;
    activePointerId = null;
    canvasWrap.classList.remove('is-dragging');
    try {
      canvasWrap.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };
  canvasWrap.addEventListener('pointerup', endDrag);
  canvasWrap.addEventListener('pointercancel', endDrag);

  // 18 Move buttons
  document.querySelectorAll('.dock-move-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.move;
      btn.classList.add('is-pressed');
      window.setTimeout(() => btn.classList.remove('is-pressed'), 140);
      triggerManualMove(m);
    });
  });

  if (btnScramble) btnScramble.addEventListener('click', triggerScramble);
  if (btnSolve) btnSolve.addEventListener('click', triggerSolve);
  if (btnReset) btnReset.addEventListener('click', triggerReset);
  if (btnResetView) {
    btnResetView.addEventListener('click', () => {
      dragTarget.x = 0;
      dragTarget.y = 0;
      dragVel.x = 0;
      dragVel.y = 0;
    });
  }

  // Keyboard shortcuts: Esc -> Back, R/L/U/D/F/B (+Shift prime) -> Layer turns
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      navigateBack();
      return;
    }
    // Don't hijack typing if select is focused
    if (document.activeElement && document.activeElement.tagName === 'SELECT') return;
    const key = e.key.toUpperCase();
    if (!['R', 'L', 'U', 'D', 'F', 'B'].includes(key)) return;
    const notation = e.shiftKey ? `${key}'` : key;
    const btn = document.querySelector(`.dock-move-btn[data-move="${notation}"]`);
    if (btn) {
      btn.classList.add('is-pressed');
      window.setTimeout(() => btn.classList.remove('is-pressed'), 140);
    }
    triggerManualMove(notation);
  });

  // Restore cleanly if returned to via forward/back bfcache
  window.addEventListener('pageshow', () => {
    isLeaving = false;
    document.body.classList.remove('is-leaving', 'is-entering');
    updateFraming();
    stageRig.scale.setScalar(rigTargetScale);
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    updateFraming();
  });
}

// ---------------------------------------------------------------------------
// Load Exact GLB Model & Play Quick Entrance Transition
// ---------------------------------------------------------------------------
function loadModel() {
  const loader = new GLTFLoader();
  loader.load(
    'assets/models/rubiks_cube.glb',
    (gltf) => {
      const children = [...gltf.scene.children];
      for (const child of children) {
        cubeGroup.add(child);
        if (child.name.startsWith('Cubie_')) {
          const hx = Math.round(child.position.x);
          const hy = Math.round(child.position.y);
          const hz = Math.round(child.position.z);
          child.position.set(hx, hy, hz);
          child.userData.homePos = new THREE.Vector3(hx, hy, hz);
          cubies.push(child);
        }
      }

      const cubeMaterials = {};
      Object.entries(EXACT_CUBE_COLORS).forEach(([matName, hex]) => {
        cubeMaterials[matName] = new THREE.MeshLambertMaterial({ color: hex });
      });

      cubeGroup.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        obj.castShadow = false;
        obj.receiveShadow = false;
        const mapMat = (orig) => {
          const replacement = cubeMaterials[orig?.name || ''] || cubeMaterials.Cube_Body;
          if (orig && orig !== replacement && typeof orig.dispose === 'function') orig.dispose();
          return replacement;
        };
        obj.material = Array.isArray(obj.material) ? obj.material.map(mapMat) : mapMat(obj.material);
      });

      isModelReady = true;
      updateFraming();
      stageRig.position.copy(rigTargetPos);

      // Quick fade/scale entrance transition (respects prefers-reduced-motion)
      if (prefersReducedMotion || !gsap) {
        stageRig.scale.setScalar(rigTargetScale);
        document.body.classList.remove('is-entering');
      } else {
        stageRig.scale.setScalar(rigTargetScale * 0.86);
        requestAnimationFrame(() => {
          document.body.classList.remove('is-entering');
          gsap.to(stageRig.scale, {
            x: rigTargetScale,
            y: rigTargetScale,
            z: rigTargetScale,
            duration: 0.34,
            ease: 'power3.out',
          });
        });
      }

      updateHUD();
    },
    undefined,
    (err) => {
      console.error('Failed to load rubiks_cube.glb on Play page:', err);
      document.body.classList.remove('is-entering');
    }
  );
}

// ---------------------------------------------------------------------------
// 60fps Render & Live Timer Loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const elapsed = clock.getElapsedTime();

  if (timerRunning && timerEl) {
    timerEl.textContent = formatTime(performance.now() - timerStartPerf);
  }

  if (!isLeaving) {
    updateFraming();
    updateSpotlightAndShadow(elapsed);
    const lerpAmt = prefersReducedMotion ? 1 : 0.16;
    stageRig.position.lerp(rigTargetPos, lerpAmt);
    if (isModelReady && !gsap?.isTweening(stageRig.scale)) {
      const nextScale = THREE.MathUtils.lerp(stageRig.scale.x, rigTargetScale, lerpAmt);
      stageRig.scale.setScalar(nextScale);
    }
  }

  // Smooth inertia after drag release
  if (!isDragging) {
    dragTarget.y += dragVel.y;
    dragTarget.x = Math.max(-1.45, Math.min(1.45, dragTarget.x + dragVel.x));
    dragVel.x *= 0.91;
    dragVel.y *= 0.91;
  }

  dragRot.x = THREE.MathUtils.lerp(dragRot.x, dragTarget.x, 0.14);
  dragRot.y = THREE.MathUtils.lerp(dragRot.y, dragTarget.y, 0.14);

  _qPitch.setFromAxisAngle(CAM_RIGHT, dragRot.x);
  _qYaw.setFromAxisAngle(WORLD_UP, dragRot.y);
  orbitGroup.quaternion.copy(_qPitch).multiply(_qYaw);

  renderer.render(scene, camera);
}

// Boot
initSolverWorker();
initInteractions();
loadModel();
requestAnimationFrame(animate);
