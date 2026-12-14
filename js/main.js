import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { METHOD_CATALOG } from './solvers/methods.js';
import { generateRandomScramble } from './solvers/cube-core.js';
import {
  ACT1_END,
  FLOOR_Y,
  CORE_REST_Y,
  EXPLODE_END,
  DROP_END,
  SETTLE_END,
  INSPECT_END,
  getCorePedestalZ,
  createAnatomyDescriptors,
  evaluateAnatomyMotion,
  runAnatomyMotionAudit,
} from './anatomy-motion.js';

/* ==========================================================================
   CUBE — 3D Motion Engine & Interactive Experience
   Exact "The Cube" Rendering Spec:
   - THREE.ColorManagement.enabled = false, LinearSRGBColorSpace, NoToneMapping
   - MeshLambertMaterial with exact hex colours
   - 3 lights in lightHolder group, no env map, no shadows
   - Cube scaled to 1/3 (whole cube = 1 unit), PerspectiveCamera(10) at (d,d,d)
   ========================================================================== */

THREE.ColorManagement.enabled = false;

const gsap = window.gsap;
const ScrollTrigger = window.ScrollTrigger;
const Lenis = window.Lenis;

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------
// Move Definitions (Singmaster Notation in Three.js Right-Handed Coords)
// +X=Right, -X=Left, +Y=Up, -Y=Down, +Z=Front, -Z=Back
// Clockwise looking AT face +A is -PI/2 around +A; looking AT -A is +PI/2
// ---------------------------------------------------------------------------
const FACE_CONFIG = {
  R: { axis: 'x', layer:  1, cwSign: -1, name: 'Right' },
  L: { axis: 'x', layer: -1, cwSign:  1, name: 'Left' },
  U: { axis: 'y', layer:  1, cwSign: -1, name: 'Up' },
  D: { axis: 'y', layer: -1, cwSign:  1, name: 'Down' },
  F: { axis: 'z', layer:  1, cwSign: -1, name: 'Front' },
  B: { axis: 'z', layer: -1, cwSign:  1, name: 'Back' },
  M: { axis: 'x', layer:  0, cwSign:  1, name: 'Middle slice' },
  E: { axis: 'y', layer:  0, cwSign:  1, name: 'Equatorial slice' },
  S: { axis: 'z', layer:  0, cwSign: -1, name: 'Standing slice' },
};

const ALL_BASIC_MOVES = ['R', "R'", 'L', "L'", 'U', "U'", 'D', "D'", 'F', "F'", 'B', "B'"];

// Live Scramble + Active Method Solution State (powered by off-main-thread Web Worker)
let currentScramble = generateRandomScramble(20);
let currentMethodId = 'lbl'; // Default: Beginner LBL
let activeSolution = null;
let timelineMoves = currentScramble.map(parseMove); // updated to [...scramble, ...solution.moves] once worker replies

function parseMove(notation) {
  const face = notation[0];
  const mod = notation.slice(1);
  const cfg = FACE_CONFIG[face];
  let turns = 1;
  let dir = 1; // +1 = CW, -1 = CCW
  if (mod === "'") dir = -1;
  if (mod === '2') turns = 2;
  const angle = cfg.cwSign * dir * (Math.PI / 2) * turns;
  const desc =
    mod === '2'
      ? `${cfg.name} · 180° half-turn`
      : mod === "'"
        ? `${cfg.name} · 90° counter-clockwise`
        : `${cfg.name} · 90° clockwise`;
  return { notation, face, mod, axis: cfg.axis, layer: cfg.layer, angle, desc };
}

function invertMove(notation) {
  if (notation.endsWith('2')) return notation;
  if (notation.endsWith("'")) return notation.slice(0, -1);
  return `${notation}'`;
}

// Reusable math objects (zero allocations per frame)
const _mat4 = new THREE.Matrix4();
const _vx = new THREE.Vector3();
const _vy = new THREE.Vector3();
const _vz = new THREE.Vector3();
const _axisVec = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _tmpPos = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _rayDir = new THREE.Vector3();

function snapCardinal(v) {
  const ax = Math.abs(v.x);
  const ay = Math.abs(v.y);
  const az = Math.abs(v.z);
  if (ax >= ay && ax >= az) {
    v.set(v.x >= 0 ? 1 : -1, 0, 0);
  } else if (ay >= ax && ay >= az) {
    v.set(0, v.y >= 0 ? 1 : -1, 0);
  } else {
    v.set(0, 0, v.z >= 0 ? 1 : -1);
  }
}

function snapQuaternionTo90(q) {
  _mat4.makeRotationFromQuaternion(q);
  _mat4.extractBasis(_vx, _vy, _vz);
  snapCardinal(_vx);
  snapCardinal(_vy);
  _vz.crossVectors(_vx, _vy); // guarantee right-handed orthonormal basis
  _mat4.makeBasis(_vx, _vy, _vz);
  q.setFromRotationMatrix(_mat4);
  q.normalize();
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const siteHeaderEl = document.getElementById('site-header');
const act1SpotlightBg = document.getElementById('act1-spotlight-bg');
const cubeStageBg = document.getElementById('cube-stage-bg');
const cubeContactGlow = document.getElementById('cube-contact-glow');
const canvasWrap = document.getElementById('canvas-wrap');
const canvas = document.getElementById('cube-canvas');
const preloaderEl = document.getElementById('preloader');
const preloaderBar = document.getElementById('preloader-bar');
const preloaderPct = document.getElementById('preloader-pct');
const preloaderStatus = document.getElementById('preloader-status');
const scrollProgressBar = document.getElementById('scroll-progress-bar');

// Unified 3-Act Story HUD
const scrambleNotationBg = document.getElementById('scramble-notation-bg');
const scrambleBigMove = document.getElementById('scramble-big-move');
const storyPin = document.querySelector('.story-pin');
const storyHudEl = document.querySelector('.story-hud');
const storyTopEl = document.querySelector('.story-top');
const storyActTabs = document.querySelectorAll('.act-tab');
const storyPhasePill = document.getElementById('story-phase-pill');
const storyPhaseLabel = document.getElementById('story-phase-label');
const storyAct1Layer = document.getElementById('story-act1-layer');
const storyAct1Header = document.getElementById('story-act1-header');
const storyAct23Layer = document.getElementById('story-act23-layer');
const storySideLeft = document.getElementById('story-side-left');
const storySideRight = document.getElementById('story-side-right');
const storyBottomEl = document.getElementById('story-bottom');
const methodControlPill = document.getElementById('method-control-pill');
const methodSelectEl = document.getElementById('method-select');
const btnNewScramble = document.getElementById('btn-new-scramble');
const btnAutoplay = document.getElementById('btn-autoplay');
const autoplayIconEl = document.getElementById('autoplay-icon');
const autoplayLabelEl = document.getElementById('autoplay-label');
const orderMethodHeading = document.getElementById('order-method-heading');
const scrambleCounterTotal = document.getElementById('scramble-counter-total');
const scrambleActiveMove = document.getElementById('scramble-active-move');
const scrambleActiveDesc = document.getElementById('scramble-active-desc');
const scrambleCounter = document.getElementById('scramble-counter');
const scrambleStepSub = document.getElementById('scramble-step-sub');
const scrambleStrip = document.getElementById('scramble-sequence-strip');
const scrambleProgressFill = document.getElementById('scramble-progress-fill');
const orderStepsList = document.getElementById('order-steps-list');
const orderSolvedBadge = document.getElementById('order-solved-badge');
const mobileStagePill = document.getElementById('mobile-stage-pill');
const mobileStageText = document.getElementById('mobile-stage-text');
const storyEndLabel = document.getElementById('story-end-label');

// Strictly phone-only helper (<= 600px) so desktop (> 600px) code paths remain 100% unchanged!
function isPhoneViewport() {
  return window.matchMedia('(max-width: 600px)').matches;
}

// Mobile / touch helper (<= 900px or coarse touch pointer): prevents Android/iOS address-bar
// height resizes from recalculating pinned ScrollTrigger spacers or running Lenis on touch.
// Standard desktop (> 900px, pointer: fine) always returns false and stays 100% unchanged.
function isMobileOrTouch() {
  return (
    window.matchMedia('(max-width: 900px)').matches ||
    window.matchMedia('(pointer: coarse)').matches
  );
}

let lastViewportWidth = window.innerWidth;
let stableMobileVh = window.innerHeight;
let pendingWidthRefresh = false;

function syncMobileStableVh(forceUpdate = false) {
  if (isMobileOrTouch()) {
    if (forceUpdate) {
      stableMobileVh = window.innerHeight;
    }
    document.documentElement.style.setProperty('--mobile-vh', `${stableMobileVh}px`);
  } else {
    document.documentElement.style.removeProperty('--mobile-vh');
  }
}
syncMobileStableVh(true);

// Act 1 Anatomy Teardown on the Ground HUD (Zero Leader Lines)
const act1TitleEl = document.getElementById('act1-title');
const act1SubEl = document.getElementById('act1-sub');
const floorLabelsLayer = document.getElementById('floor-labels-layer');
const floorLabelEls = {
  core: document.getElementById('floor-label-core'),
  centres: document.getElementById('floor-label-centres'),
  edges: document.getElementById('floor-label-edges'),
  corners: document.getElementById('floor-label-corners'),
};
const inspectDragZone = document.getElementById('inspect-drag-zone');
const inspectDragHint = document.getElementById('inspect-drag-hint');
const inspectInfoCard = document.getElementById('inspect-info-card');
const inspectStepDots = document.querySelectorAll('#inspect-step-dots span');
const inspectCountEl = document.getElementById('inspect-count');
const inspectKickerEl = document.getElementById('inspect-kicker');
const inspectStickersEl = document.getElementById('inspect-stickers');
const inspectTitleEl = document.getElementById('inspect-title');
const inspectFactEl = document.getElementById('inspect-fact');

// Horizontal Cards & About HUD
const knowledgeSectionEl = document.getElementById('knowledge');
const aboutSectionEl = document.getElementById('about');
const playSectionEl = document.getElementById('play');
const horizontalIndexEl = document.getElementById('horizontal-index');
const tryAlgoBtn = document.getElementById('try-algo-btn');

// Play Section HUD
const playStatusPill = document.getElementById('play-status-pill');
const playStatusText = document.getElementById('play-status-text');
const playMoveCount = document.getElementById('play-move-count');
const playHistoryTape = document.getElementById('play-history-tape');
const btnScramble = document.getElementById('btn-scramble');
const btnSolve = document.getElementById('btn-solve');
const btnSexyMove = document.getElementById('btn-sexy-move');
const btnResetView = document.getElementById('btn-reset-view');

// Stage Pads (for pixel-accurate 3D alignment!)
const stagePads = {
  hero: document.querySelector('.hero-stage-pad'),
  play: document.querySelector('.play-cube-pad'),
  themes: document.querySelector('.themes-stage-pad'),
  cta: document.querySelector('.cta-stage-pad'),
};

// ---------------------------------------------------------------------------
// Three.js Setup — Exact "The Cube" Look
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

// PerspectiveCamera fov 10 at (d, d, d) looking at origin:
// Isometric corner view — white (+Y) top, red (+Z) front-left, blue (+X) right
const CAM_D = 7;
const DEFAULT_CAM_FOV = 10;
const DEFAULT_CAM_POS = new THREE.Vector3(CAM_D, CAM_D, CAM_D);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0, 0);
const camera = new THREE.PerspectiveCamera(DEFAULT_CAM_FOV, window.innerWidth / window.innerHeight, 0.1, 200);
camera.position.copy(DEFAULT_CAM_POS);
camera.lookAt(DEFAULT_CAM_TARGET);

// Reference camera fixed at default fov=10 isometric pose so unprojectToOriginPlane is 100% immune to Act 1 camera blending
const defaultIsoCamera = new THREE.PerspectiveCamera(DEFAULT_CAM_FOV, window.innerWidth / window.innerHeight, 0.1, 200);
defaultIsoCamera.position.copy(DEFAULT_CAM_POS);
defaultIsoCamera.lookAt(DEFAULT_CAM_TARGET);
defaultIsoCamera.updateMatrixWorld(true);

const CAM_DIST = DEFAULT_CAM_POS.length();
const CAM_NORMAL = DEFAULT_CAM_POS.clone().normalize();
const CAM_RIGHT = new THREE.Vector3(1, 0, -1).normalize();
const CAM_FWD = new THREE.Vector3(1, 0, 1).normalize();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

// Exact Lights in holder group (no environment map, no shadows)
const lightHolder = new THREE.Group();
const ambientLight = new THREE.AmbientLight(0xffffff, 0.69 * Math.PI);
const dirLightKey = new THREE.DirectionalLight(0xffffff, 0.36 * Math.PI);
dirLightKey.position.set(1.5, 5, 3);
const dirLightFill = new THREE.DirectionalLight(0xffffff, 0.19 * Math.PI);
dirLightFill.position.set(-1.5, -5, -3);
lightHolder.add(ambientLight, dirLightKey, dirLightFill);
scene.add(lightHolder);

// Act 1 Studio-Only Lights (strictly 0.0 intensity everywhere outside Act 1!)
const act1KeyLight = new THREE.DirectionalLight(0xffffff, 0);
act1KeyLight.position.set(-2.2, 8.0, 5.6);
scene.add(act1KeyLight);

const act1CoreRimLight = new THREE.PointLight(0x38e8ff, 0, 10, 1.5);
act1CoreRimLight.position.set(0, 0.4, 1.8);
scene.add(act1CoreRimLight);

// Nested Rig Hierarchy:
// stageRig (section position & scale)
//   └── floatGroup (gentle sinusoidal float)
//         └── orbitGroup (isometric screen-space rotation + drag + mouse tilt)
//               └── cubeGroup (scaled to 1/3 -> whole cube = 1 unit; Cube_Core + 26 cubies)
const stageRig = new THREE.Group();
const floatGroup = new THREE.Group();
const orbitGroup = new THREE.Group();
const cubeGroup = new THREE.Group();
cubeGroup.scale.setScalar(1 / 3);

orbitGroup.add(cubeGroup);
floatGroup.add(orbitGroup);
stageRig.add(floatGroup);
scene.add(stageRig);

// Exact MeshLambertMaterial colours (matching "The Cube")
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
// Cube Model State & Materials
// ---------------------------------------------------------------------------
let isModelReady = false;
let isPreloaderDone = false;
let coreMesh = null;
const cubies = []; // 26 Object3D pieces
const cubieMap = new Map(); // name -> Object3D
const cubeMaterials = {}; // shared MeshLambertMaterial per material name (exact cube look)
const dimmedCubeMaterials = {}; // dimmed copies ONLY for ground pieces during Step 3 inspection
const stickerMaterials = {}; // Sticker_U/D/F/B/R/L -> THREE.MeshLambertMaterial

// Theme Palettes (ZERO PINK anywhere! Classic = exact "The Cube" colours)
const THEME_PALETTES = {
  classic: {
    Sticker_U: { hex: 0xfff7ff, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_D: { hex: 0xffef48, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_F: { hex: 0xef3923, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_B: { hex: 0xff8c0a, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_R: { hex: 0x41aac8, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_L: { hex: 0x82ca38, emissive: 0x000000, emissiveIntensity: 0 },
  },
  neon: {
    Sticker_U: { hex: 0xe8fbff, emissive: 0x38bdf8, emissiveIntensity: 0.12 },
    Sticker_D: { hex: 0xffe600, emissive: 0xfacc15, emissiveIntensity: 0.14 },
    Sticker_F: { hex: 0x00f0ff, emissive: 0x00e5ff, emissiveIntensity: 0.18 },
    Sticker_B: { hex: 0xff7a00, emissive: 0xfb923c, emissiveIntensity: 0.14 },
    Sticker_R: { hex: 0x2979ff, emissive: 0x3b82f6, emissiveIntensity: 0.16 },
    Sticker_L: { hex: 0x00ff85, emissive: 0x10b981, emissiveIntensity: 0.16 },
  },
  mono: {
    Sticker_U: { hex: 0xf8fafc, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_D: { hex: 0xcbd5e1, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_F: { hex: 0x94a3b8, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_B: { hex: 0x64748b, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_R: { hex: 0x475569, emissive: 0x000000, emissiveIntensity: 0 },
    Sticker_L: { hex: 0x283548, emissive: 0x000000, emissiveIntensity: 0 },
  },
};

// Studio stage backdrop box state
const stageBoxCur = { x: 0, y: 0, w: 0, h: 0, opacity: 0, initialized: false };
const stageBoxTarget = { x: 0, y: 0, w: 0, h: 0, opacity: 0 };

// Precomputed deterministic snapshots for Section 3 (41 states: 0..40)
let scrambleSnapshots = [];

// Interactive Move Queue (never runs two turns simultaneously!)
const moveQueue = [];
let isTurning = false;
let activeTurnTween = null;
let activePivot = null;
let activeTurnCubies = [];

// Play Sandbox State
let playHistory = [];
let playSavedState = null; // persists user's cube state if they scroll away and back
let isAutoSolving = false;

// Hero Ambient Random Turn State
let heroMoveHistory = [];
let heroIdleTimer = null;

// Section Choreography State
let activeSection = 'preloader';
let storyProgress = 0;
let explodeFactor = 0;
let solvedSpinAngle = 0;
let lastRenderedStoryKey = '';

// Rig & Drag Kinematics (baseRot 0,0 = exact isometric corner view from (d,d,d))
const rigTargetPos = new THREE.Vector3(0, 0, 0);
let rigTargetScale = 0.68;

const baseRot = { x: 0, y: 0 };
const curRot = { x: 0, y: 0 };
const dragRot = { x: 0, y: 0 };
const dragTarget = { x: 0, y: 0 };
const dragVel = { x: 0, y: 0 };
const mouseTilt = { x: 0, y: 0 };
const mouseTarget = { x: 0, y: 0 };
let isDragging = false;
let activePointerId = null;
let lastPointer = { x: 0, y: 0 };

// ---------------------------------------------------------------------------
// Cube State Snapshots & Strict Pivot Turn Engine
// ---------------------------------------------------------------------------
function captureCubieStates() {
  return cubies.map((c) => ({
    pos: c.position.clone(),
    quat: c.quaternion.clone(),
  }));
}

function restoreCubieStates(states) {
  detachCentresFromCore();
  abortActiveTurn();
  for (let i = 0; i < cubies.length; i++) {
    cubies[i].position.copy(states[i].pos);
    cubies[i].quaternion.copy(states[i].quat);
    cubies[i].scale.set(1, 1, 1);
  }
}

function resetCubeToSolved() {
  detachCentresFromCore();
  abortActiveTurn();
  for (const c of cubies) {
    c.position.copy(c.userData.homePos);
    c.quaternion.identity();
    c.scale.set(1, 1, 1);
  }
  if (coreMesh) {
    coreMesh.scale.set(1, 1, 1);
  }
}

function abortActiveTurn() {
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
  isAutoSolving = false;
}

function enqueueMove(notation, options = {}) {
  const { duration = 0.3, ease = 'power2.inOut', onComplete = null, tag = 'play' } = options;
  moveQueue.push({ move: parseMove(notation), duration, ease, onComplete, tag });
  processMoveQueue();
}

function processMoveQueue() {
  if (isTurning || moveQueue.length === 0 || !isModelReady) return;
  const item = moveQueue.shift();
  const { move, duration, ease, onComplete } = item;

  isTurning = true;

  // 1. Pick the 9 cubies whose rounded grid coordinate matches the move layer
  const selected = cubies.filter((c) => Math.round(c.position[move.axis]) === move.layer);

  // 2. Attach to temporary pivot Object3D inside cubeGroup
  const pivot = new THREE.Object3D();
  pivot.position.set(0, 0, 0);
  pivot.rotation.set(0, 0, 0);
  cubeGroup.add(pivot);
  cubeGroup.updateMatrixWorld(true);

  for (const c of selected) {
    pivot.attach(c);
  }

  activePivot = pivot;
  activeTurnCubies = selected;

  const actualDuration = prefersReducedMotion ? Math.min(duration, 0.08) : duration;

  const finalize = () => {
    pivot.rotation[move.axis] = move.angle;
    pivot.updateMatrixWorld(true);

    // 3. Re-attach to cubeGroup and snap positions to integers & quaternions to nearest 90°
    for (const c of selected) {
      cubeGroup.attach(c);
      c.position.set(
        Math.round(c.position.x),
        Math.round(c.position.y),
        Math.round(c.position.z)
      );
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
// Precompute Deterministic Snapshots for Scramble (0..20) + Real Solution (20..20+N)
// ---------------------------------------------------------------------------
function precomputeScrambleSnapshots() {
  if (cubies.length !== 26) return;
  const snaps = [];
  let current = cubies.map((c) => ({
    pos: c.userData.homePos.clone(),
    quat: new THREE.Quaternion(),
  }));
  snaps.push(current.map((s) => ({ pos: s.pos.clone(), quat: s.quat.clone() })));

  for (let step = 0; step < timelineMoves.length; step++) {
    const move = timelineMoves[step];
    const axisVec = new THREE.Vector3(
      move.axis === 'x' ? 1 : 0,
      move.axis === 'y' ? 1 : 0,
      move.axis === 'z' ? 1 : 0
    );
    const rotQ = new THREE.Quaternion().setFromAxisAngle(axisVec, move.angle);

    current = current.map((s) => {
      const pos = s.pos.clone();
      const quat = s.quat.clone();
      if (Math.round(pos[move.axis]) === move.layer) {
        pos.applyQuaternion(rotQ);
        pos.set(Math.round(pos.x), Math.round(pos.y), Math.round(pos.z));
        quat.premultiply(rotQ);
        snapQuaternionTo90(quat);
      }
      return { pos, quat };
    });

    snaps.push(current.map((s) => ({ pos: s.pos.clone(), quat: s.quat.clone() })));
  }

  scrambleSnapshots = snaps;
}

// ---------------------------------------------------------------------------
// Off-Main-Thread Solver Worker & Live Method Switching
// ---------------------------------------------------------------------------
let solverWorker = null;
let solverReqId = 0;
let currentStripMode = ''; // 'scramble' | 'solution'
let act3ChipEls = []; // flat array of solution chip spans for O(1) active highlighting

function initSolverWorker() {
  try {
    solverWorker = new Worker('js/solvers/solver.worker.js', { type: 'module' });
    solverWorker.addEventListener('message', (e) => {
      const { reqId, ok, result, error } = e.data || {};
      if (reqId !== solverReqId) return; // ignore stale responses
      if (methodControlPill) methodControlPill.classList.remove('is-solving');
      if (!ok) {
        console.error('Solver worker error:', error);
        return;
      }
      applyNewSolution(result);
    });
  } catch (err) {
    console.error('Failed to spawn solver worker:', err);
  }
}

function requestSolve(scramble, methodId) {
  currentMethodId = methodId;
  if (methodSelectEl && methodSelectEl.value !== methodId) {
    methodSelectEl.value = methodId;
  }
  updateSelectedMethodCard(methodId);
  stopAutoPlay();

  solverReqId++;
  const myReq = solverReqId;
  if (methodControlPill) methodControlPill.classList.add('is-solving');

  if (solverWorker) {
    solverWorker.postMessage({ reqId: myReq, scramble, methodId });
  }
}

function applyNewSolution(solution) {
  activeSolution = solution;
  timelineMoves = [...currentScramble.map(parseMove), ...solution.moves.map(parseMove)];
  if (isModelReady) {
    precomputeScrambleSnapshots();
  }

  // Update Act 3 Right Panel stages
  renderOrderStagesUI(solution);

  // Force clean strip & HUD refresh even mid-scroll (zero drift!)
  currentStripMode = '';
  lastRenderedStoryKey = '';
  if (isModelReady && activeSection === 'story') {
    applyStoryProgress(storyProgress);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderOrderStagesUI(solution) {
  if (!orderStepsList || !solution) return;
  if (orderMethodHeading) {
    orderMethodHeading.textContent = `ACT 3 // ${solution.methodName.toUpperCase()}`;
  }
  orderStepsList.innerHTML = '';
  solution.stages.forEach((st, idx) => {
    const li = document.createElement('li');
    li.dataset.step = String(idx);
    li.innerHTML = `<span class="os-dot" style="--st-dot:${st.color}"></span><span class="os-num">0${idx + 1}</span><span class="os-name">${escapeHtml(st.name)}</span><span class="os-tick" aria-hidden="true">✓</span>`;
    orderStepsList.appendChild(li);
  });
}

function updateSequenceStripScrollMasks() {
  if (!scrambleStrip || !scrambleStrip.classList.contains('is-grouped')) {
    scrambleStrip?.classList.remove('can-scroll-left', 'can-scroll-right');
    return;
  }
  const maxScroll = Math.max(0, scrambleStrip.scrollWidth - scrambleStrip.clientWidth);
  scrambleStrip.classList.toggle('can-scroll-left', scrambleStrip.scrollLeft > 4);
  scrambleStrip.classList.toggle('can-scroll-right', maxScroll - scrambleStrip.scrollLeft > 4);
}

function renderScrambleStripForAct2() {
  if (currentStripMode === 'scramble') return;
  currentStripMode = 'scramble';
  act3ChipEls = [];
  scrambleStrip.classList.remove('is-grouped', 'can-scroll-left', 'can-scroll-right');
  scrambleStrip.innerHTML = '';
  currentScramble.forEach((m, idx) => {
    const el = document.createElement('span');
    el.className = 'seq-pill';
    el.textContent = m;
    el.dataset.idx = String(idx);
    scrambleStrip.appendChild(el);
  });
}

function renderSolutionStripForAct3() {
  if (!activeSolution) return;
  if (currentStripMode === 'solution') return;
  currentStripMode = 'solution';
  act3ChipEls = [];
  scrambleStrip.classList.add('is-grouped');
  scrambleStrip.innerHTML = '';

  activeSolution.stages.forEach((st) => {
    if (st.moves.length === 0) return;
    const group = document.createElement('div');
    group.className = 'stage-chip-group';
    group.style.setProperty('--st-color', st.color);

    const lbl = document.createElement('span');
    lbl.className = 'stage-chip-label';
    lbl.textContent = st.name;
    group.appendChild(lbl);

    const movesRow = document.createElement('div');
    movesRow.className = 'stage-chip-moves';
    st.moves.forEach((mv, localIdx) => {
      const chip = document.createElement('span');
      chip.className = 'seq-pill';
      chip.textContent = mv;
      chip.dataset.solIdx = String(st.startIdx + localIdx);
      movesRow.appendChild(chip);
      act3ChipEls[st.startIdx + localIdx] = chip;
    });
    group.appendChild(movesRow);
    scrambleStrip.appendChild(group);
  });
  scrambleStrip.scrollLeft = 0;
  updateSequenceStripScrollMasks();
}

function initScrambleStrip() {
  renderScrambleStripForAct2();
  if (scrambleStrip) {
    scrambleStrip.addEventListener('scroll', updateSequenceStripScrollMasks, { passive: true });
  }
}

// Real geometric solved check across all 26 cubies (positions + sticker orientations)
// Note: 6 centre pieces are symmetric around their own outward normal (90°/180°/270° in-place spin is solved!)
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

function getMaxCubieDrift() {
  if (!isModelReady || cubies.length !== 26) return -1;
  let maxErr = 0;
  for (const c of cubies) {
    const hp = c.userData.homePos;
    const dx = Math.abs(c.position.x - hp.x);
    const dy = Math.abs(c.position.y - hp.y);
    const dz = Math.abs(c.position.z - hp.z);
    const manhattan = Math.abs(hp.x) + Math.abs(hp.y) + Math.abs(hp.z);
    let rotErr;
    if (manhattan === 1) {
      _tmpPos.copy(hp).applyQuaternion(c.quaternion);
      rotErr = Math.max(0, 1 - _tmpPos.dot(hp));
    } else {
      rotErr = 1 - Math.abs(c.quaternion.w);
    }
    maxErr = Math.max(maxErr, dx, dy, dz, rotErr);
  }
  return maxErr;
}

// Helper: render deterministic snapshot + partial layer turn for move stepIdx
function applyTimelineStep(stepIdx, localT) {
  const baseSnap = scrambleSnapshots[stepIdx];
  const move = timelineMoves[stepIdx];
  if (!baseSnap || !move) return;
  const easedT = prefersReducedMotion ? (localT > 0.5 ? 1 : 0) : easeInOutCubic(localT);

  _axisVec.set(
    move.axis === 'x' ? 1 : 0,
    move.axis === 'y' ? 1 : 0,
    move.axis === 'z' ? 1 : 0
  );
  _tmpQuat.setFromAxisAngle(_axisVec, move.angle * easedT);

  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    const snap = baseSnap[i];
    _tmpPos.copy(snap.pos);
    c.quaternion.copy(snap.quat);

    if (Math.round(_tmpPos[move.axis]) === move.layer) {
      _tmpPos.applyQuaternion(_tmpQuat);
      c.quaternion.premultiply(_tmpQuat);
    }
    c.position.copy(_tmpPos);
  }
}

function updateOrderStepsUI(activeStageIdx, completedMask, allDone) {
  if (!orderStepsList) return;
  const items = orderStepsList.children;
  for (let i = 0; i < items.length; i++) {
    const isDone = allDone || Boolean(completedMask[i]);
    items[i].classList.toggle('is-done', isDone);
    items[i].classList.toggle('is-active', !allDone && !isDone && i === activeStageIdx);
  }
  if (orderSolvedBadge) {
    orderSolvedBadge.classList.toggle('is-visible', allDone);
  }
}

function setBigWatermarkText(text) {
  if (!scrambleBigMove) return;
  scrambleBigMove.textContent = text;
  scrambleBigMove.classList.toggle('is-word', text.length > 3);
}

// ---------------------------------------------------------------------------
// Story Timeline Boundaries & Act 1 "Teardown on the Ground" Engine
//   ACT 1 (0.00–0.45) Anatomy : Explode -> Fall & Settle -> Inspect 4 Pieces -> Reassemble
//   ACT 2 (0.45–0.62) Chaos   : Random 20-move scramble
//   ACT 3 (0.62–1.00) Order   : Real solver solution (0.62–0.94) + SOLVED ✓ dwell (0.94–1.00)
// ---------------------------------------------------------------------------
const ACT2_END = 0.62;
const SOLVED_DWELL_START = 0.94;

const INSPECT_SPECS = [
  {
    key: 'core',
    kicker: '01 / 04 · CORE',
    title: 'Cube Core',
    count: '×1',
    stickers: '0 STICKERS · 3 AXLES',
    fact: 'Holds the 6 centres on 3 axles; the centres only spin, never move.',
    floorKey: 'core',
  },
  {
    key: 'centre',
    kicker: '02 / 04 · CENTRE',
    title: 'Centre Piece',
    count: '×6',
    stickers: '1 STICKER',
    fact: '1 sticker; fixes each face’s colour.',
    floorKey: 'centres',
    heroCubieName: 'Cubie_0_0_1', // Red Front Centre
  },
  {
    key: 'edge',
    kicker: '03 / 04 · EDGE',
    title: 'Edge Piece',
    count: '×12',
    stickers: '2 STICKERS',
    fact: '2 stickers; 12 places × 2 flips.',
    floorKey: 'edges',
    heroCubieName: 'Cubie_0_1_1', // White-Red Edge
  },
  {
    key: 'corner',
    kicker: '04 / 04 · CORNER',
    title: 'Corner Piece',
    count: '×8',
    stickers: '3 STICKERS',
    fact: '3 stickers; 8 places × 3 twists.',
    floorKey: 'corners',
    heroCubieName: 'Cubie_1_1_1', // White-Red-Blue Corner
  },
];

// Anatomy 3D Dark Glossy Floor, Core Pedestal, Per-Piece Contact Shadows & Reflections
const anatomyFloorGroup = new THREE.Group();
anatomyFloorGroup.visible = false;
cubeGroup.add(anatomyFloorGroup);

let floorDiscMat = null;
let pedestalMesh = null;
let pedestalRimMesh = null;
let pedestalMat = null;
let pedestalRimMat = null;
let floorShadowMeshes = []; // 26 cubie soft black contact shadows
let floorReflMeshes = []; // 26 cubie subtle glossy floor colour reflections
let coreShadowMesh = null;
let anatomyDataReady = false;
let currentAnatomyStep = 'none';
let currentInspectSlot = -1;
let isDimStateApplied = false;
let lastDimKey = '';
let currentAct1CamBlend = 0;
let currentAct1SpotlightAlpha = 0;
let activeStep3Blur = 0;
let activeStep3HeroObjs = [];

// Core Inspect parenting & thin Fresnel cyan edge rim highlight
const CORE_AXLE_OFFSET = 1.15; // seats each centre cleanly at its axle end with a clear gap around the 0.46 core ball!
let centresAttachedToCore = false;
let coreRimOverlayMesh = null;
let coreRimMat = null;
const _invCoreMat = new THREE.Matrix4();
const _vFloorLocal = new THREE.Vector3();
const _vStageLocal = new THREE.Vector3();
const _vSeatLocal = new THREE.Vector3();
const _qFloorLocal = new THREE.Quaternion();

function attachCentresToCore() {
  if (!coreMesh) return;
  for (const c of cubies) {
    if (c.userData.pieceType === 'centre' && c.parent !== coreMesh) {
      coreMesh.add(c);
    }
  }
  centresAttachedToCore = true;
}

function detachCentresFromCore() {
  if (!centresAttachedToCore) return;
  for (const c of cubies) {
    if (c.parent !== cubeGroup) {
      cubeGroup.add(c);
    }
  }
  centresAttachedToCore = false;
}

function buildCoreFresnelRimOverlay() {
  if (!coreMesh || coreRimOverlayMesh) return;
  coreRimMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    uniforms: {
      uColor: { value: new THREE.Color(0x00e5ff) },
      uStrength: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uStrength;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        // Razor-thin grazing-angle edge rim ONLY — keeps the Core body pure black #08101a!
        float rim = pow(clamp(1.0 - ndotv, 0.0, 1.0), 4.4);
        float alpha = rim * uStrength;
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });

  // Clone geometry of every mesh inside Cube_Core (no userData.matNames so dimming never alters it)
  coreRimOverlayMesh = new THREE.Group();
  coreRimOverlayMesh.name = 'Cube_Core_RimOverlay';
  coreRimOverlayMesh.visible = false;
  coreMesh.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const rimMesh = new THREE.Mesh(child.geometry, coreRimMat);
    rimMesh.scale.setScalar(1.006);
    rimMesh.renderOrder = 2;
    coreRimOverlayMesh.add(rimMesh);
  });
  coreMesh.add(coreRimOverlayMesh);
}

// Step 3 Inspect Piece 360° Interactive Drag State
const inspectDragTarget = { x: 0, y: 0 };
const inspectDragCur = { x: 0, y: 0 };
let isInspectDragging = false;
let inspectPointerId = null;
let lastInspectPointer = { x: 0, y: 0 };
let userHasInspectedDragged = false;
let inspectSpinAngle = 0;

// Act 1 Camera Scratch & Single-Context 60fps Depth-of-Field Blur Pass (Step 3 only)
const _camPosScratch = new THREE.Vector3();
const _camTargetScratch = new THREE.Vector3();
const _camLookScratch = new THREE.Vector3();
const _act1CamTargetVec = new THREE.Vector3();
const _heroRayPt = new THREE.Vector3();
const _heroRayDir = new THREE.Vector3();
const _coreWorldPos = new THREE.Vector3();

let dofRT = null;
let dofScene = null;
let dofCamera = null;
let dofMat = null;

function ensureDofPass() {
  const rw = Math.max(2, Math.floor(window.innerWidth * 0.5));
  const rh = Math.max(2, Math.floor(window.innerHeight * 0.5));
  if (!dofRT) {
    dofRT = new THREE.WebGLRenderTarget(rw, rh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
    });
    dofCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    dofScene = new THREE.Scene();
    dofMat = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTex: { value: dofRT.texture },
        uTexel: { value: new THREE.Vector2(1 / rw, 1 / rh) },
        uBlur: { value: 0 },
        uDim: { value: 1 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uTex;
        uniform vec2 uTexel;
        uniform float uBlur;
        uniform float uDim;
        varying vec2 vUv;
        void main() {
          vec4 acc = texture2D(uTex, vUv) * 0.16;
          float r1 = uBlur * 1.45;
          float r2 = uBlur * 2.85;
          vec2 t = uTexel;
          acc += texture2D(uTex, vUv + vec2( 1.000,  0.000) * r1 * t) * 0.08;
          acc += texture2D(uTex, vUv + vec2( 0.500,  0.866) * r1 * t) * 0.08;
          acc += texture2D(uTex, vUv + vec2(-0.500,  0.866) * r1 * t) * 0.08;
          acc += texture2D(uTex, vUv + vec2(-1.000,  0.000) * r1 * t) * 0.08;
          acc += texture2D(uTex, vUv + vec2(-0.500, -0.866) * r1 * t) * 0.08;
          acc += texture2D(uTex, vUv + vec2( 0.500, -0.866) * r1 * t) * 0.08;
          acc += texture2D(uTex, vUv + vec2( 0.866,  0.500) * r2 * t) * 0.06;
          acc += texture2D(uTex, vUv + vec2( 0.000,  1.000) * r2 * t) * 0.06;
          acc += texture2D(uTex, vUv + vec2(-0.866,  0.500) * r2 * t) * 0.06;
          acc += texture2D(uTex, vUv + vec2(-0.866, -0.500) * r2 * t) * 0.06;
          acc += texture2D(uTex, vUv + vec2( 0.000, -1.000) * r2 * t) * 0.06;
          acc += texture2D(uTex, vUv + vec2( 0.866, -0.500) * r2 * t) * 0.06;
          gl_FragColor = vec4(acc.rgb * uDim, acc.a);
        }
      `,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), dofMat);
    dofScene.add(quad);
  } else if (dofRT.width !== rw || dofRT.height !== rh) {
    dofRT.setSize(rw, rh);
    dofMat.uniforms.uTexel.value.set(1 / rw, 1 / rh);
  }
}

// Reusable scratch vectors/quaternions for Act 1 (zero per-frame GC!)
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qC = new THREE.Quaternion();
const _qId = new THREE.Quaternion();
const _lblAnchors = {
  core: new THREE.Vector3(),
  centres: new THREE.Vector3(),
  edges: new THREE.Vector3(),
  corners: new THREE.Vector3(),
};

function getKnollingFloorPos(c, isMobile, out) {
  const layout = isMobile ? c.userData.knollMobile : c.userData.knollDesktop;
  return out.set(layout.x, FLOOR_Y + 0.5, layout.z);
}

function getCubiePrimaryStickerHex(hp) {
  if (hp.y === 1) return EXACT_CUBE_COLORS.Sticker_U;
  if (hp.y === -1) return EXACT_CUBE_COLORS.Sticker_D;
  if (hp.z === 1) return EXACT_CUBE_COLORS.Sticker_F;
  if (hp.z === -1) return EXACT_CUBE_COLORS.Sticker_B;
  if (hp.x === 1) return EXACT_CUBE_COLORS.Sticker_R;
  return EXACT_CUBE_COLORS.Sticker_L;
}

// Shared collision-free Act 1 choreography descriptors & scratch outputs (zero per-frame GC!)
let anatomyDescriptors = [];
const anatomyOutCore = { x: 0, y: 0, z: 0 };
let anatomyOutCubies = [];

function buildAnatomyFloor() {
  // 1. Large dark glossy studio floor plane with soft monochrome Play-page spotlight pool (ZERO cyan radar rings!)
  const floorCanvas = document.createElement('canvas');
  floorCanvas.width = 1024;
  floorCanvas.height = 1024;
  const ctx = floorCanvas.getContext('2d');
  const cx = 512;
  const cy = 512;

  // Light-grey monochrome pool of light on dark glossy floor fading smoothly to pure black
  const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 495);
  grad.addColorStop(0.0, 'rgba(188, 193, 200, 0.72)');
  grad.addColorStop(0.16, 'rgba(148, 154, 162, 0.60)');
  grad.addColorStop(0.34, 'rgba(92, 97, 105, 0.44)');
  grad.addColorStop(0.54, 'rgba(38, 41, 47, 0.30)');
  grad.addColorStop(0.76, 'rgba(12, 13, 16, 0.15)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle glossy studio floor micro-dither to prevent gradient banding
  const imgData = ctx.getImageData(0, 0, 1024, 1024);
  const d = imgData.data;
  let seed = 1337;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 6) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const n = ((seed >>> 24) / 255 - 0.5) * 3.2;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const floorTex = new THREE.CanvasTexture(floorCanvas);
  floorDiscMat = new THREE.MeshPhongMaterial({
    map: floorTex,
    color: 0xffffff,
    specular: 0x727884,
    shininess: 88,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), floorDiscMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(0, FLOOR_Y, 0.3);
  anatomyFloorGroup.add(floorMesh);

  // 2. Small round dark matte anodized pedestal for Cube_Core at front-centre (no specular blob!)
  pedestalMat = new THREE.MeshLambertMaterial({
    color: 0x161920,
    transparent: true,
    opacity: 0,
  });
  pedestalMesh = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 1.18, 0.22, 64), pedestalMat);
  pedestalMesh.position.set(0, FLOOR_Y + 0.11, getCorePedestalZ(false));
  anatomyFloorGroup.add(pedestalMesh);

  pedestalRimMat = new THREE.MeshBasicMaterial({
    color: 0xb6beca,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  pedestalRimMesh = new THREE.Mesh(new THREE.RingGeometry(0.99, 1.03, 64), pedestalRimMat);
  pedestalRimMesh.rotation.x = -Math.PI / 2;
  pedestalRimMesh.position.set(0, FLOOR_Y + 0.224, getCorePedestalZ(false));
  anatomyFloorGroup.add(pedestalRimMesh);

  // 3. Shared radial soft black contact shadow texture (under every piece!)
  const shCanvas = document.createElement('canvas');
  shCanvas.width = 64;
  shCanvas.height = 64;
  const sctx = shCanvas.getContext('2d');
  const sgrad = sctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  sgrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.78)');
  sgrad.addColorStop(0.45, 'rgba(0, 0, 0, 0.40)');
  sgrad.addColorStop(0.78, 'rgba(0, 0, 0, 0.11)');
  sgrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  sctx.fillStyle = sgrad;
  sctx.fillRect(0, 0, 64, 64);
  const shadowTex = new THREE.CanvasTexture(shCanvas);
  const shadowGeo = new THREE.PlaneGeometry(1.52, 1.52);

  // 4. Shared soft glossy reflection falloff texture (tinted per piece for subtle floor reflection!)
  const rfCanvas = document.createElement('canvas');
  rfCanvas.width = 64;
  rfCanvas.height = 64;
  const rctx = rfCanvas.getContext('2d');
  const rgrad = rctx.createRadialGradient(32, 32, 2, 32, 32, 29);
  rgrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.85)');
  rgrad.addColorStop(0.42, 'rgba(255, 255, 255, 0.32)');
  rgrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  rctx.fillStyle = rgrad;
  rctx.fillRect(0, 0, 64, 64);
  const reflTex = new THREE.CanvasTexture(rfCanvas);
  const reflGeo = new THREE.PlaneGeometry(1.24, 1.24);

  floorShadowMeshes = [];
  floorReflMeshes = [];

  cubies.forEach((c) => {
    const shMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const shMesh = new THREE.Mesh(shadowGeo, shMat);
    shMesh.rotation.x = -Math.PI / 2;
    shMesh.position.y = FLOOR_Y + 0.018;
    anatomyFloorGroup.add(shMesh);
    floorShadowMeshes.push(shMesh);

    const rfMat = new THREE.MeshBasicMaterial({
      map: reflTex,
      color: getCubiePrimaryStickerHex(c.userData.homePos),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const rfMesh = new THREE.Mesh(reflGeo, rfMat);
    rfMesh.rotation.x = -Math.PI / 2;
    rfMesh.position.y = FLOOR_Y + 0.01;
    anatomyFloorGroup.add(rfMesh);
    floorReflMeshes.push(rfMesh);
  });

  const coreShMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  coreShadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 2.7), coreShMat);
  coreShadowMesh.rotation.x = -Math.PI / 2;
  coreShadowMesh.position.y = FLOOR_Y + 0.014;
  anatomyFloorGroup.add(coreShadowMesh);
}

function precomputeAnatomyLayout() {
  if (cubies.length !== 26) return;

  // Build deterministic collision-free layout & unique scatter landing slots from shared module
  const specs = cubies.map((c) => ({
    name: c.name,
    hx: c.userData.homePos.x,
    hy: c.userData.homePos.y,
    hz: c.userData.homePos.z,
  }));
  anatomyDescriptors = createAnatomyDescriptors(specs);
  anatomyOutCubies = cubies.map(() => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 }));

  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    const d = anatomyDescriptors[i];
    c.userData.pieceType = d.pieceType;
    c.userData.knollDesktop = d.knollDesktop;
    c.userData.knollMobile = d.knollMobile;
    c.userData.floorQuat = new THREE.Quaternion(d.floorQuat.x, d.floorQuat.y, d.floorQuat.z, d.floorQuat.w);
  }

  buildAnatomyFloor();
  anatomyDataReady = true;
}

function getAct1SafeBand(w, h) {
  if (w <= 600) {
    // Phone-only safe band: compact header + 2-row top HUD leaves >= 55-70% of height for 3D stage!
    const navBottom = (siteHeaderEl?.getBoundingClientRect().bottom || 62) + 6;
    const headerBottom = storyAct1Header?.getBoundingClientRect().bottom || 0;
    const minTopReserve = h * 0.21;
    const topPx = Math.max(minTopReserve, navBottom + 54, headerBottom > 40 ? headerBottom + 12 : minTopReserve);

    const botTop = storyBottomEl?.getBoundingClientRect().top || h - 48;
    const bottomPx = Math.min(h - 30, botTop > h * 0.6 ? botTop - 8 : h - 48);
    const safeH = Math.max(220, bottomPx - topPx);
    const safeCenterY = topPx + safeH * 0.5;
    return { topPx, bottomPx, safeH, safeCenterY };
  }

  const isMobile = w <= 900;
  // Reserve top band strictly below navbar + top HUD + Act 1 heading & 2-line subtitle (min ~24% of stage)
  const navBottom = (siteHeaderEl?.getBoundingClientRect().bottom || 74) + 12;
  const headerBottom = storyAct1Header?.getBoundingClientRect().bottom || 0;
  const minTopReserve = h * (isMobile ? 0.25 : 0.255);
  const topPx = Math.max(minTopReserve, navBottom + 60, headerBottom > 40 ? headerBottom + 20 : minTopReserve);

  const botTop = storyBottomEl?.getBoundingClientRect().top || h - 54;
  const bottomPx = Math.min(h - 36, botTop > h * 0.6 ? botTop - 10 : h - 54);
  const safeH = Math.max(220, bottomPx - topPx);
  const safeCenterY = topPx + safeH * 0.5;
  return { topPx, bottomPx, safeH, safeCenterY };
}

function updateStoryCamera(p) {
  const isAct1 = activeSection === 'story' && p < ACT1_END;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isMobile = w <= 900;

  if (!isAct1) {
    if (currentAct1CamBlend > 0.0001 || Math.abs(camera.fov - DEFAULT_CAM_FOV) > 0.001 || camera.view) {
      currentAct1CamBlend = 0;
      camera.clearViewOffset();
      camera.fov = DEFAULT_CAM_FOV;
      camera.position.copy(DEFAULT_CAM_POS);
      camera.lookAt(DEFAULT_CAM_TARGET);
      camera.updateProjectionMatrix();
    }
    return 0;
  }

  // Smooth blend from default isometric fov=10 camera into Act 1 low 3/4 perspective camera (fov=32°) & back
  const camBlend = smoothstep(0.01, 0.055, p) * (1 - smoothstep(0.395, 0.448, p));
  currentAct1CamBlend = camBlend;

  const { topPx, bottomPx, safeH, safeCenterY } = getAct1SafeBand(w, h);
  const safeFrac = safeH / Math.max(1, h);

  const floorPhaseT = smoothstep(0.074, 0.132, p) * (1 - smoothstep(0.395, 0.442, p));
  const dropZoomOut = smoothstep(0.072, 0.092, p) * (1 - smoothstep(0.116, 0.142, p));
  const dollyT = smoothstep(0.165, 0.198, p) * (1 - smoothstep(0.378, 0.398, p));
  const targetFov = 32;
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(targetFov * 0.5));
  const aspect = Math.max(0.35, camera.aspect);

  // Fill ~80% of stage width AND guarantee 100% vertical fit inside safe band below heading+subtitle!
  const gridWorldW = isMobile ? 8.8 / 3 : 14.0 / 3;
  const fillFraction = isMobile ? 0.84 : 0.80;
  const dWidth = gridWorldW / fillFraction / (2 * tanHalf * aspect);

  // Settled Knolling projected vertical world span (~2.32 world units desktop, ~3.45 mobile) must fit inside 86% of safeH!
  const knollWorldV = isMobile ? 3.55 : 2.38;
  const dHeight = (knollWorldV / (0.86 * safeFrac)) / (2 * tanHalf);
  const dBase = isMobile
    ? Math.max(7.6, Math.min(15.5, Math.max(dWidth, dHeight)))
    : Math.max(6.9, Math.min(10.2, Math.max(dWidth, dHeight)));

  // Exploded cube (diameter ~2.35 world units) & mid-air Drop arcs fit strictly inside safeH!
  const explodeDist = Math.max(isMobile ? 8.8 : 7.3, (2.45 / (0.84 * safeFrac)) / (2 * tanHalf));
  const dropDistMult = 1 + dropZoomOut * (isMobile ? 0.18 : 0.28);
  const dist = THREE.MathUtils.lerp(explodeDist, dBase * (1 - dollyT * 0.15), floorPhaseT) * dropDistMult;

  // Crisp 3/4 studio camera: 32° above floor on desktop (36° mobile) so every Knolling row has clean daylight separation
  const elevDeg = THREE.MathUtils.lerp(
    isMobile ? 24 : 22,
    THREE.MathUtils.lerp(isMobile ? 36 : 32, isMobile ? 26 : 24, dollyT),
    floorPhaseT
  );
  const azimDeg = THREE.MathUtils.lerp(22, 0, floorPhaseT);
  const elevRad = THREE.MathUtils.degToRad(elevDeg);
  const azimRad = THREE.MathUtils.degToRad(azimDeg);

  // Centre the lookAt target on the active 3D geometry (Explode centre -> Drop mid-air -> Knolling floor midpoint),
  // and shift the frustum principal point smoothly via setViewOffset onto safeCenterY (strictly below heading+subtitle)!
  const knollTargetY = isMobile ? -0.58 : -0.56;
  const knollTargetZ = isMobile ? -0.25 : 0.30;
  const targetY =
    THREE.MathUtils.lerp(0.31, knollTargetY, floorPhaseT) + dropZoomOut * (isMobile ? 0.24 : 0.36);
  const targetZ = THREE.MathUtils.lerp(0, knollTargetZ, floorPhaseT);
  _act1CamTargetVec.set(0, targetY, targetZ);

  const horiz = Math.cos(elevRad) * dist;
  _camPosScratch.set(
    _act1CamTargetVec.x + Math.sin(azimRad) * horiz,
    _act1CamTargetVec.y + Math.sin(elevRad) * dist,
    _act1CamTargetVec.z + Math.cos(azimRad) * horiz
  );

  camera.fov = THREE.MathUtils.lerp(DEFAULT_CAM_FOV, targetFov, camBlend);
  camera.position.lerpVectors(DEFAULT_CAM_POS, _camPosScratch, camBlend);
  _camLookScratch.lerpVectors(DEFAULT_CAM_TARGET, _act1CamTargetVec, camBlend);
  camera.lookAt(_camLookScratch);

  // Shift rendered 3D stage cleanly down into the exact middle of [topPx, bottomPx] (zero 3D content in top reserved band!)
  const shiftDownPx = Math.max(0, (safeCenterY - h * 0.5) * camBlend);
  if (shiftDownPx > 0.5) {
    camera.setViewOffset(w, h, 0, -shiftDownPx, w, h);
  } else {
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  return camBlend;
}

function setPieceMaterials(obj, dimmed) {
  if (!obj) return;
  obj.traverse((child) => {
    if (!child.isMesh || !child.userData.matNames) return;
    const map = dimmed ? dimmedCubeMaterials : cubeMaterials;
    const names = child.userData.matNames;
    if (Array.isArray(names)) {
      child.material = names.map((n) => map[n] || map.Cube_Body);
    } else {
      child.material = map[names] || map.Cube_Body;
    }
  });
}

function applyStep3Dimming(slotIdx, isCoreAttach) {
  const key = `${slotIdx}_${isCoreAttach ? 1 : 0}`;
  if (lastDimKey === key) return;
  lastDimKey = key;

  if (slotIdx < 0) {
    if (isDimStateApplied) {
      setPieceMaterials(coreMesh, false);
      for (const c of cubies) setPieceMaterials(c, false);
      isDimStateApplied = false;
    }
    return;
  }

  isDimStateApplied = true;
  const spec = INSPECT_SPECS[slotIdx];
  setPieceMaterials(coreMesh, spec.key !== 'core');
  for (const c of cubies) {
    const isHero =
      (spec.key === 'core' && isCoreAttach && c.userData.pieceType === 'centre') ||
      (spec.heroCubieName && c.name === spec.heroCubieName);
    setPieceMaterials(c, !isHero);
  }
}

function cleanupAct1Visuals() {
  detachCentresFromCore();
  if (camera.view) {
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  currentAnatomyStep = 'none';
  currentInspectSlot = -1;
  currentAct1SpotlightAlpha = 0;
  activeStep3Blur = 0;
  activeStep3HeroObjs = [];
  anatomyFloorGroup.visible = false;
  applyStep3Dimming(-1, false);

  // Strictly restore Act 1 lights & Core rim highlight to 0 outside Act 1!
  act1KeyLight.intensity = 0;
  act1CoreRimLight.intensity = 0;
  if (coreRimOverlayMesh && coreRimMat) {
    coreRimMat.uniforms.uStrength.value = 0;
    coreRimOverlayMesh.visible = false;
  }
  if (cubeMaterials.Cube_Core) {
    cubeMaterials.Cube_Core.emissive.setHex(0x000000);
    cubeMaterials.Cube_Core.emissiveIntensity = 0;
  }
  if (act1SpotlightBg) {
    act1SpotlightBg.style.opacity = '0';
  }

  if (coreMesh) {
    coreMesh.position.set(0, 0, 0);
    coreMesh.quaternion.identity();
    coreMesh.scale.set(1, 1, 1);
  }
  for (const c of cubies) {
    c.scale.set(1, 1, 1);
  }
  for (const el of Object.values(floorLabelEls)) {
    if (el) {
      el.style.opacity = '0';
      el.classList.remove('is-focused');
    }
  }
  if (inspectDragZone) {
    inspectDragZone.classList.remove('is-active', 'is-dragging');
    inspectDragZone.style.opacity = '0';
  }
  if (inspectInfoCard) {
    inspectInfoCard.classList.remove('is-visible');
    inspectInfoCard.style.opacity = '0';
  }
}

function updateInspectInfoCard(slotIdx, alpha) {
  if (!inspectInfoCard) return;
  if (slotIdx < 0 || alpha <= 0.02) {
    inspectInfoCard.classList.remove('is-visible');
    inspectInfoCard.style.opacity = '0';
    return;
  }
  const spec = INSPECT_SPECS[slotIdx];
  if (currentInspectSlot !== slotIdx) {
    currentInspectSlot = slotIdx;
    if (inspectCountEl) inspectCountEl.textContent = spec.count;
    if (inspectKickerEl) inspectKickerEl.textContent = spec.kicker;
    if (inspectStickersEl) inspectStickersEl.textContent = spec.stickers;
    if (inspectTitleEl) inspectTitleEl.textContent = spec.title;
    if (inspectFactEl) inspectFactEl.textContent = spec.fact;
    inspectStepDots.forEach((dot) => {
      const idx = Number(dot.dataset.inspectDot);
      dot.classList.toggle('is-active', idx === slotIdx);
      dot.classList.toggle('is-done', idx < slotIdx);
    });
  }
  const isMobile = window.innerWidth <= 900 && !(window.innerWidth >= 760 && window.innerHeight <= 660);
  inspectInfoCard.classList.add('is-visible');
  inspectInfoCard.style.opacity = alpha.toFixed(3);
  if (isMobile) {
    inspectInfoCard.style.transform = `translateY(${((1 - alpha) * 14).toFixed(1)}px)`;
  } else {
    inspectInfoCard.style.transform = `translateY(-50%) translateX(${((1 - alpha) * 18).toFixed(1)}px)`;
  }
}

function projectCubeLocalToScreen(localPt, out) {
  _vC.copy(localPt).applyMatrix4(cubeGroup.matrixWorld).project(camera);
  out.x = ((_vC.x + 1) * 0.5) * window.innerWidth;
  out.y = ((-_vC.y + 1) * 0.5) * window.innerHeight;
  return out;
}

function screenRayToCubeLocal(clientX, clientY, distFromCam, out) {
  const nx = (clientX / window.innerWidth) * 2 - 1;
  const ny = -(clientY / window.innerHeight) * 2 + 1;
  _heroRayPt.set(nx, ny, 0.5).unproject(camera);
  _heroRayDir.copy(_heroRayPt).sub(camera.position).normalize();
  out.copy(camera.position).addScaledVector(_heroRayDir, distFromCam);
  cubeGroup.worldToLocal(out);
  return out;
}

function updateAct1TeardownFrame(p, dt = 0, elapsed = 0) {
  if (!isModelReady || !anatomyDataReady || !coreMesh) return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  const isMobile = w <= 900;
  const coreZ = getCorePedestalZ(isMobile);

  // Keep stageRig & camera world matrices fresh for ray-unprojecting hero focus position
  camera.updateMatrixWorld(true);
  stageRig.updateMatrixWorld(true);

  // Sync pedestal position for desktop vs mobile Knolling layout
  if (pedestalMesh) pedestalMesh.position.set(0, FLOOR_Y + 0.11, coreZ);
  if (pedestalRimMesh) pedestalRimMesh.position.set(0, FLOOR_Y + 0.224, coreZ);

  // Ease inspect 360° drag back to slow spin once released
  if (!isInspectDragging) {
    inspectDragTarget.x = THREE.MathUtils.lerp(inspectDragTarget.x, 0, Math.min(1, dt * 6 + 0.08));
    inspectDragTarget.y = THREE.MathUtils.lerp(inspectDragTarget.y, 0, Math.min(1, dt * 6 + 0.08));
  }
  inspectDragCur.x = THREE.MathUtils.lerp(inspectDragCur.x, inspectDragTarget.x, 0.16);
  inspectDragCur.y = THREE.MathUtils.lerp(inspectDragCur.y, inspectDragTarget.y, 0.16);
  if (!prefersReducedMotion) {
    inspectSpinAngle += dt * 0.55;
  }

  // Monochrome studio spotlight backdrop & glossy floor fade
  const spotlightAlpha = smoothstep(0.02, 0.085, p) * (1 - smoothstep(0.398, 0.445, p));
  const floorFadeIn = smoothstep(0.072, 0.112, p);
  const floorFadeOut = 1 - smoothstep(0.398, 0.438, p);
  const floorAlpha = floorFadeIn * floorFadeOut;
  currentAct1SpotlightAlpha = spotlightAlpha;

  anatomyFloorGroup.visible = floorAlpha > 0.004;
  if (floorDiscMat) floorDiscMat.opacity = floorAlpha * 0.96;
  if (pedestalMat) pedestalMat.opacity = floorAlpha * 0.98;
  if (pedestalRimMat) pedestalRimMat.opacity = floorAlpha * 0.46;

  // Act 1 soft studio key light so piece edges & glossy floor catch clean highlights
  act1KeyLight.intensity = spotlightAlpha * 0.52;

  // Determine Step 3 inspection sub-slot (0=Core, 1=Centre, 2=Edge, 3=Corner)
  let inspectSlot = -1;
  let inspectLift = 0;
  let coreAttachT = 0;
  if (p >= 0.165 && p < 0.395) {
    const s = (p - 0.165) / (0.395 - 0.165); // 0..1 across 4 pieces
    inspectSlot = Math.min(3, Math.floor(s * 4));
    const slotLocal = s * 4 - inspectSlot; // 0..1 within this piece
    inspectLift = smoothstep(0.0, 0.17, slotLocal) * (1 - smoothstep(0.83, 1.0, slotLocal));
    if (inspectSlot === 0) {
      // Special Core demo: 6 centres rise from their row & snap onto the Core's axles, then return!
      coreAttachT = smoothstep(0.22, 0.38, slotLocal) * (1 - smoothstep(0.64, 0.80, slotLocal));
    }
  }

  // Keep Cube_Core pure BLACK (#08101a) — thin Fresnel cyan silhouette edge highlight ONLY (no teal wash!)
  const coreRimAlpha =
    (smoothstep(0.025, 0.065, p) * (1 - smoothstep(0.398, 0.44, p))) *
    (inspectSlot === 0 && inspectLift > 0.1 ? 1.0 : 0.72);
  act1CoreRimLight.distance = 3.2;
  act1CoreRimLight.intensity = coreRimAlpha * 0.18;
  if (cubeMaterials.Cube_Core) {
    cubeMaterials.Cube_Core.emissive.setHex(0x000000);
    cubeMaterials.Cube_Core.emissiveIntensity = 0;
  }
  if (coreRimOverlayMesh && coreRimMat) {
    const rimStrength = coreRimAlpha * 0.58;
    coreRimMat.uniforms.uStrength.value = rimStrength;
    coreRimOverlayMesh.visible = rimStrength > 0.01;
  }

  // Ensure centres are un-parented BEFORE dimming whenever outside Core attach phase
  const shouldParentCentres = p >= 0.165 && p < 0.395 && inspectSlot === 0 && coreAttachT > 0.001;
  if (!shouldParentCentres) {
    detachCentresFromCore();
  }

  // Dim non-inspected ground pieces & drive Depth-of-Field blur during Step 3
  applyStep3Dimming(inspectLift > 0.12 ? inspectSlot : -1, coreAttachT > 0.04);
  activeStep3Blur = inspectLift;

  // Target Step 3 Hero position strictly inside the safe band below heading+subtitle!
  const { topPx: safeTopPx, bottomPx: safeBotPx, safeH: act1SafeH } = getAct1SafeBand(w, h);
  const camToTargetDist = camera.position.distanceTo(_camLookScratch);
  const heroDist = camToTargetDist * (isMobile ? 0.64 : 0.60);
  const heroScreenX = isMobile ? w * 0.5 : w * 0.34;
  const mobileCardTop = isMobile
    ? Math.min(safeBotPx - 14, (inspectInfoCard?.getBoundingClientRect().top || h - 220) - 16)
    : safeBotPx;
  const heroSafeBandH = isMobile ? Math.max(180, mobileCardTop - safeTopPx) : act1SafeH;
  const heroScreenY = safeTopPx + heroSafeBandH * (isMobile ? 0.48 : 0.50);
  const inspectFocusPos = screenRayToCubeLocal(heroScreenX, heroScreenY, heroDist, _vB);

  // Size lifted hero piece cleanly inside safe band (~40% stage height on desktop, never touching heading or bottom!)
  const visHAtHero = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * heroDist;
  const visWAtHero = visHAtHero * camera.aspect;
  const safeVisH = visHAtHero * (heroSafeBandH / Math.max(1, h));
  const desiredHeroWorldSpan = isMobile
    ? Math.min(safeVisH * 0.62, visWAtHero * 0.48)
    : Math.min(safeVisH * 0.58, visHAtHero * 0.40, visWAtHero * 0.34);
  const heroCubieScale = Math.max(1.15, Math.min(2.6, desiredHeroWorldSpan / 0.43));
  const heroCoreScale = Math.max(0.68, Math.min(1.38, desiredHeroWorldSpan / 1.04));

  // Inspect showcase rotation: gently tilt each hero piece so ALL its stickers face camera cleanly!
  // Core (slot 0): crisp 3/4 elevation so the plus-shaped 3D cross, core ball, axles & gaps are unmistakable!
  const heroBasePitch = inspectSlot === 1 ? -0.18 : inspectSlot === 2 ? 0.28 : inspectSlot === 3 ? 0.34 : 0.38;
  const heroBaseYaw = inspectSlot === 1 ? 0.24 : inspectSlot === 2 ? -0.32 : inspectSlot === 3 ? -0.58 : 0.42;
  const slowSpin = prefersReducedMotion ? 0 : Math.sin(inspectSpinAngle * 0.72) * 0.48;
  _qA.setFromAxisAngle(new THREE.Vector3(1, 0, 0), heroBasePitch + inspectDragCur.x);
  _qB.setFromAxisAngle(WORLD_UP, heroBaseYaw + (inspectSlot === 0 ? inspectSpinAngle : slowSpin) + inspectDragCur.y);
  const inspectQuat = _qC.copy(_qA).multiply(_qB);

  // Evaluate shared collision-free Act 1 motion choreography (identical to tests/anatomy-motion.test.js!)
  evaluateAnatomyMotion(anatomyDescriptors, p, isMobile, prefersReducedMotion, anatomyOutCore, anatomyOutCubies);

  // -------------------------------------------------------------------------
  // 1. Update Cube_Core pose across Steps 1 -> 2 -> 3 -> 4
  // -------------------------------------------------------------------------
  const coreRestY = CORE_REST_Y;
  if (p >= SETTLE_END && p < INSPECT_END) {
    // Step 3: Core lifts during slot 0, else rests on its pedestal
    if (inspectSlot === 0 && inspectLift > 0.001) {
      _vA.set(0, coreRestY, coreZ).lerp(inspectFocusPos, inspectLift);
      coreMesh.position.copy(_vA);
      coreMesh.quaternion.copy(_qId).slerp(inspectQuat, inspectLift);
      coreMesh.scale.setScalar(THREE.MathUtils.lerp(1, heroCoreScale, inspectLift));
    } else {
      coreMesh.position.set(0, coreRestY, coreZ);
      coreMesh.quaternion.identity();
      coreMesh.scale.set(1, 1, 1);
    }
  } else {
    // Steps 1, 2 & 4: driven directly by verified collision-free choreography!
    coreMesh.position.set(anatomyOutCore.x, anatomyOutCore.y, anatomyOutCore.z);
    coreMesh.quaternion.identity();
    coreMesh.scale.set(1, 1, 1);
  }

  // Keep subtle cyan rim light tucked just behind/above the Core in world space
  _coreWorldPos.copy(coreMesh.position).applyMatrix4(cubeGroup.matrixWorld);
  act1CoreRimLight.position.set(_coreWorldPos.x - 0.35, _coreWorldPos.y + 0.45, _coreWorldPos.z - 0.55);

  // Update Core contact shadow
  if (coreShadowMesh) {
    coreShadowMesh.position.x = coreMesh.position.x;
    coreShadowMesh.position.z = coreMesh.position.z;
    const ch = Math.max(0, coreMesh.position.y - coreRestY);
    coreShadowMesh.material.opacity = floorAlpha * Math.max(0.08, 0.86 - ch * 0.16);
    coreShadowMesh.scale.setScalar(1 + ch * 0.12);
  }

  // -------------------------------------------------------------------------
  // 2. Update All 26 Cubies across Steps 1 -> 2 -> 3 -> 4 (Collision-Free Choreography)
  // -------------------------------------------------------------------------
  const floorRestY = FLOOR_Y + 0.5;
  const activeHeroName = inspectSlot >= 1 ? INSPECT_SPECS[inspectSlot].heroCubieName : '';

  // Parent the 6 centres to coreMesh during Core attach so they inherit its EXACT scale, position & rotation!
  if (shouldParentCentres) {
    coreMesh.updateMatrix();
    _invCoreMat.copy(coreMesh.matrix).invert();
    attachCentresToCore();
  }

  // Track sharp foreground objects for Step 3 DoF pass
  activeStep3HeroObjs = [];
  if (inspectSlot === 0 && inspectLift > 0.02) {
    activeStep3HeroObjs.push(coreMesh);
  }

  const floorLocalScale = 1 / Math.max(0.01, coreMesh.scale.x);

  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    const hp = c.userData.homePos;
    const floorPt = getKnollingFloorPos(c, isMobile, _vA);
    let attachedToCoreNow = false;

    if (p >= SETTLE_END && p < INSPECT_END) {
      // STEP 3: Inspect one piece at a time (Core + 6-Centre attach -> Centre -> Edge -> Corner)
      if (shouldParentCentres && c.userData.pieceType === 'centre') {
        attachedToCoreNow = true;
        _vFloorLocal.copy(floorPt).applyMatrix4(_invCoreMat);
        _qFloorLocal.copy(coreMesh.quaternion).invert().multiply(c.userData.floorQuat);
        _vStageLocal.copy(hp).multiplyScalar(CORE_AXLE_OFFSET + 0.65);
        _vSeatLocal.copy(hp).multiplyScalar(CORE_AXLE_OFFSET);

        if (coreAttachT < 0.7) {
          const u = smoothstep(0, 0.7, coreAttachT);
          c.position.lerpVectors(_vFloorLocal, _vStageLocal, u);
          c.position.addScaledVector(hp, Math.sin(u * Math.PI) * 0.65);
          c.quaternion.copy(_qFloorLocal).slerp(_qId, u);
          c.scale.setScalar(THREE.MathUtils.lerp(floorLocalScale, 1, u));
        } else {
          const u = smoothstep(0.7, 1.0, coreAttachT);
          c.position.lerpVectors(_vStageLocal, _vSeatLocal, u);
          c.quaternion.identity();
          c.scale.set(1, 1, 1);
        }
        if (coreAttachT > 0.02) activeStep3HeroObjs.push(c);
      } else if (activeHeroName && c.name === activeHeroName && inspectLift > 0.001) {
        c.position.copy(floorPt).lerp(inspectFocusPos, inspectLift);
        c.quaternion.copy(c.userData.floorQuat).slerp(inspectQuat, inspectLift);
        c.scale.setScalar(THREE.MathUtils.lerp(1, heroCubieScale, inspectLift));
        if (inspectLift > 0.02) activeStep3HeroObjs.push(c);
      } else {
        c.position.copy(floorPt);
        c.quaternion.copy(c.userData.floorQuat);
        c.scale.set(1, 1, 1);
      }
    } else {
      // STEPS 1 (Explode), 2 (Arc-Drop -> Bounce -> Row-by-Row Knolling Slide), and 4 (Reassemble):
      // Driven directly by collision-free anatomy-motion.js!
      const pose = anatomyOutCubies[i];
      c.position.set(pose.x, pose.y, pose.z);
      c.quaternion.set(pose.qx, pose.qy, pose.qz, pose.qw);
      c.scale.set(1, 1, 1);
    }

    // Update each cubie's soft black contact shadow & subtle glossy floor colour reflection
    const hAbove = attachedToCoreNow ? 10 : Math.max(0, c.position.y - floorRestY);
    const isInspected = attachedToCoreNow || (activeHeroName === c.name && inspectLift > 0.1);
    const grounded = Math.max(0, 1 - hAbove * 0.45);

    const sh = floorShadowMeshes[i];
    if (sh) {
      if (!attachedToCoreNow) {
        sh.position.x = c.position.x;
        sh.position.z = c.position.z;
      }
      sh.material.opacity = floorAlpha * (attachedToCoreNow ? 0 : isInspected ? 0.1 : Math.max(0.06, 0.9 - hAbove * 0.22));
      sh.scale.setScalar(1 + Math.min(3, hAbove) * 0.16);
    }
    const rf = floorReflMeshes[i];
    if (rf) {
      if (!attachedToCoreNow) {
        rf.position.x = c.position.x;
        rf.position.z = c.position.z;
      }
      rf.material.opacity = floorAlpha * (isInspected ? 0.0 : grounded * 0.22);
    }
  }

  // -------------------------------------------------------------------------
  // 3. Project Engraved Floor Labels & Step 3 Interactive Drag Hotspot
  // -------------------------------------------------------------------------
  stageRig.updateMatrixWorld(true);

  // Show engraved floor labels crisply once row-by-row slide finishes (p >= 0.146), and hide during Step 3 DoF Inspect
  const labelFade =
    smoothstep(0.142, 0.152, p) *
    (1 - smoothstep(0.05, 0.22, inspectLift)) *
    (1 - smoothstep(0.390, 0.415, p));
  if (isMobile) {
    _lblAnchors.corners.set(0, FLOOR_Y + 0.04, -10.35);
    _lblAnchors.edges.set(0, FLOOR_Y + 0.04, -4.35);
    _lblAnchors.centres.set(0, FLOOR_Y + 0.04, 1.0);
    _lblAnchors.core.set(0, FLOOR_Y + 0.04, 7.9);
  } else {
    _lblAnchors.corners.set(-7.65, FLOOR_Y + 0.04, -4.25);
    _lblAnchors.edges.set(-6.35, FLOOR_Y + 0.04, -0.78);
    _lblAnchors.centres.set(-6.35, FLOOR_Y + 0.04, 2.55);
    _lblAnchors.core.set(2.45, FLOOR_Y + 0.04, coreZ);
  }

  const focusedFloorKey = inspectLift > 0.15 && inspectSlot >= 0 ? INSPECT_SPECS[inspectSlot].floorKey : '';
  const scrPt = { x: 0, y: 0 };

  for (const [k, el] of Object.entries(floorLabelEls)) {
    if (!el) continue;
    if (labelFade <= 0.01) {
      el.style.opacity = '0';
      el.classList.remove('is-focused');
      continue;
    }
    projectCubeLocalToScreen(_lblAnchors[k], scrPt);
    const clampedX = Math.max(54, Math.min(w - 54, scrPt.x));
    const clampedY = Math.max(122, Math.min(h - 62, scrPt.y));
    const focusMult = !focusedFloorKey ? 1 : k === focusedFloorKey ? 0.65 : 0.16;
    el.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, -50%)`;
    el.style.opacity = (labelFade * focusMult).toFixed(3);
    el.classList.toggle('is-focused', k === focusedFloorKey);
  }

  // Position localised 360° Drag Hotspot strictly over the lifted hero piece
  if (inspectDragZone) {
    if (inspectSlot >= 0 && inspectLift > 0.25) {
      const heroObj = inspectSlot === 0 ? coreMesh : cubieMap.get(INSPECT_SPECS[inspectSlot].heroCubieName);
      if (heroObj) {
        projectCubeLocalToScreen(heroObj.position, scrPt);
        const zoneSize = isMobile ? 210 : 300;
        inspectDragZone.style.width = `${zoneSize}px`;
        inspectDragZone.style.height = `${zoneSize}px`;
        inspectDragZone.style.transform = `translate3d(${(scrPt.x - zoneSize * 0.5).toFixed(1)}px, ${(scrPt.y - zoneSize * 0.5).toFixed(1)}px, 0)`;
        inspectDragZone.style.opacity = inspectLift.toFixed(3);
        inspectDragZone.classList.add('is-active');
        if (inspectDragHint) {
          inspectDragHint.classList.toggle('is-hidden', userHasInspectedDragged);
        }
      }
    } else {
      inspectDragZone.classList.remove('is-active', 'is-dragging');
      inspectDragZone.style.opacity = '0';
    }
  }

  updateInspectInfoCard(inspectSlot, inspectLift);

  // Update Act 1 step tag & dynamic header copy
  const stepName =
    p < EXPLODE_END
      ? 'explode'
      : p < DROP_END
        ? 'fall'
        : p < SETTLE_END
          ? 'settle'
          : inspectSlot >= 0
            ? `inspect-${INSPECT_SPECS[inspectSlot].key}`
            : 'reassemble';
  currentAnatomyStep = stepName;
}

function renderSceneWithAct1DoF() {
  const useDoF =
    activeSection === 'story' &&
    storyProgress < ACT1_END &&
    activeStep3Blur > 0.02 &&
    activeStep3HeroObjs.length > 0;

  if (!useDoF) {
    renderer.render(scene, camera);
    return;
  }

  ensureDofPass();

  // Pass 1: Render background floor & grounded pieces into half-res DoF buffer (hide hero piece(s))
  const heroPrevVis = activeStep3HeroObjs.map((o) => o.visible);
  for (const o of activeStep3HeroObjs) o.visible = false;

  renderer.setRenderTarget(dofRT);
  renderer.setClearColor(0x000000, 0);
  renderer.clear(true, true, true);
  renderer.render(scene, camera);

  // Pass 2: Draw softly bokeh-blurred & dimmed background onto main canvas
  renderer.setRenderTarget(null);
  renderer.setClearColor(0x000000, 0);
  renderer.clear(true, true, true);

  dofMat.uniforms.uBlur.value = activeStep3Blur * (prefersReducedMotion ? 1.1 : 2.35);
  dofMat.uniforms.uDim.value = THREE.MathUtils.lerp(1.0, 0.54, activeStep3Blur);

  const prevAutoClear = renderer.autoClear;
  renderer.autoClear = false;
  renderer.render(dofScene, dofCamera);

  // Pass 3: Clear depth buffer and render lifted hero piece(s) razor-sharp on top!
  renderer.clearDepth();

  const prevFloorVis = anatomyFloorGroup.visible;
  const prevCoreVis = coreMesh ? coreMesh.visible : false;
  const prevCubieVis = cubies.map((c) => c.visible);

  anatomyFloorGroup.visible = false;
  if (coreMesh) coreMesh.visible = false;
  for (const c of cubies) c.visible = false;
  for (let i = 0; i < activeStep3HeroObjs.length; i++) {
    activeStep3HeroObjs[i].visible = heroPrevVis[i];
  }

  renderer.render(scene, camera);

  // Restore exact scene visibility & autoClear state
  anatomyFloorGroup.visible = prevFloorVis;
  if (coreMesh) coreMesh.visible = prevCoreVis;
  for (let i = 0; i < cubies.length; i++) cubies[i].visible = prevCubieVis[i];
  for (let i = 0; i < activeStep3HeroObjs.length; i++) {
    activeStep3HeroObjs[i].visible = heroPrevVis[i];
  }
  renderer.autoClear = prevAutoClear;
}

function initInspectPieceDrag() {
  if (!inspectDragZone) return;

  inspectDragZone.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    isInspectDragging = true;
    inspectPointerId = e.pointerId;
    lastInspectPointer.x = e.clientX;
    lastInspectPointer.y = e.clientY;
    userHasInspectedDragged = true;
    inspectDragZone.classList.add('is-dragging');
    if (inspectDragHint) inspectDragHint.classList.add('is-hidden');
    try {
      inspectDragZone.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });

  inspectDragZone.addEventListener('pointermove', (e) => {
    if (!isInspectDragging || e.pointerId !== inspectPointerId) return;
    const dx = e.clientX - lastInspectPointer.x;
    const dy = e.clientY - lastInspectPointer.y;
    lastInspectPointer.x = e.clientX;
    lastInspectPointer.y = e.clientY;
    const sens = e.pointerType === 'touch' ? 0.014 : 0.011;
    inspectDragTarget.y += dx * sens;
    inspectDragTarget.x = Math.max(-2.6, Math.min(2.6, inspectDragTarget.x + dy * sens));
  });

  const endInspectDrag = (e) => {
    if (e.pointerId !== inspectPointerId) return;
    isInspectDragging = false;
    inspectPointerId = null;
    inspectDragZone.classList.remove('is-dragging');
    try {
      inspectDragZone.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };
  inspectDragZone.addEventListener('pointerup', endInspectDrag);
  inspectDragZone.addEventListener('pointercancel', endInspectDrag);
}

function getAnatomyOverlaps() {
  if (!isModelReady || !anatomyDataReady) return { overlaps: -1, floorViolations: -1 };
  let overlaps = 0;
  let floorViolations = 0;
  for (let i = 0; i < cubies.length; i++) {
    const a = cubies[i];
    if (a.position.y < FLOOR_Y + 0.49) floorViolations++;
    for (let j = i + 1; j < cubies.length; j++) {
      const b = cubies[j];
      const dist = a.position.distanceTo(b.position);
      if (dist < 1.02) overlaps++;
    }
    if (coreMesh) {
      const dCore = Math.hypot(a.position.x - coreMesh.position.x, a.position.z - coreMesh.position.z);
      if (Math.abs(a.position.y - coreMesh.position.y) < 1.2 && dCore < 1.45) overlaps++;
    }
  }
  return { overlaps, floorViolations };
}

function applyStoryProgress(progress) {
  if (!isModelReady || scrambleSnapshots.length === 0) return;

  const p = Math.max(0, Math.min(1, progress));
  scrambleProgressFill.style.width = `${(p * 100).toFixed(2)}%`;

  // Act tab highlights
  const currentAct = p < ACT1_END ? 1 : p < ACT2_END ? 2 : 3;
  storyActTabs.forEach((tab) => {
    const num = Number(tab.dataset.act);
    tab.classList.toggle('is-active', num === currentAct);
    tab.classList.toggle('is-done', num < currentAct);
  });

  // Layer crossfades (100% scrub-locked, Act 1 header fully cleared before move 1 of Act 2 Chaos!)
  const act1Vis = 1 - smoothstep(ACT1_END - 0.032, ACT1_END - 0.005, p);
  const act23Vis = smoothstep(ACT1_END - 0.004, ACT1_END + 0.012, p);
  if (storyAct1Layer) storyAct1Layer.style.opacity = act1Vis.toFixed(3);
  if (storyAct23Layer) storyAct23Layer.style.opacity = act23Vis.toFixed(3);
  if (scrambleStrip) scrambleStrip.style.opacity = act23Vis.toFixed(3);

  // Giant background notation watermark ONLY in Act 2 & Act 3 (strictly behind canvas at z-index 2)
  if (scrambleNotationBg) {
    scrambleNotationBg.classList.toggle('is-visible', activeSection === 'story' && p >= ACT1_END);
  }

  // Toggle right side panel between Chaos card (Act 2) and Method Stages (Act 3)
  if (storySideRight) {
    storySideRight.classList.toggle('is-order', p >= ACT2_END);
  }

  // -------------------------------------------------------------------------
  // ACT 1 (0.00 – 0.45): ANATOMY — Teardown on the Ground
  // -------------------------------------------------------------------------
  if (p < ACT1_END) {
    explodeFactor = p < 0.08 ? smoothstep(0.015, 0.075, p) : 1 - smoothstep(0.395, ACT1_END, p);
    updateAct1TeardownFrame(p, 0, clock.elapsedTime);

    const hudKey = `act1-${currentAnatomyStep}`;
    if (lastRenderedStoryKey !== hudKey) {
      lastRenderedStoryKey = hudKey;
      renderScrambleStripForAct2();
      storyPhasePill.classList.remove('is-scrambling', 'is-solving', 'is-solved');

      const copyMap = {
        explode: {
          pill: 'ACT 1 · EXPLODED CORE',
          title: 'Anatomy of Precision',
          sub: 'All 26 cubies separate outward along their axes to expose the hidden three-axis core.',
        },
        fall: {
          pill: 'ACT 1 · TEARDOWN DROP',
          title: 'Teardown on the Ground',
          sub: 'Every cubie drops onto the stage floor before sorting by mechanical role.',
        },
        settle: {
          pill: 'ACT 1 · KNOLLING LAYOUT',
          title: 'Four Precision Groups',
          sub: '8 corners in back, 12 edges in the middle, 6 centres in front, and the core on its pedestal.',
        },
        'inspect-core': {
          pill: 'ACT 1 · INSPECT CORE',
          title: 'Inside the Mechanism',
          sub: 'Watch all 6 centre caps snap onto the three-axis core — they spin in place and never swap.',
        },
        'inspect-centre': {
          pill: 'ACT 1 · INSPECT CENTRE',
          title: 'Piece by Piece',
          sub: 'Drag the lifted piece to inspect it 360° from any angle.',
        },
        'inspect-edge': {
          pill: 'ACT 1 · INSPECT EDGE',
          title: 'Piece by Piece',
          sub: 'Drag the lifted piece to inspect it 360° from any angle.',
        },
        'inspect-corner': {
          pill: 'ACT 1 · INSPECT CORNER',
          title: 'Piece by Piece',
          sub: 'Drag the lifted piece to inspect it 360° from any angle.',
        },
        reassemble: {
          pill: 'ACT 1 · REASSEMBLING',
          title: 'Back to Order',
          sub: 'All 26 cubies lift off the floor and lock back into the solved cube.',
        },
      };
      const meta = copyMap[currentAnatomyStep] || copyMap.explode;
      storyPhaseLabel.textContent = meta.pill;
      if (act1TitleEl) act1TitleEl.textContent = meta.title;
      if (act1SubEl) act1SubEl.textContent = meta.sub;
      if (storyEndLabel) storyEndLabel.textContent = '100% · SOLVED';
      updateOrderStepsUI(-1, [], false);
    }
    return;
  }

  // Ensure ALL Act 1 visuals, floor, dimmed materials & inspect state are 100% cleared in Act 2/3!
  explodeFactor = 0;
  cleanupAct1Visuals();

  // -------------------------------------------------------------------------
  // ACT 2 (0.45 – 0.62): CHAOS — Random 20-Move Scramble
  // -------------------------------------------------------------------------
  if (p < ACT2_END) {
    const t = Math.max(0, Math.min(1, (p - ACT1_END) / (ACT2_END - ACT1_END)));
    const scaled = t * 20;
    const stepIdx = Math.min(19, Math.floor(scaled));
    const localT = scaled - stepIdx;

    applyTimelineStep(stepIdx, localT);

    const hudKey = `chaos-${stepIdx}`;
    if (lastRenderedStoryKey !== hudKey) {
      lastRenderedStoryKey = hudKey;
      renderScrambleStripForAct2();
      const move = timelineMoves[stepIdx];
      const num = stepIdx + 1;

      storyPhasePill.classList.remove('is-scrambling', 'is-solving', 'is-solved');
      storyPhasePill.classList.add('is-scrambling');
      storyPhaseLabel.textContent = `ACT 2 · CHAOS (${num}/20)`;

      setBigWatermarkText(move.notation);
      scrambleActiveMove.textContent = move.notation;
      scrambleActiveDesc.textContent = move.desc;
      scrambleCounter.textContent = String(num).padStart(2, '0');
      if (scrambleCounterTotal) scrambleCounterTotal.textContent = '/ 20';
      scrambleStepSub.textContent = `ACT 2 · RANDOM SCRAMBLE`;
      if (storyEndLabel) storyEndLabel.textContent = '100% · SOLVED';

      const pills = scrambleStrip.children;
      for (let i = 0; i < pills.length; i++) {
        pills[i].classList.toggle('is-done', i < stepIdx);
        pills[i].classList.toggle('is-active', i === stepIdx);
      }
      updateOrderStepsUI(-1, [], false);
    }
    return;
  }

  // -------------------------------------------------------------------------
  // ACT 3 (0.62 – 1.00): ORDER — Selected Real Solver Solution + SOLVED ✓ Dwell
  // -------------------------------------------------------------------------
  if (!activeSolution || scrambleSnapshots.length < 21 + activeSolution.totalMoves) {
    // Worker still computing: hold cleanly at scrambled snapshot 20
    if (scrambleSnapshots[20]) restoreCubieStates(scrambleSnapshots[20]);
    return;
  }

  const solTotal = activeSolution.totalMoves;
  const finalSnapIdx = 20 + solTotal;

  if (p >= SOLVED_DWELL_START || solTotal === 0) {
    restoreCubieStates(scrambleSnapshots[finalSnapIdx]);
    const verified = isSolved();
    const hudKey = `${activeSolution.methodId}-solved-${verified}`;

    if (lastRenderedStoryKey !== hudKey) {
      lastRenderedStoryKey = hudKey;
      renderSolutionStripForAct3();
      storyPhasePill.classList.remove('is-scrambling', 'is-solving', 'is-solved');

      if (verified) {
        const solvedSummary = `SOLVED ✓ · ${activeSolution.methodName} · ${solTotal} moves`;
        storyPhasePill.classList.add('is-solved');
        storyPhaseLabel.textContent = solvedSummary;
        setBigWatermarkText('SOLVED ✓');
        scrambleActiveMove.textContent = '✓';
        scrambleActiveDesc.textContent = solvedSummary;
        scrambleCounter.textContent = String(solTotal);
        if (scrambleCounterTotal) scrambleCounterTotal.textContent = `/ ${solTotal}`;
        scrambleStepSub.textContent = `SOLVED ✓ · ${activeSolution.methodName.toUpperCase()}`;
        if (storyEndLabel) storyEndLabel.textContent = '100% · SOLVED ✓';
        if (mobileStagePill && mobileStageText) {
          mobileStagePill.classList.add('is-solved');
          mobileStageText.textContent = solvedSummary;
        }
        updateOrderStepsUI(activeSolution.stages.length, [], true);
      } else {
        storyPhaseLabel.textContent = 'VERIFYING…';
      }

      act3ChipEls.forEach((chip) => {
        if (!chip) return;
        chip.classList.add('is-done');
        chip.classList.remove('is-active');
      });
      if (scrambleStrip && scrambleStrip.scrollWidth > scrambleStrip.clientWidth) {
        scrambleStrip.scrollLeft = Math.max(0, scrambleStrip.scrollWidth - scrambleStrip.clientWidth);
      }
      updateSequenceStripScrollMasks();
    }
    return;
  }

  const orderT = Math.max(0, Math.min(1, (p - ACT2_END) / (SOLVED_DWELL_START - ACT2_END)));
  const scaled = orderT * solTotal;
  const solIdx = Math.min(solTotal - 1, Math.floor(scaled)); // 0 .. solTotal-1
  const stepIdx = 20 + solIdx;
  const localT = scaled - solIdx;

  applyTimelineStep(stepIdx, localT);

  // Determine active stage & which stages have completed their real goal predicate!
  let activeStageIdx = 0;
  const completedMask = activeSolution.stages.map((st, idx) => {
    if (st.moves.length === 0) {
      return solIdx >= st.endIdx;
    }
    if (solIdx >= st.startIdx && solIdx < st.endIdx) {
      activeStageIdx = idx;
      return false;
    }
    return solIdx >= st.endIdx && st.goalPassed;
  });

  const hudKey = `${activeSolution.methodId}-order-${solIdx}`;
  if (lastRenderedStoryKey !== hudKey) {
    lastRenderedStoryKey = hudKey;
    renderSolutionStripForAct3();

    const move = timelineMoves[stepIdx];
    const activeStage = activeSolution.stages[activeStageIdx];
    const moveNum = solIdx + 1;

    storyPhasePill.classList.remove('is-scrambling', 'is-solving', 'is-solved');
    storyPhasePill.classList.add('is-solving');
    storyPhaseLabel.textContent = `ACT 3 · ${activeSolution.shortName.toUpperCase()} (${moveNum}/${solTotal})`;

    setBigWatermarkText(move.notation);
    scrambleActiveMove.textContent = move.notation;
    scrambleActiveDesc.textContent = activeStage ? activeStage.desc : move.desc;
    scrambleCounter.textContent = String(moveNum);
    if (scrambleCounterTotal) scrambleCounterTotal.textContent = `/ ${solTotal}`;
    scrambleStepSub.textContent = activeStage ? activeStage.name.toUpperCase() : 'ACT 3 · ORDER';
    if (storyEndLabel) storyEndLabel.textContent = '100% · SOLVED';
    if (mobileStagePill && mobileStageText && activeSolution && Array.isArray(activeSolution.stages)) {
      mobileStagePill.classList.remove('is-solved');
      const totalStages = activeSolution.stages.length;
      const stageName = activeStage ? activeStage.name : 'Solving';
      mobileStageText.textContent = `Stage ${activeStageIdx + 1}/${totalStages} · ${stageName}`;
    }

    // Update grouped move chips & keep active chip centered inside horizontal chip strip
    for (let i = 0; i < act3ChipEls.length; i++) {
      const chip = act3ChipEls[i];
      if (!chip) continue;
      chip.classList.toggle('is-done', i < solIdx);
      chip.classList.toggle('is-active', i === solIdx);
    }
    const activeChip = act3ChipEls[solIdx];
    if (activeChip && scrambleStrip.scrollWidth > scrambleStrip.clientWidth) {
      const targetScroll = activeChip.offsetLeft - scrambleStrip.clientWidth * 0.5 + activeChip.offsetWidth * 0.5;
      scrambleStrip.scrollLeft = Math.max(0, targetScroll);
    }
    updateSequenceStripScrollMasks();

    updateOrderStepsUI(activeStageIdx, completedMask, false);
  }
}

// ---------------------------------------------------------------------------
// Hero Ambient Random Layer Turns (Bounded so transition to Scramble is seamless)
// ---------------------------------------------------------------------------
function startHeroAmbientTurns() {
  stopHeroAmbientTurns();
  if (prefersReducedMotion) return;

  heroIdleTimer = window.setInterval(() => {
    if (activeSection !== 'hero' || !isPreloaderDone || isTurning || isDragging) return;

    let chosen;
    // Keep within 3 moves of solved so the cube stays crisp and unwinds cleanly
    if (heroMoveHistory.length >= 3 || (heroMoveHistory.length > 0 && Math.random() < 0.35)) {
      const last = heroMoveHistory.pop();
      chosen = invertMove(last);
    } else {
      const lastFace = heroMoveHistory.length > 0 ? heroMoveHistory[heroMoveHistory.length - 1][0] : '';
      const candidates = ALL_BASIC_MOVES.filter((m) => m[0] !== lastFace);
      chosen = candidates[Math.floor(Math.random() * candidates.length)];
      heroMoveHistory.push(chosen);
    }

    enqueueMove(chosen, { duration: 0.72, ease: 'power2.inOut', tag: 'hero' });
  }, 2900);
}

function stopHeroAmbientTurns() {
  if (heroIdleTimer) {
    clearInterval(heroIdleTimer);
    heroIdleTimer = null;
  }
}

// ---------------------------------------------------------------------------
// Section Switching & Pixel-Accurate 3D Framing
// ---------------------------------------------------------------------------
function setActiveSection(next) {
  if (activeSection === next) return;
  const prev = activeSection;

  // Save Play sandbox state when leaving Play
  if (prev === 'play' && isModelReady) {
    if (isTurning) abortActiveTurn();
    playSavedState = captureCubieStates();
  }

  activeSection = next;

  // Update active nav link
  document.querySelectorAll('.site-nav a').forEach((a) => {
    const target = a.getAttribute('href')?.replace('#', '');
    a.classList.toggle('is-active', target === next);
  });

  // Canvas & watermark visibility managed continuously in animate() (zero ghost cube in Method/About!)
  if (next === 'knowledge' || next === 'about') {
    canvasWrap.style.opacity = '0';
    if (scrambleNotationBg) scrambleNotationBg.style.opacity = '0';
  }

  // Show giant scramble watermark ONLY during Act 2 & Act 3 of Story (truly behind 3D canvas)
  if (scrambleNotationBg) {
    scrambleNotationBg.classList.toggle('is-visible', next === 'story' && storyProgress >= ACT1_END);
  }

  // Manage hero ambient moves
  if (next === 'hero') {
    storyProgress = 0;
    explodeFactor = 0;
    cleanupAct1Visuals();
    if (prev !== 'preloader') {
      heroMoveHistory = [];
      resetCubeToSolved();
    }
    startHeroAmbientTurns();
  } else {
    stopHeroAmbientTurns();
  }

  if (next === 'story') {
    abortActiveTurn();
    heroMoveHistory = [];
    lastRenderedStoryKey = '';
    applyStoryProgress(storyProgress);
  } else {
    cleanupAct1Visuals();
    stopAutoPlay();
  }
  if (next === 'knowledge' || next === 'about' || next === 'themes' || next === 'cta') {
    abortActiveTurn();
    explodeFactor = 0;
    resetCubeToSolved();
  } else if (next === 'play') {
    abortActiveTurn();
    explodeFactor = 0;
    if (playSavedState) {
      restoreCubieStates(playSavedState);
    } else {
      resetCubeToSolved();
    }
    updatePlayUI();
  }

  // Smoothly damp drag offsets when entering pinned narrative sections
  if (next === 'story' || next === 'knowledge' || next === 'cta') {
    dragTarget.x = 0;
    dragTarget.y = 0;
  }
}

function unprojectToOriginPlane(clientX, clientY) {
  const nx = (clientX / window.innerWidth) * 2 - 1;
  const ny = -(clientY / window.innerHeight) * 2 + 1;
  _projVec.set(nx, ny, 0.5).unproject(defaultIsoCamera);
  _rayDir.copy(_projVec).sub(defaultIsoCamera.position).normalize();
  const denom = CAM_NORMAL.dot(_rayDir);
  const dist = -CAM_DIST / denom;
  return _tmpPos.copy(defaultIsoCamera.position).addScaledVector(_rayDir, dist);
}

function setGlowBackdrop(cx, cy, cubePixelSpan, opacity = 1) {
  // Generous square soft radial halo centered on the cube so gradient hits 0% opacity well before edges
  const size = Math.max(220, cubePixelSpan * 2.15);
  stageBoxTarget.x = cx - size * 0.5;
  stageBoxTarget.y = cy - size * 0.5;
  stageBoxTarget.w = size;
  stageBoxTarget.h = size;
  stageBoxTarget.opacity = opacity;
}

function fitCubeInSafeBox(leftPx, topPx, rightPx, bottomPx, diameterWorld, minScale, maxScale) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const safeW = Math.max(80, rightPx - leftPx);
  const safeH = Math.max(80, bottomPx - topPx);
  const cx = leftPx + safeW * 0.5;
  const cy = topPx + safeH * 0.5;

  const worldPt = unprojectToOriginPlane(cx, cy);
  rigTargetPos.set(worldPt.x, worldPt.y, worldPt.z);

  const vFovRad = THREE.MathUtils.degToRad(DEFAULT_CAM_FOV);
  const worldH = 2 * Math.tan(vFovRad / 2) * CAM_DIST;
  const worldW = worldH * defaultIsoCamera.aspect;
  const safeWorldW = (safeW / w) * worldW;
  const safeWorldH = (safeH / h) * worldH;
  const fitDim = Math.min(safeWorldW, safeWorldH);
  rigTargetScale = Math.max(minScale, Math.min(maxScale, fitDim / diameterWorld));

  const cubePixelSpan = (rigTargetScale * 1.732 / worldH) * h;
  setGlowBackdrop(cx, cy, cubePixelSpan, 1);
}

function computeStageTransform() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isMobile = w <= 900;

  // Visible world dimensions at the origin plane for default fov=10 isometric camera
  const vFovRad = THREE.MathUtils.degToRad(DEFAULT_CAM_FOV);
  const worldH = 2 * Math.tan(vFovRad / 2) * CAM_DIST;
  const worldW = worldH * camera.aspect;

  // Default centered (cube = 1 unit, diagonal = 1.732 units)
  rigTargetPos.set(0, 0, 0);
  rigTargetScale = isMobile ? 0.56 : 0.72;

  if (activeSection === 'preloader') {
    const sw = Math.min(540, w - 48);
    const sh = Math.min(460, h - 180);
    fitCubeInSafeBox((w - sw) / 2, (h - sh) / 2, (w + sw) / 2, (h + sh) / 2, 2.0, 0.36, 0.76);
    baseRot.x = 0;
    baseRot.y = 0;
    return;
  }

  // Sections with dedicated DOM pads: align studio stage backdrop & cube strictly inside pad!
  if (activeSection === 'hero' || activeSection === 'play' || activeSection === 'themes' || activeSection === 'cta') {
    const pad = stagePads[activeSection];
    if (pad) {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const phoneHero = activeSection === 'hero' && isPhoneViewport();
      const hintOffset = phoneHero ? 4 : activeSection === 'cta' ? -4 : -14;
      const cy = rect.top + rect.height * 0.5 + hintOffset;
      const padWorldW = (rect.width / w) * worldW;
      const padWorldH = (rect.height / h) * worldH;
      const fitDim = Math.min(padWorldW, padWorldH);
      const divisor = phoneHero ? 2.55 : activeSection === 'cta' ? 2.02 : 2.12;
      rigTargetScale = Math.max(0.24, Math.min(0.76, fitDim / divisor));

      const cubePixelSpan = (rigTargetScale * 1.732 / worldH) * h;
      const navBottom = (siteHeaderEl?.getBoundingClientRect().bottom || 74) + 14;
      // Never let Hero cube ride up under the navbar during transition into Scramble;
      // allow Play/Themes/CTA cubes to scroll naturally off top into footer.
      const minCy = activeSection === 'hero' ? navBottom + cubePixelSpan * 0.52 : -h * 0.6;
      const clampedY = Math.max(minCy, Math.min(h * 1.6, cy));
      const worldPt = unprojectToOriginPlane(cx, clampedY);
      rigTargetPos.set(worldPt.x, worldPt.y, worldPt.z);

      setGlowBackdrop(cx, clampedY, cubePixelSpan, 1);
    }
    // Exact isometric corner view (white top, red front-left, blue right)
    baseRot.x = 0;
    baseRot.y = 0;
    return;
  }

  // Unified 3-Act Pinned Story (#story): keep whole cube strictly below navbar & clear of all HUD!
  if (activeSection === 'story') {
    const navBottom = (siteHeaderEl?.getBoundingClientRect().bottom || 74) + 18;
    const topRect = storyTopEl?.getBoundingClientRect();
    const botRect = storyBottomEl?.getBoundingClientRect();
    const isAct1 = storyProgress < ACT1_END;

    if (isAct1) {
      const headerRect = storyAct1Header?.getBoundingClientRect();
      const camBlend = smoothstep(0.01, 0.055, storyProgress) * (1 - smoothstep(0.395, 0.448, storyProgress));

      const rawTop = (headerRect ? headerRect.bottom : 185) + 24;
      const rawBottom = (botRect ? botRect.top : h - 60) - 18;
      let safeTop = Math.max(navBottom + 24, rawTop);
      let safeBottom = Math.min(h - 32, rawBottom);
      if (safeBottom - safeTop < 165) {
        safeTop = Math.min(rawTop, h * 0.42);
        safeBottom = Math.max(safeTop + 185, h - 90);
      }

      const safeLeft = isMobile ? 16 : 32;
      const safeRight = isMobile ? w - 16 : w - 32;
      const safeW = Math.max(120, safeRight - safeLeft);
      const safeH = Math.max(140, safeBottom - safeTop);
      const cx = safeLeft + safeW * 0.5;
      const cy = safeTop + safeH * 0.5;

      // Compute default fov=10 solved-cube position & smoothly blend to world origin (0,0,0), scale=1
      // as the Act 1 perspective camera takes over!
      const worldPt = unprojectToOriginPlane(cx, cy);
      rigTargetPos.set(worldPt.x, worldPt.y, worldPt.z).multiplyScalar(1 - camBlend);

      const safeWorldW = (safeW / w) * worldW;
      const safeWorldH = (safeH / h) * worldH;
      const initialScale = Math.max(
        isMobile ? 0.24 : 0.34,
        Math.min(isMobile ? 0.48 : 0.62, Math.min(safeWorldW, safeWorldH) / 2.2)
      );
      rigTargetScale = THREE.MathUtils.lerp(initialScale, 1.0, camBlend);

      const cubePixelSpan = ((initialScale * 1.732) / worldH) * h;
      // Fade navy halo out completely as Act 1 monochrome spotlight takes over
      setGlowBackdrop(cx, cy, cubePixelSpan, Math.max(0, 1 - camBlend * 1.6));

      baseRot.x = 0;
      baseRot.y = 0;
      return;
    }

    // Act 2 (Chaos) & Act 3 (Order)
    const leftRect = storySideLeft?.getBoundingClientRect();
    const rightRect = storySideRight?.getBoundingClientRect();
    // When .story-pin unpins at the end and scrolls UP off-screen, convert child rects back into
    // pinned viewport space so the 3D cube stays locked inside .story-pin while CSS translate3d
    // carries #canvas-wrap, glow & watermark off the top in 1:1 pixel sync!
    const pinRect = storyPin?.getBoundingClientRect();
    const scrollOutY = pinRect && storyProgress >= 0.9 && pinRect.top < -0.5 ? pinRect.top : 0;
    const isSideBySideStory = w > 900 || (w >= 760 && h <= 660);

    if (isPhoneViewport()) {
      // Phone-only (<= 600px): compact top notation+counter bar + single Act 3 stage pill ->
      // reserves >= 55-65% of vertical stage strictly for a large, unobstructed 3D cube!
      const leftBottom = leftRect && leftRect.height > 8 ? leftRect.bottom - scrollOutY : navBottom + 100;
      const stagePillRect =
        storyProgress >= ACT2_END && mobileStagePill ? mobileStagePill.getBoundingClientRect() : null;
      const stagePillBottom =
        stagePillRect && stagePillRect.height > 8 ? stagePillRect.bottom - scrollOutY : leftBottom;
      const hudBottom = Math.max(leftBottom, stagePillBottom);
      const rawTop = hudBottom + 14;
      const rawBottom = (botRect && botRect.top - scrollOutY > h * 0.5 ? botRect.top - scrollOutY : h - 92) - 12;
      const safeTop = Math.max(navBottom + 16, Math.min(rawTop, h * 0.40));
      const safeBottom = Math.max(safeTop + h * 0.45, Math.min(h - 20, rawBottom));
      fitCubeInSafeBox(10, safeTop, w - 10, safeBottom, 1.84, 0.30, 0.56);
    } else if (!isSideBySideStory) {
      const leftBottom = leftRect ? leftRect.bottom - scrollOutY : 175;
      const rightBottom =
        storyProgress >= ACT2_END && rightRect && rightRect.height > 10 ? rightRect.bottom - scrollOutY : leftBottom;
      const rawTop = Math.max(leftBottom, rightBottom) + 16;
      const rawBottom = (botRect ? botRect.top - scrollOutY : h - 125) - 14;
      let safeTop = Math.max(navBottom + 20, Math.min(rawTop, h * 0.62));
      let safeBottom = Math.min(h - 24, rawBottom);
      if (safeBottom - safeTop < 120) {
        safeTop = Math.min(rawTop, h * 0.56);
        safeBottom = Math.max(safeTop + 135, h - 108);
      }
      fitCubeInSafeBox(16, safeTop, w - 16, safeBottom, 2.18, 0.19, 0.44);
    } else {
      const isShortDesk = h <= 660;
      const padV = isShortDesk ? 10 : 20;
      const rawTop = (topRect ? topRect.bottom - scrollOutY : 115) + padV;
      const rawBottom = (botRect ? botRect.top - scrollOutY : h - 115) - (isShortDesk ? 10 : 18);
      const minTop = (siteHeaderEl?.getBoundingClientRect().bottom || 66) + (isShortDesk ? 12 : 46);
      let safeTop = Math.max(minTop, Math.min(rawTop, h * 0.34));
      let safeBottom = Math.min(h - (isShortDesk ? 12 : 24), rawBottom);
      const minBoxH = isShortDesk ? 140 : 220;
      if (safeBottom - safeTop < minBoxH) {
        safeTop = minTop;
        safeBottom = Math.max(safeTop + minBoxH, h - (isShortDesk ? 78 : 120));
      }
      const padH = isShortDesk ? 14 : 24;
      const safeLeft = (leftRect ? leftRect.right : 260) + padH;
      const safeRight = (rightRect ? rightRect.left : w - 260) - padH;
      fitCubeInSafeBox(safeLeft, safeTop, safeRight, safeBottom, isShortDesk ? 2.02 : 2.14, 0.28, 0.68);
    }

    const act23T = Math.max(0, Math.min(1, (storyProgress - ACT1_END) / (SOLVED_DWELL_START - ACT1_END)));
    baseRot.x = Math.sin(act23T * Math.PI * 2) * 0.14;
    baseRot.y = act23T * Math.PI * 2;
    return;
  }

  if (activeSection === 'knowledge' || activeSection === 'about') {
    // Keep cube centered in place while canvasAlpha fades it out cleanly — never jump over the right panel!
    const worldPt = unprojectToOriginPlane(w * 0.5, h * 0.52);
    rigTargetPos.set(worldPt.x, worldPt.y, worldPt.z);
    rigTargetScale = isMobile ? 0.34 : 0.48;
    baseRot.x = 0;
    baseRot.y = 0;
    stageBoxTarget.opacity = 0;
  }
}

// ---------------------------------------------------------------------------
// Play Section Interactivity (Buttons, Scramble, Reverse-Solve, Keyboard)
// ---------------------------------------------------------------------------
function updatePlayUI() {
  const count = playHistory.length;
  playMoveCount.textContent = `${count} ${count === 1 ? 'MOVE' : 'MOVES'}`;

  playStatusPill.classList.remove('is-scrambled', 'is-busy');
  if (isAutoSolving) {
    playStatusPill.classList.add('is-busy');
    playStatusText.textContent = 'SOLVING…';
  } else if (isTurning || moveQueue.length > 0) {
    playStatusPill.classList.add('is-busy');
    playStatusText.textContent = 'TURNING…';
  } else if (count === 0) {
    playStatusText.textContent = 'SOLVED';
  } else {
    playStatusPill.classList.add('is-scrambled');
    playStatusText.textContent = 'IN PLAY';
  }

  if (count === 0) {
    playHistoryTape.innerHTML = '<span class="history-empty">No moves yet — tap any face above</span>';
  } else {
    const recent = playHistory.slice(-24);
    playHistoryTape.innerHTML = recent.map((m) => `<span class="hist-chip">${m}</span>`).join('');
    playHistoryTape.scrollTop = playHistoryTape.scrollHeight;
  }

  btnSolve.disabled = count === 0 || isAutoSolving;
  btnSolve.style.opacity = btnSolve.disabled ? '0.5' : '1';
}

function triggerPlayMove(notation, duration = 0.28) {
  if (!isModelReady || isAutoSolving) return;
  if (activeSection !== 'play') setActiveSection('play');

  playHistory.push(notation);
  updatePlayUI();

  enqueueMove(notation, {
    duration,
    ease: 'power2.inOut',
    tag: 'play',
    onComplete: () => {
      playSavedState = captureCubieStates();
      updatePlayUI();
    },
  });
}

function triggerPlayScramble() {
  if (!isModelReady || isAutoSolving) return;
  if (activeSection !== 'play') setActiveSection('play');

  let lastFace = playHistory.length > 0 ? playHistory[playHistory.length - 1][0] : '';
  const scrambleLen = 14;
  for (let i = 0; i < scrambleLen; i++) {
    const candidates = ALL_BASIC_MOVES.filter((m) => m[0] !== lastFace);
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    lastFace = chosen[0];
    playHistory.push(chosen);
    enqueueMove(chosen, {
      duration: 0.13,
      ease: 'power1.inOut',
      tag: 'play',
      onComplete: () => {
        playSavedState = captureCubieStates();
        updatePlayUI();
      },
    });
  }
  updatePlayUI();
}

function triggerPlaySolve() {
  if (!isModelReady || isAutoSolving || playHistory.length === 0) return;
  if (activeSection !== 'play') setActiveSection('play');

  isAutoSolving = true;
  updatePlayUI();

  // Reverse the entire move history cleanly
  const toUndo = [...playHistory].reverse();
  toUndo.forEach((origMove, idx) => {
    const inv = invertMove(origMove);
    const isLast = idx === toUndo.length - 1;
    enqueueMove(inv, {
      duration: 0.14,
      ease: 'power1.inOut',
      tag: 'solve',
      onComplete: () => {
        playHistory.pop();
        if (isLast) {
          isAutoSolving = false;
          playHistory = [];
        }
        playSavedState = captureCubieStates();
        updatePlayUI();
      },
    });
  });
}

function initPlayControls() {
  document.querySelectorAll('.move-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.move;
      btn.classList.add('is-pressed');
      setTimeout(() => btn.classList.remove('is-pressed'), 160);
      triggerPlayMove(m, 0.28);
    });
  });

  btnScramble.addEventListener('click', triggerPlayScramble);
  btnSolve.addEventListener('click', triggerPlaySolve);

  btnSexyMove.addEventListener('click', () => {
    if (isAutoSolving) return;
    ['R', 'U', "R'", "U'"].forEach((m) => triggerPlayMove(m, 0.22));
  });

  btnResetView.addEventListener('click', () => {
    dragTarget.x = 0;
    dragTarget.y = 0;
    dragVel.x = 0;
    dragVel.y = 0;
  });

  // Keyboard shortcuts while in Play section
  window.addEventListener('keydown', (e) => {
    if (activeSection !== 'play' || e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toUpperCase();
    if (!FACE_CONFIG[key]) return;
    const notation = e.shiftKey ? `${key}'` : key;
    const btn = document.querySelector(`.move-btn[data-move="${notation}"]`);
    if (btn) {
      btn.classList.add('is-pressed');
      setTimeout(() => btn.classList.remove('is-pressed'), 160);
    }
    triggerPlayMove(notation, 0.26);
  });

  // Card 4 "Run in Playground" shortcut
  if (tryAlgoBtn) {
    tryAlgoBtn.addEventListener('click', () => {
      scrollToTarget('#play');
      setTimeout(() => {
        setActiveSection('play');
        ['R', 'U', "R'", "U'"].forEach((m) => triggerPlayMove(m, 0.24));
      }, 900);
    });
  }
}

// ---------------------------------------------------------------------------
// Theme Picker (Smoothly Recolour ONLY Sticker_* Materials)
// ---------------------------------------------------------------------------
function applyTheme(themeKey, instant = false) {
  const palette = THEME_PALETTES[themeKey];
  if (!palette) return;

  document.querySelectorAll('.theme-card').forEach((card) => {
    const active = card.dataset.theme === themeKey;
    card.classList.toggle('is-active', active);
    card.setAttribute('aria-checked', String(active));
  });

  const dur = instant || prefersReducedMotion ? 0 : 0.65;

  Object.keys(stickerMaterials).forEach((matName) => {
    const mat = stickerMaterials[matName];
    const spec = palette[matName];
    if (!mat || !spec) return;

    const targetColor = new THREE.Color(spec.hex);
    const targetEmissive = new THREE.Color(spec.emissive || 0x000000);
    const targetEmissiveInt = spec.emissiveIntensity || 0;

    if (dur === 0) {
      mat.color.copy(targetColor);
      if (mat.emissive) {
        mat.emissive.copy(targetEmissive);
        mat.emissiveIntensity = targetEmissiveInt;
      }
    } else {
      gsap.to(mat.color, {
        r: targetColor.r,
        g: targetColor.g,
        b: targetColor.b,
        duration: dur,
        ease: 'power2.out',
      });
      if (mat.emissive) {
        gsap.to(mat.emissive, {
          r: targetEmissive.r,
          g: targetEmissive.g,
          b: targetEmissive.b,
          duration: dur,
          ease: 'power2.out',
        });
        gsap.to(mat, {
          emissiveIntensity: targetEmissiveInt,
          duration: dur,
          ease: 'power2.out',
        });
      }
    }
  });
}

function initThemePicker() {
  document.querySelectorAll('.theme-card').forEach((card) => {
    card.addEventListener('click', () => {
      applyTheme(card.dataset.theme);
    });
  });
}

// ---------------------------------------------------------------------------
// Pointer / Touch Drag Rotation + Mouse Parallax Tilt
// ---------------------------------------------------------------------------
function initDragAndPointer() {
  const pads = document.querySelectorAll('.cube-drag-pad');

  const onDown = (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    isDragging = true;
    activePointerId = e.pointerId;
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
    dragVel.x = 0;
    dragVel.y = 0;
    e.currentTarget.classList.add('is-dragging');
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
  };

  const onMove = (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;
    const dx = e.clientX - lastPointer.x;
    const dy = e.clientY - lastPointer.y;
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;

    const sensitivity = e.pointerType === 'touch' ? 0.0105 : 0.0085;
    dragTarget.y += dx * sensitivity;
    dragTarget.x = Math.max(-1.45, Math.min(1.45, dragTarget.x + dy * sensitivity));
    dragVel.y = dx * sensitivity * 0.35;
    dragVel.x = dy * sensitivity * 0.35;
  };

  const onUp = (e) => {
    if (e.pointerId !== activePointerId) return;
    isDragging = false;
    activePointerId = null;
    e.currentTarget.classList.remove('is-dragging');
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  pads.forEach((pad) => {
    pad.addEventListener('pointerdown', onDown);
    pad.addEventListener('pointermove', onMove);
    pad.addEventListener('pointerup', onUp);
    pad.addEventListener('pointercancel', onUp);
  });

  // Subtle mouse tilt parallax on desktop
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse' || prefersReducedMotion) return;
      const nx = (e.clientX / window.innerWidth) * 2 - 1;
      const ny = (e.clientY / window.innerHeight) * 2 - 1;
      mouseTarget.y = nx * 0.2;
      mouseTarget.x = ny * 0.14;
    },
    { passive: true }
  );
}

// ---------------------------------------------------------------------------
// Full-Screen Play 3D Mode Transition & Seamless Back Restoration
// ---------------------------------------------------------------------------
const VALID_RETURN_SECTIONS = new Set(['hero', 'story', 'knowledge', 'about', 'play', 'themes', 'cta']);
let isNavigatingToPlay = false;

function detectReturnFromPlay() {
  let saved = null;
  let explicitReturn = false;
  try {
    explicitReturn = sessionStorage.getItem('cubeReturnActive') === '1';
    sessionStorage.removeItem('cubeReturnActive');
    const raw = sessionStorage.getItem('cubeReturnState');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Date.now() - (parsed.ts || 0) < 10 * 60 * 1000) {
        saved = parsed;
      }
    }
  } catch {
    // ignore storage errors
  }

  const hashSec = window.location.hash.replace(/^#/, '');
  const navEntry = performance.getEntriesByType?.('navigation')?.[0];
  const isBackForward = navEntry && navEntry.type === 'back_forward';
  const fromPlayRef = Boolean(document.referrer && /play\.html/i.test(document.referrer));

  if (!explicitReturn && !fromPlayRef && !(isBackForward && saved)) {
    return null;
  }

  const section =
    saved && VALID_RETURN_SECTIONS.has(saved.section) && (isBackForward || !hashSec || saved.section === hashSec)
      ? saved.section
      : VALID_RETURN_SECTIONS.has(hashSec)
        ? hashSec
        : 'hero';

  const useSavedScroll = saved && saved.section === section && typeof saved.scrollY === 'number';
  return {
    section,
    scrollY: useSavedScroll ? saved.scrollY : null,
  };
}

let pendingPlayReturn = detectReturnFromPlay();
if (pendingPlayReturn) {
  if (preloaderEl) {
    preloaderEl.classList.add('is-done');
    preloaderEl.style.display = 'none';
  }
  document.body.classList.remove('is-loading');
  if (!prefersReducedMotion) {
    document.body.classList.add('is-returning-from-play');
  }
}

function openFullScreenPlay(explicitSection = null) {
  if (isNavigatingToPlay) return;
  isNavigatingToPlay = true;

  const section =
    explicitSection && VALID_RETURN_SECTIONS.has(explicitSection)
      ? explicitSection
      : VALID_RETURN_SECTIONS.has(activeSection)
        ? activeSection
        : 'hero';

  try {
    sessionStorage.setItem(
      'cubeReturnState',
      JSON.stringify({ section, scrollY: window.scrollY, ts: Date.now() })
    );
    // Keep the current history entry's hash aligned with the exact section the user left from
    window.history.replaceState(null, '', `#${section}`);
  } catch {
    // ignore storage errors
  }

  const targetUrl = `play.html?from=${encodeURIComponent(section)}`;

  if (prefersReducedMotion || !gsap) {
    window.location.href = targetUrl;
    return;
  }

  document.body.classList.add('is-leaving-to-play');
  if (isModelReady) {
    gsap.to(stageRig.scale, {
      x: rigTargetScale * 1.12,
      y: rigTargetScale * 1.12,
      z: rigTargetScale * 1.12,
      duration: 0.22,
      ease: 'power2.in',
    });
  }

  window.setTimeout(() => {
    window.location.href = targetUrl;
  }, 210);
}

function initPlay3DLaunchers() {
  const navPlayBtn = document.getElementById('nav-play-3d');
  if (navPlayBtn) {
    navPlayBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openFullScreenPlay(null);
    });
  }

  // Handle browser Back button restoring index.html from bfcache cleanly (zero stuck fade!)
  window.addEventListener('pageshow', (e) => {
    isNavigatingToPlay = false;
    document.body.classList.remove('is-leaving-to-play', 'is-returning-from-play');
    if (e.persisted) {
      if (lenis) lenis.start();
      ScrollTrigger.refresh();
      ScrollTrigger.update();
      computeStageTransform();
      if (isModelReady && !prefersReducedMotion && gsap) {
        stageRig.scale.setScalar(rigTargetScale * 0.88);
        gsap.to(stageRig.scale, {
          x: rigTargetScale,
          y: rigTargetScale,
          z: rigTargetScale,
          duration: 0.28,
          ease: 'power3.out',
        });
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Magnetic Final CTA Button
// ---------------------------------------------------------------------------
function initMagneticCTA() {
  const wrap = document.getElementById('magnetic-wrap');
  const btn = document.getElementById('magnetic-cta');
  const label = btn?.querySelector('.magnetic-btn-label');
  if (!wrap || !btn || !label) return;

  btn.addEventListener('click', () => {
    openFullScreenPlay('cta');
  });

  if (prefersReducedMotion || window.matchMedia('(pointer: coarse)').matches) return;

  wrap.addEventListener('pointermove', (e) => {
    const rect = wrap.getBoundingClientRect();
    const rx = e.clientX - (rect.left + rect.width / 2);
    const ry = e.clientY - (rect.top + rect.height / 2);

    gsap.to(btn, {
      x: rx * 0.36,
      y: ry * 0.36,
      duration: 0.35,
      ease: 'power3.out',
    });
    gsap.to(label, {
      x: rx * 0.16,
      y: ry * 0.16,
      duration: 0.35,
      ease: 'power3.out',
    });
  });

  wrap.addEventListener('pointerleave', () => {
    gsap.to(btn, { x: 0, y: 0, duration: 0.7, ease: 'elastic.out(1, 0.42)' });
    gsap.to(label, { x: 0, y: 0, duration: 0.7, ease: 'elastic.out(1, 0.42)' });
  });
}

// ---------------------------------------------------------------------------
// 9 Method Cards ("Language of the Cube") + Story Method Controls & Auto-Play
// ---------------------------------------------------------------------------
let storyScrollTrigger = null;
let autoPlayTween = null;

function stopAutoPlay() {
  if (autoPlayTween) {
    autoPlayTween.kill();
    autoPlayTween = null;
  }
  if (btnAutoplay) btnAutoplay.classList.remove('is-playing');
  if (autoplayIconEl) autoplayIconEl.textContent = '▶';
  if (autoplayLabelEl) autoplayLabelEl.textContent = 'Auto-play';
}

function scrollToStoryProgress(targetProgress, duration = 0.9) {
  if (!storyScrollTrigger) return;
  const targetY =
    storyScrollTrigger.start +
    (storyScrollTrigger.end - storyScrollTrigger.start) * Math.max(0, Math.min(1, targetProgress));
  if (lenis) {
    lenis.scrollTo(targetY, { duration: prefersReducedMotion ? 0 : duration });
  } else {
    window.scrollTo({ top: targetY, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  }
}

function toggleAutoPlay() {
  if (autoPlayTween) {
    stopAutoPlay();
    return;
  }
  if (!storyScrollTrigger) return;

  const startP = storyProgress < ACT2_END || storyProgress >= SOLVED_DWELL_START ? ACT2_END + 0.002 : storyProgress;
  const endP = 0.96; // lands smoothly in SOLVED ✓ dwell
  const startY = storyScrollTrigger.start + (storyScrollTrigger.end - storyScrollTrigger.start) * startP;
  const endY = storyScrollTrigger.start + (storyScrollTrigger.end - storyScrollTrigger.start) * endP;

  const totalMoves = activeSolution ? activeSolution.totalMoves : 60;
  // Comfortable watchable pace scaled gently with solution length (~7s FMC .. ~15s Corners-First)
  const fullDur = Math.max(6.5, Math.min(16, 5.5 + totalMoves * 0.045));
  const remFraction = Math.max(0.1, (endP - startP) / (endP - (ACT2_END + 0.002)));
  const dur = fullDur * remFraction;

  if (lenis) lenis.scrollTo(startY, { immediate: true });
  else window.scrollTo(0, startY);

  if (btnAutoplay) btnAutoplay.classList.add('is-playing');
  if (autoplayIconEl) autoplayIconEl.textContent = '⏸';
  if (autoplayLabelEl) autoplayLabelEl.textContent = 'Pause';

  const proxy = { y: startY };
  autoPlayTween = gsap.to(proxy, {
    y: endY,
    duration: dur,
    ease: 'none',
    onUpdate: () => {
      if (lenis) lenis.scrollTo(proxy.y, { immediate: true });
      else window.scrollTo(0, proxy.y);
      ScrollTrigger.update();
    },
    onComplete: () => {
      stopAutoPlay();
    },
  });
}

function updateSelectedMethodCard(methodId) {
  document.querySelectorAll('.method-card').forEach((card) => {
    card.classList.toggle('is-selected', card.dataset.methodId === methodId);
  });
}

function renderMethodCards() {
  const track = document.getElementById('horizontal-track');
  if (!track) return;
  track.innerHTML = '';

  METHOD_CATALOG.forEach((m, idx) => {
    const card = document.createElement('article');
    card.className = `method-card${m.id === currentMethodId ? ' is-selected' : ''}`;
    card.dataset.methodId = m.id;

    const bars = Array.from({ length: 5 }, (_, i) =>
      `<span class="${i < m.difficulty ? 'is-lit' : ''}"></span>`
    ).join('');

    const stageChips = m.stageNames
      .map((s) => `<span class="method-stage-chip">${escapeHtml(s)}</span>`)
      .join('');

    card.innerHTML = `
      <div>
        <div class="card-top">
          <span class="card-num">${String(idx + 1).padStart(2, '0')} // ${escapeHtml(m.group.toUpperCase())}</span>
          <span class="card-pill">${m.stageNames.length} STAGES</span>
        </div>
        <h3 style="margin-top:10px">${escapeHtml(m.name)}</h3>
        <p class="method-card-summary" style="margin-top:8px">${escapeHtml(m.summary)}</p>
      </div>
      <div class="method-stages-wrap">${stageChips}</div>
      <div class="method-metrics-grid">
        <div class="method-metric">
          <span class="mono-label">DIFFICULTY</span>
          <div class="diff-bars" aria-label="Difficulty ${m.difficulty} of 5">${bars}</div>
        </div>
        <div class="method-metric">
          <span class="mono-label">ALGORITHMS</span>
          <span class="method-metric-val">${m.algCount}</span>
        </div>
        <div class="method-metric">
          <span class="mono-label">AVG MOVES</span>
          <span class="method-metric-val accent-text">${m.typicalMoves}</span>
        </div>
      </div>
      <div class="method-card-foot">
        <button type="button" class="btn-outline watch-solve-btn" data-watch-method="${m.id}">
          Watch it solve →
        </button>
      </div>
    `;

    track.appendChild(card);
  });

  track.querySelectorAll('[data-watch-method]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mId = btn.dataset.watchMethod;
      requestSolve(currentScramble, mId);
      scrollToStoryProgress(ACT2_END + 0.015, 1.05);
    });
  });
}

function initStoryMethodControls() {
  if (methodSelectEl) {
    methodSelectEl.value = currentMethodId;
    methodSelectEl.addEventListener('change', () => {
      requestSolve(currentScramble, methodSelectEl.value);
    });
  }

  if (btnNewScramble) {
    btnNewScramble.addEventListener('click', () => {
      currentScramble = generateRandomScramble(20);
      currentStripMode = '';
      lastRenderedStoryKey = '';
      requestSolve(currentScramble, currentMethodId);
    });
  }

  if (btnAutoplay) {
    btnAutoplay.addEventListener('click', toggleAutoPlay);
  }

  // Cancel auto-play cleanly if user scrolls manually via wheel or touch
  window.addEventListener('wheel', stopAutoPlay, { passive: true });
  window.addEventListener('touchstart', stopAutoPlay, { passive: true });
}

// ---------------------------------------------------------------------------
// Lenis Smooth Scroll & GSAP ScrollTrigger Choreography
// ---------------------------------------------------------------------------
let lenis = null;

function scrollToTarget(selector) {
  const el = document.querySelector(selector);
  if (!el) return;
  const offset = selector === '#story' ? 2 : 0;
  if (lenis) {
    lenis.scrollTo(el, { offset, duration: prefersReducedMotion ? 0 : 1.1 });
  } else {
    el.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  }
}

function initSmoothScrollAndTriggers() {
  // Desktop uses Lenis smooth wheel; phones/touch devices use pure native touch scrolling
  // so nothing fights Android Chrome momentum or address-bar hide/show.
  if (!prefersReducedMotion && !isMobileOrTouch() && typeof Lenis === 'function') {
    lenis = new Lenis({
      duration: 1.15,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      touchMultiplier: 1.4,
    });

    lenis.on('scroll', ScrollTrigger.update);
    lenis.stop(); // locked briefly until preloader assembly finishes
  }

  // Smooth anchor links
  document.querySelectorAll('[data-scroll-to]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      scrollToTarget(link.getAttribute('data-scroll-to'));
    });
  });

  // Global top scroll progress bar
  ScrollTrigger.create({
    trigger: document.body,
    start: 'top top',
    end: 'bottom bottom',
    onUpdate: (self) => {
      scrollProgressBar.style.width = `${(self.progress * 100).toFixed(2)}%`;
    },
  });

  // Section 2: Hero
  ScrollTrigger.create({
    trigger: '#hero',
    start: 'top center',
    end: 'bottom 45%',
    onEnter: () => setActiveSection('hero'),
    onEnterBack: () => setActiveSection('hero'),
  });

  // Section 3: Unified Pinned 3-Act 3D Stage (Anatomy 0–45% -> Chaos 45–62% -> Order 62–100%)
  storyScrollTrigger = ScrollTrigger.create({
    trigger: '#story',
    pin: '.story-pin',
    pinSpacing: true,
    invalidateOnRefresh: true,
    start: 'top top',
    end: () => `+=${Math.round((isMobileOrTouch() ? stableMobileVh : window.innerHeight) * 9.2)}`,
    scrub: prefersReducedMotion ? false : 0.45,
    anticipatePin: 1,
    onEnter: () => setActiveSection('story'),
    onEnterBack: () => setActiveSection('story'),
    onLeaveBack: () => {
      storyProgress = 0;
      explodeFactor = 0;
      cleanupAct1Visuals();
      setActiveSection('hero');
    },
    onUpdate: (self) => {
      storyProgress = self.progress;
      if (self.isActive && activeSection !== 'story') {
        setActiveSection('story');
      }
      if (activeSection === 'story') {
        applyStoryProgress(storyProgress);
      }
    },
  });

  // Section 3: Unified 3-Act Story visibility activation (enters cleanly at 45% vh before pin,
  // stays active until .story-pin has completely scrolled off the top, and immediately restores
  // SOLVED ✓ when scrolling back up from #knowledge)
  ScrollTrigger.create({
    trigger: '#story',
    start: 'top 45%',
    end: 'bottom top',
    invalidateOnRefresh: true,
    onEnter: () => setActiveSection('story'),
    onEnterBack: () => {
      storyProgress = 1;
      setActiveSection('story');
    },
    onLeaveBack: () => {
      storyProgress = 0;
      explodeFactor = 0;
      cleanupAct1Visuals();
      setActiveSection('hero');
    },
  });

  // Section 5: Horizontal Scroll Cards (9 grouped Method Cards, tight pin with zero trailing dead space)
  const hTrack = document.getElementById('horizontal-track');
  const hViewport = document.querySelector('.horizontal-viewport');

  if (!prefersReducedMotion && hTrack && hViewport) {
    const getScrollDist = () => {
      const padLeft = parseFloat(getComputedStyle(hViewport).paddingLeft) || 0;
      return Math.max(0, hTrack.scrollWidth + padLeft - window.innerWidth);
    };

    gsap.to(hTrack, {
      x: () => -getScrollDist(),
      ease: 'none',
      scrollTrigger: {
        trigger: '#knowledge',
        pin: true,
        start: 'top top',
        end: () => `+=${Math.max(320, getScrollDist())}`,
        scrub: 0.55,
        invalidateOnRefresh: true,
        anticipatePin: 1,
        onEnter: () => setActiveSection('knowledge'),
        onEnterBack: () => setActiveSection('knowledge'),
        onUpdate: (self) => {
          const totalCards = METHOD_CATALOG.length;
          const cardIdx = Math.min(totalCards, Math.max(1, Math.floor(self.progress * (totalCards - 0.001)) + 1));
          horizontalIndexEl.textContent = String(cardIdx).padStart(2, '0');
        },
      },
    });
  } else {
    ScrollTrigger.create({
      trigger: '#knowledge',
      start: 'top 76%',
      end: 'bottom 84%',
      onEnter: () => setActiveSection('knowledge'),
      onEnterBack: () => setActiveSection('knowledge'),
    });
  }

  // Section 5B: What Is It? (Origins + WCA World Records — zero ghost 3D cube)
  ScrollTrigger.create({
    trigger: '#about',
    start: 'top 80%',
    end: 'bottom 45%',
    onEnter: () => setActiveSection('about'),
    onEnterBack: () => setActiveSection('about'),
  });

  // Section 6: Play Sandbox (activates invisibly at 84% while cube fades in cleanly inside Play pad)
  ScrollTrigger.create({
    trigger: '#play',
    start: 'top 84%',
    end: 'bottom 45%',
    onEnter: () => setActiveSection('play'),
    onEnterBack: () => setActiveSection('play'),
  });

  // Section 7: Theme Picker
  ScrollTrigger.create({
    trigger: '#themes',
    start: 'top 55%',
    end: 'bottom 45%',
    onEnter: () => setActiveSection('themes'),
    onEnterBack: () => setActiveSection('themes'),
  });

  // Section 8: Final CTA
  ScrollTrigger.create({
    trigger: '#cta',
    start: 'top 62%',
    end: 'bottom bottom',
    onEnter: () => setActiveSection('cta'),
    onEnterBack: () => setActiveSection('cta'),
  });
}

// ---------------------------------------------------------------------------
// Preloader Assembly Sequence (Scattered Pieces -> Solved Cube)
// ---------------------------------------------------------------------------
function playPreloaderAssembly() {
  if (pendingPlayReturn) {
    const ret = pendingPlayReturn;
    pendingPlayReturn = null;
    resetCubeToSolved();
    isPreloaderDone = true;
    preloaderEl.classList.add('is-done');
    preloaderEl.style.display = 'none';
    document.body.classList.remove('is-loading');

    if (lenis) lenis.start();
    ScrollTrigger.refresh();

    // Compute exact restore Y (prefer saved scrollY when section matches, else section top)
    let targetY = ret.scrollY;
    if (targetY === null || targetY === undefined) {
      const el = document.getElementById(ret.section);
      targetY = el ? el.getBoundingClientRect().top + window.scrollY : 0;
    }

    if (lenis) lenis.scrollTo(targetY, { immediate: true });
    window.scrollTo(0, targetY);
    ScrollTrigger.refresh();
    ScrollTrigger.update();

    if (VALID_RETURN_SECTIONS.has(ret.section)) {
      setActiveSection(ret.section);
    }
    computeStageTransform();
    stageRig.position.copy(rigTargetPos);

    if (prefersReducedMotion || !gsap) {
      stageRig.scale.setScalar(rigTargetScale);
      document.body.classList.remove('is-returning-from-play');
    } else {
      stageRig.scale.setScalar(rigTargetScale * 0.88);
      requestAnimationFrame(() => {
        if (lenis) lenis.scrollTo(targetY, { immediate: true });
        window.scrollTo(0, targetY);
        ScrollTrigger.update();
        computeStageTransform();
        stageRig.position.copy(rigTargetPos);
        document.body.classList.remove('is-returning-from-play');
        gsap.to(stageRig.scale, {
          x: rigTargetScale,
          y: rigTargetScale,
          z: rigTargetScale,
          duration: 0.3,
          ease: 'power3.out',
        });
      });
    }
    return;
  }

  if (prefersReducedMotion) {
    resetCubeToSolved();
    preloaderBar.style.width = '100%';
    preloaderPct.textContent = '100%';
    preloaderStatus.textContent = 'READY';
    finishPreloader();
    return;
  }

  // Scatter all 26 cubies outward with random 3D rotations
  if (coreMesh) coreMesh.scale.set(0.01, 0.01, 0.01);

  cubies.forEach((c) => {
    const hp = c.userData.homePos;
    const radial = hp.clone().normalize();
    const dist = 5.2 + Math.random() * 4.2;
    c.position.set(
      radial.x * dist + (Math.random() - 0.5) * 2.4,
      radial.y * dist + (Math.random() - 0.5) * 2.4,
      radial.z * dist + (Math.random() - 0.5) * 2.4
    );
    c.rotation.set(
      (Math.random() - 0.5) * Math.PI * 2.2,
      (Math.random() - 0.5) * Math.PI * 2.2,
      (Math.random() - 0.5) * Math.PI * 2.2
    );
  });

  preloaderStatus.textContent = 'ASSEMBLING 26 CUBIES';
  const progressObj = { val: 25 };

  const tl = gsap.timeline({
    onUpdate: () => {
      const pct = Math.round(progressObj.val);
      preloaderBar.style.width = `${pct}%`;
      preloaderPct.textContent = `${String(pct).padStart(2, '0')}%`;
    },
    onComplete: () => {
      resetCubeToSolved();
      preloaderStatus.textContent = 'SOLVED · READY';
      finishPreloader();
    },
  });

  tl.to(progressObj, { val: 100, duration: 1.45, ease: 'power2.inOut' }, 0);

  if (coreMesh) {
    tl.to(coreMesh.scale, { x: 1, y: 1, z: 1, duration: 0.7, ease: 'back.out(1.7)' }, 0.05);
  }

  // Assemble cubies: centres first, then edges, then corners for mechanical choreography!
  const sorted = [...cubies].sort((a, b) => {
    const ma = Math.abs(a.userData.homePos.x) + Math.abs(a.userData.homePos.y) + Math.abs(a.userData.homePos.z);
    const mb = Math.abs(b.userData.homePos.x) + Math.abs(b.userData.homePos.y) + Math.abs(b.userData.homePos.z);
    return ma - mb;
  });

  sorted.forEach((c, idx) => {
    const delay = 0.08 + idx * 0.024;
    const hp = c.userData.homePos;
    tl.to(
      c.position,
      { x: hp.x, y: hp.y, z: hp.z, duration: 0.88, ease: 'power3.out' },
      delay
    );
    tl.to(
      c.rotation,
      { x: 0, y: 0, z: 0, duration: 0.88, ease: 'power3.out' },
      delay
    );
  });
}

function finishPreloader() {
  isPreloaderDone = true;
  preloaderEl.classList.add('is-done');
  document.body.classList.remove('is-loading');

  if (lenis) lenis.start();

  // Set initial active section based on scroll position
  setActiveSection('hero');
  ScrollTrigger.refresh();

  // Crisp entrance stagger for hero copy
  if (!prefersReducedMotion) {
    gsap.from('.hero-copy > *', {
      y: 22,
      opacity: 0,
      duration: 0.75,
      stagger: 0.08,
      ease: 'power3.out',
      clearProps: 'transform,opacity',
    });
  }
}

// ---------------------------------------------------------------------------
// Load GLB Model (assets/models/rubiks_cube.glb)
// ---------------------------------------------------------------------------
function loadCubeModel() {
  const loader = new GLTFLoader();
  preloaderStatus.textContent = 'LOADING 3D GEOMETRY';

  loader.load(
    'assets/models/rubiks_cube.glb',
    (gltf) => {
      const root = gltf.scene;
      const children = [...root.children];

      for (const child of children) {
        cubeGroup.add(child);
        if (child.name === 'Cube_Core') {
          coreMesh = child;
        } else if (child.name.startsWith('Cubie_')) {
          // Exact integer home position from GLB
          const hx = Math.round(child.position.x);
          const hy = Math.round(child.position.y);
          const hz = Math.round(child.position.z);
          child.position.set(hx, hy, hz);
          child.userData.homePos = new THREE.Vector3(hx, hy, hz);
          cubies.push(child);
          cubieMap.set(child.name, child);
        }
      }

      // Replace EVERY GLB material with exact MeshLambertMaterial colours (no env map, no shadows)
      Object.entries(EXACT_CUBE_COLORS).forEach(([matName, hex]) => {
        const lambert = new THREE.MeshLambertMaterial({ color: hex });
        cubeMaterials[matName] = lambert;
        const dimCol = new THREE.Color(hex).multiplyScalar(0.36);
        dimmedCubeMaterials[matName] = new THREE.MeshLambertMaterial({ color: dimCol });
        if (matName.startsWith('Sticker_')) {
          stickerMaterials[matName] = lambert;
        }
      });

      cubeGroup.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        obj.castShadow = false;
        obj.receiveShadow = false;

        const mapMat = (origMat) => {
          const name = origMat?.name || 'Cube_Body';
          const resolvedName = cubeMaterials[name] ? name : 'Cube_Body';
          const replacement = cubeMaterials[resolvedName];
          if (origMat && origMat !== replacement && typeof origMat.dispose === 'function') {
            origMat.dispose();
          }
          return { mat: replacement, name: resolvedName };
        };

        if (Array.isArray(obj.material)) {
          const mapped = obj.material.map(mapMat);
          obj.material = mapped.map((m) => m.mat);
          obj.userData.matNames = mapped.map((m) => m.name);
        } else {
          const mapped = mapMat(obj.material);
          obj.material = mapped.mat;
          obj.userData.matNames = mapped.name;
        }
      });

      // Build thin Fresnel cyan rim overlay on Cube_Core (active ONLY during Act 1, keeps core body pure black #08101a!)
      buildCoreFresnelRimOverlay();

      // Precompute deterministic Act 1 ground teardown layout + Act 2/3 scramble->solve snapshots
      precomputeAnatomyLayout();
      precomputeScrambleSnapshots();

      isModelReady = true;
      playPreloaderAssembly();
    },
    (xhr) => {
      if (xhr.total > 0) {
        const pct = Math.min(25, Math.round((xhr.loaded / xhr.total) * 25));
        preloaderBar.style.width = `${pct}%`;
        preloaderPct.textContent = `${String(pct).padStart(2, '0')}%`;
      }
    },
    (err) => {
      console.error('Failed to load rubiks_cube.glb:', err);
      preloaderStatus.textContent = 'MODEL LOAD ERROR';
    }
  );
}

// ---------------------------------------------------------------------------
// Main 60fps Render Loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
let prevCanvasAlpha = 1;

function animate(now) {
  requestAnimationFrame(animate);

  if (lenis) {
    lenis.raf(now);
  }

  const dt = Math.min(0.05, clock.getDelta());
  const elapsed = clock.elapsedTime;

  const vh = window.innerHeight;
  const storyPinRect = storyPin?.getBoundingClientRect();
  const knowledgeRect = knowledgeSectionEl?.getBoundingClientRect();
  const aboutRect = aboutSectionEl?.getBoundingClientRect();
  const playRect = playSectionEl?.getBoundingClientRect();

  // Seamless scroll-back guard: if user scrolls up out of #knowledge and .story-pin re-enters from top,
  // immediately restore solved Story state with zero 1-frame gap.
  if (
    activeSection === 'knowledge' &&
    storyPinRect &&
    storyPinRect.top < 0 &&
    storyPinRect.bottom > 2 &&
    knowledgeRect &&
    knowledgeRect.top > 2
  ) {
    storyProgress = 1;
    setActiveSection('story');
  }

  // Compute responsive target stage position & scale
  computeStageTransform();

  // At the end of #story, .story-pin unpins and scrolls UP off the top of the viewport as one solid block
  // right above #knowledge (zero fading in place, zero overlap!). Move the fixed 3D canvas, radial halo,
  // and big SOLVED ✓ watermark UP in exact 1:1 pixel lockstep with .story-pin, and clip/hide them at
  // storyPinRect.bottom so not a single pixel ever appears over or behind "Language of the Cube".
  const isStoryScrollingOut =
    activeSection === 'story' &&
    Boolean(storyPinRect) &&
    storyProgress >= 0.9 &&
    storyPinRect.top < -0.5;
  const storyScrollOutY = isStoryScrollingOut ? storyPinRect.top : 0;
  const storyBottomEdge = isStoryScrollingOut ? storyPinRect.bottom : vh;

  let canvasAlpha = 1;
  if (
    activeSection === 'knowledge' ||
    activeSection === 'about' ||
    (isStoryScrollingOut && storyBottomEdge <= 1) ||
    (knowledgeRect && knowledgeRect.top <= 1 && knowledgeRect.bottom >= vh * 0.82) ||
    (aboutRect && aboutRect.top <= vh * 0.84 && aboutRect.bottom >= vh * 0.32)
  ) {
    canvasAlpha = 0;
  } else if (activeSection === 'play' && playRect && playRect.top > vh * 0.56) {
    // Smooth fade-in as #play rises from 82% -> 56% of viewport (already centered in .play-cube-pad)
    canvasAlpha = 1 - smoothstep(vh * 0.56, vh * 0.82, playRect.top);
  }

  // Story HUD always stays solid (opacity 1) and scrolls cleanly off the top with .story-pin
  if (storyHudEl) {
    storyHudEl.style.opacity = '1';
  }

  canvasWrap.style.opacity = canvasAlpha.toFixed(3);
  canvasWrap.style.visibility = canvasAlpha <= 0.002 ? 'hidden' : 'visible';
  if (isStoryScrollingOut && canvasAlpha > 0.002) {
    canvasWrap.style.transform = `translate3d(0, ${storyScrollOutY.toFixed(1)}px, 0)`;
    const canvasClipBottom = Math.max(0, Math.ceil(vh - storyPinRect.height));
    canvasWrap.style.clipPath = canvasClipBottom > 0 ? `inset(0px 0px ${canvasClipBottom}px 0px)` : '';
  } else {
    canvasWrap.style.transform = '';
    canvasWrap.style.clipPath = '';
  }

  // Smoothly lerp rig position & scale (instant snap while hidden, re-appearing from hidden, or in Act 1!)
  const isPadSection =
    activeSection === 'hero' || activeSection === 'play' || activeSection === 'themes' || activeSection === 'cta';
  const inAct1Persp = activeSection === 'story' && storyProgress < ACT1_END && currentAct1CamBlend > 0.01;
  const justReappeared = prevCanvasAlpha <= 0.01 && canvasAlpha > 0.01;
  const rigLerp =
    prefersReducedMotion || canvasAlpha <= 0.01 || justReappeared || inAct1Persp ? 1 : isPadSection ? 0.26 : 0.14;
  stageRig.position.lerp(rigTargetPos, rigLerp);
  if (!gsap.isTweening(stageRig.scale)) {
    const nextScale = THREE.MathUtils.lerp(stageRig.scale.x, rigTargetScale, rigLerp);
    stageRig.scale.setScalar(nextScale);
  }

  // Sync Act 1 monochrome black-and-white studio spotlight backdrop (#act1-spotlight-bg)
  if (act1SpotlightBg) {
    const spotAlpha = activeSection === 'story' && storyProgress < ACT1_END ? currentAct1SpotlightAlpha * canvasAlpha : 0;
    act1SpotlightBg.style.opacity = spotAlpha.toFixed(3);
  }

  // Sync soft radial halo (#cube-stage-bg) strictly behind canvas
  if (cubeStageBg) {
    if (!stageBoxCur.initialized || prefersReducedMotion || canvasAlpha <= 0.01 || justReappeared) {
      stageBoxCur.x = stageBoxTarget.x;
      stageBoxCur.y = stageBoxTarget.y;
      stageBoxCur.w = stageBoxTarget.w;
      stageBoxCur.h = stageBoxTarget.h;
      stageBoxCur.initialized = true;
    } else {
      const boxLerp = isPadSection ? 0.36 : 0.16;
      stageBoxCur.x = THREE.MathUtils.lerp(stageBoxCur.x, stageBoxTarget.x, boxLerp);
      stageBoxCur.y = THREE.MathUtils.lerp(stageBoxCur.y, stageBoxTarget.y, boxLerp);
      stageBoxCur.w = THREE.MathUtils.lerp(stageBoxCur.w, stageBoxTarget.w, boxLerp);
      stageBoxCur.h = THREE.MathUtils.lerp(stageBoxCur.h, stageBoxTarget.h, boxLerp);
    }
    const bgAlpha = stageBoxTarget.opacity * canvasAlpha;
    const bgY = stageBoxCur.y + storyScrollOutY;
    cubeStageBg.style.transform = `translate3d(${stageBoxCur.x.toFixed(1)}px, ${bgY.toFixed(1)}px, 0)`;
    cubeStageBg.style.width = `${Math.max(0, stageBoxCur.w).toFixed(1)}px`;
    cubeStageBg.style.height = `${Math.max(0, stageBoxCur.h).toFixed(1)}px`;
    cubeStageBg.style.opacity = bgAlpha.toFixed(3);
    if (isStoryScrollingOut && bgAlpha > 0.002) {
      const bgOverflowBottom = Math.max(0, Math.ceil(bgY + stageBoxCur.h - storyBottomEdge));
      cubeStageBg.style.clipPath = bgOverflowBottom > 0 ? `inset(0px 0px ${bgOverflowBottom}px 0px)` : '';
    } else {
      cubeStageBg.style.clipPath = '';
    }

    if (cubeContactGlow) {
      const glowOpacity = Math.max(0.18, 0.92 - explodeFactor * 0.65);
      cubeContactGlow.style.opacity = glowOpacity.toFixed(2);
    }

    // Center & move background notation watermark strictly behind cube during Act 2 & Act 3
    if (scrambleNotationBg) {
      if (activeSection === 'story' && storyProgress >= ACT1_END && canvasAlpha > 0.002) {
        const centerY = stageBoxCur.y + stageBoxCur.h * 0.5;
        const offsetY = centerY - vh * 0.5;
        const wmY = offsetY + storyScrollOutY;
        scrambleNotationBg.style.visibility = 'visible';
        scrambleNotationBg.style.transform = `translate3d(0, ${wmY.toFixed(1)}px, 0)`;
        scrambleNotationBg.style.opacity = canvasAlpha.toFixed(3);
        if (isStoryScrollingOut) {
          const wmOverflowBottom = Math.max(0, Math.ceil(vh + wmY - storyBottomEdge));
          scrambleNotationBg.style.clipPath = wmOverflowBottom > 0 ? `inset(0px 0px ${wmOverflowBottom}px 0px)` : '';
        } else {
          scrambleNotationBg.style.clipPath = '';
        }
      } else {
        scrambleNotationBg.style.opacity = '0';
        scrambleNotationBg.style.visibility = 'hidden';
        scrambleNotationBg.style.clipPath = '';
      }
    }
  }

  prevCanvasAlpha = canvasAlpha;

  // Subtle ambient float in Hero, Themes, CTA (scaled to 1-unit cube)
  const shouldFloat =
    !prefersReducedMotion &&
    (activeSection === 'hero' || activeSection === 'themes' || activeSection === 'cta' || activeSection === 'knowledge');
  const floatAmp = activeSection === 'cta' ? 0.024 : 0.036;
  const targetFloatY = shouldFloat ? Math.sin(elapsed * 1.65) * floatAmp : 0;
  floatGroup.position.y = THREE.MathUtils.lerp(floatGroup.position.y, targetFloatY, 0.08);

  // Drag inertia when released
  if (!isDragging) {
    dragTarget.y += dragVel.y;
    dragTarget.x = Math.max(-1.45, Math.min(1.45, dragTarget.x + dragVel.x));
    dragVel.x *= 0.91;
    dragVel.y *= 0.91;
  }

  dragRot.x = THREE.MathUtils.lerp(dragRot.x, dragTarget.x, 0.12);
  dragRot.y = THREE.MathUtils.lerp(dragRot.y, dragTarget.y, 0.12);

  mouseTilt.x = THREE.MathUtils.lerp(mouseTilt.x, mouseTarget.x, 0.08);
  mouseTilt.y = THREE.MathUtils.lerp(mouseTilt.y, mouseTarget.y, 0.08);

  // Slow ambient showcase rotation (including Act 1 start & Act 3 SOLVED ✓ dwell!)
  let ambientSpinY = 0;
  if (!prefersReducedMotion) {
    if (activeSection === 'story' && storyProgress >= SOLVED_DWELL_START) {
      solvedSpinAngle += dt * 0.38;
      ambientSpinY = solvedSpinAngle;
    } else {
      solvedSpinAngle = THREE.MathUtils.lerp(solvedSpinAngle, 0, 0.12);
      if (activeSection === 'themes') ambientSpinY = elapsed * 0.34;
      else if (activeSection === 'cta' || activeSection === 'knowledge') ambientSpinY = elapsed * 0.24;
      else if (activeSection === 'hero') ambientSpinY = Math.sin(elapsed * 0.45) * 0.1;
      else if (activeSection === 'preloader') ambientSpinY = elapsed * 0.45;
      else if (activeSection === 'story' && storyProgress < 0.05) {
        ambientSpinY = Math.sin(elapsed * 0.7) * 0.14 * (1 - smoothstep(0.015, 0.05, storyProgress));
      } else if (activeSection === 'story') {
        ambientSpinY = solvedSpinAngle;
      }
    }
  }

  const tiltScale = activeSection === 'hero' || activeSection === 'cta' ? 1 : activeSection === 'story' && storyProgress < ACT1_END ? 0.12 : 0.35;
  const targetRotX = baseRot.x + dragRot.x + mouseTilt.x * tiltScale;
  const targetRotY = baseRot.y + dragRot.y + mouseTilt.y * tiltScale + ambientSpinY;

  curRot.x = THREE.MathUtils.lerp(curRot.x, targetRotX, 0.1);
  curRot.y = THREE.MathUtils.lerp(curRot.y, targetRotY, 0.1);

  // Isometric screen-space pitch (around camera-right) & yaw (around world-up)
  _qPitch.setFromAxisAngle(CAM_RIGHT, curRot.x);
  _qYaw.setFromAxisAngle(WORLD_UP, curRot.y);
  orbitGroup.quaternion.copy(_qPitch).multiply(_qYaw);

  // Smoothly switch to Act 1 perspective camera (fov=32°, low 3/4 angle) & world-aligned Knolling rig
  const camBlend = updateStoryCamera(storyProgress);
  if (camBlend > 0.001) {
    orbitGroup.quaternion.slerp(_qId, camBlend);
  }

  // Drive live 60fps Act 1 Teardown (Knolling floor, contact shadows, Step 3 slow spin, 360° drag & DoF)
  if (activeSection === 'story' && storyProgress < ACT1_END) {
    updateAct1TeardownFrame(storyProgress, dt, elapsed);
  }

  renderSceneWithAct1DoF();
}

// Expose read-only & QA diagnostics for automated zero-drift, method-switching & isSolved() verification
window.__cubeDebug = {
  isSolved,
  getMaxCubieDrift,
  getAnatomyStep: () => currentAnatomyStep,
  getAnatomyOverlaps,
  runAnatomyMotionCheck: (isMob) => runAnatomyMotionAudit(anatomyDescriptors, isMob ?? window.innerWidth <= 900),
  getCameraFov: () => camera.fov,
  getCameraPos: () => ({ x: +camera.position.x.toFixed(3), y: +camera.position.y.toFixed(3), z: +camera.position.z.toFixed(3) }),
  getDofBlur: () => +activeStep3Blur.toFixed(3),
  getStoryProgress: () => storyProgress,
  getActiveSection: () => activeSection,
  getScramble: () => [...currentScramble],
  getMethodId: () => currentMethodId,
  getSolution: () => activeSolution,
  selectMethod: (id) => requestSolve(currentScramble, id),
  newScramble: () => {
    currentScramble = generateRandomScramble(20);
    currentStripMode = '';
    lastRenderedStoryKey = '';
    requestSolve(currentScramble, currentMethodId);
  },
  scrollToStoryProgress,
};

// ---------------------------------------------------------------------------
// Resize Handling
// ---------------------------------------------------------------------------
let resizeTimer = null;
window.addEventListener('resize', () => {
  const curW = window.innerWidth;
  const curH = window.innerHeight;
  const widthChanged = Math.abs(curW - lastViewportWidth) > 2;
  if (widthChanged) {
    lastViewportWidth = curW;
    pendingWidthRefresh = true;
    syncMobileStableVh(true);
  }

  const aspect = curW / curH;
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  defaultIsoCamera.aspect = aspect;
  defaultIsoCamera.updateProjectionMatrix();
  defaultIsoCamera.updateMatrixWorld(true);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(curW, curH);
  if (dofRT) ensureDofPass();

  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    // On phones/touch, NEVER call ScrollTrigger.refresh() on height-only resizes (Android/iOS
    // address bar show/hide) — only refresh when width or orientation actually changes!
    if (!isMobileOrTouch() || pendingWidthRefresh) {
      pendingWidthRefresh = false;
      ScrollTrigger.refresh();
    }
    updateSequenceStripScrollMasks();
  }, 160);
});

window.addEventListener('orientationchange', () => {
  pendingWidthRefresh = true;
  setTimeout(() => {
    lastViewportWidth = window.innerWidth;
    syncMobileStableVh(true);
    ScrollTrigger.refresh();
    updateSequenceStripScrollMasks();
  }, 240);
});

// Ensure ScrollTrigger pin metrics stay exact once Google Fonts finish loading
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => {
    if (!isMobileOrTouch() || window.scrollY < 40) {
      ScrollTrigger.refresh();
    }
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
renderMethodCards();
initSolverWorker();
initStoryMethodControls();
initScrambleStrip();
initInspectPieceDrag();
initPlayControls();
initThemePicker();
initDragAndPointer();
initPlay3DLaunchers();
initMagneticCTA();
initSmoothScrollAndTriggers();
requestSolve(currentScramble, currentMethodId);
loadCubeModel();
requestAnimationFrame(animate);
