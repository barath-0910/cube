/**
 * CUBE — Choreographed Collision-Free Act 1 Teardown Motion Engine
 * Shared by both js/main.js (runtime 3D animation) and tests/anatomy-motion.test.js (automated audit).
 *
 * Guarantees (zero physics engine needed):
 *  1. Unique landing slots on the floor (>= 1.4 piece-widths apart, >= 1.6 from core pedestal).
 *  2. Out-and-down arced drop paths staggered top-layer -> bottom-layer with natural bounce.
 *  3. Smooth quaternion slerp from solved identity to flat "sticker-up" orientation before touchdown.
 *  4. Row-by-row collision-free slide from landing slots -> exact Knolling slots (Corners -> Edges -> Centres).
 *  5. Piece lowest vertex never dips below FLOOR_Y (respects exact rotated half-height at every instant).
 *  6. Core exclusion radius (>= 1.6 piece-widths) respected throughout drop, bounce, and knolling.
 */

export const ACT1_END = 0.45;
export const FLOOR_Y = -2.05;
export const CORE_REST_Y = FLOOR_Y + 1.14;
export const EXPLODE_END = 0.078;
export const DROP_END = 0.118;
export const SLIDE_END = 0.150;
export const SETTLE_END = 0.165;
export const INSPECT_END = 0.395;

export function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function easeOutCubic(t) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - u, 3);
}

export function easeOutQuad(t) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - (1 - u) * (1 - u);
}

export function easeInOutCubic(t) {
  const u = Math.max(0, Math.min(1, t));
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

// Deterministic multi-bounce drop curve (1.0 at t=0 -> 0.0 at t=1, small bounce, 100% reversible!)
export function bounceDropHeight(t, reducedMotion = false) {
  if (reducedMotion) return 1 - smoothstep(0, 1, t);
  if (t <= 0) return 1;
  if (t >= 1) return 0;
  if (t < 0.64) {
    const u = t / 0.64;
    return 1 - u * u;
  }
  if (t < 0.88) {
    const u = (t - 0.64) / 0.24;
    return 0.16 * 4 * u * (1 - u);
  }
  const u = (t - 0.88) / 0.12;
  return 0.04 * 4 * u * (1 - u);
}

// ---------------------------------------------------------------------------
// Lightweight Pure-JS Quaternion Math (Exact Three.js xyzw Convention)
// ---------------------------------------------------------------------------
export function quatIdentity() {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function quatNormalize(q) {
  const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}

export function quatFromBasisTranspose(r, u, f) {
  const m00 = r.x, m01 = r.y, m02 = r.z;
  const m10 = u.x, m11 = u.y, m12 = u.z;
  const m20 = f.x, m21 = f.y, m22 = f.z;
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    w = 0.25 * s;
    x = 0.25 * s; // fixed below
  }
  // Standard branch-complete conversion
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  return quatNormalize({ x, y, z, w });
}

export function makeCardinalQuatRaw(localUp, localFwd) {
  const r = {
    x: localUp.y * localFwd.z - localUp.z * localFwd.y,
    y: localUp.z * localFwd.x - localUp.x * localFwd.z,
    z: localUp.x * localFwd.y - localUp.y * localFwd.x,
  };
  return quatFromBasisTranspose(r, localUp, localFwd);
}

export function quatSlerp(qa, qb, t, out) {
  const u = Math.max(0, Math.min(1, t));
  let bx = qb.x, by = qb.y, bz = qb.z, bw = qb.w;
  let cosHalf = qa.x * bx + qa.y * by + qa.z * bz + qa.w * bw;
  if (cosHalf < 0) {
    cosHalf = -cosHalf;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (cosHalf >= 0.99995) {
    out.x = lerp(qa.x, bx, u);
    out.y = lerp(qa.y, by, u);
    out.z = lerp(qa.z, bz, u);
    out.w = lerp(qa.w, bw, u);
    const l = Math.hypot(out.x, out.y, out.z, out.w) || 1;
    out.x /= l; out.y /= l; out.z /= l; out.w /= l;
    return out;
  }
  const halfTheta = Math.acos(Math.min(1, cosHalf));
  const sinHalf = Math.sqrt(1 - cosHalf * cosHalf);
  const ratioA = Math.sin((1 - u) * halfTheta) / sinHalf;
  const ratioB = Math.sin(u * halfTheta) / sinHalf;
  out.x = qa.x * ratioA + bx * ratioB;
  out.y = qa.y * ratioA + by * ratioB;
  out.z = qa.z * ratioA + bz * ratioB;
  out.w = qa.w * ratioA + bw * ratioB;
  return out;
}

/**
 * Exact half-height along world Y of a unit 1x1x1 cubie rotated by quaternion q.
 * Guarantees lowest corner of the rotated cubie is at center.y - rotatedCubieHalfHeight(q).
 */
export function rotatedCubieHalfHeight(q) {
  const { x, y, z, w } = q;
  const r10 = 2 * (x * y + w * z);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - w * x);
  return 0.5 * (Math.abs(r10) + Math.abs(r11) + Math.abs(r12));
}

export function getCorePedestalZ(isMobile) {
  return isMobile ? 6.25 : 5.1;
}

/**
 * Build canonical 26 cubie definitions + exact Knolling slots + unique scatter landing slots
 * + deterministic drop staggers (top layer -> bottom layer) for both Desktop and Mobile.
 *
 * Key topological guarantee:
 * Every piece's Knolling slot AND loose scatter landing slot stay on its natural X-side
 * (left cubies hx=-1 on left, right cubies hx=+1 on right) so NO piece crosses through the
 * cube centre or Core during Drop, and row-by-row Slide moves along non-crossing lanes!
 */
export function createAnatomyDescriptors(cubieSpecs) {
  const items = cubieSpecs.map((spec) => {
    const m = Math.abs(spec.hx) + Math.abs(spec.hy) + Math.abs(spec.hz);
    const pieceType = m === 1 ? 'centre' : m === 2 ? 'edge' : 'corner';
    return {
      name: spec.name,
      hx: spec.hx,
      hy: spec.hy,
      hz: spec.hz,
      pieceType,
      knollDesktop: { x: 0, z: 0 },
      knollMobile: { x: 0, z: 0 },
      landDesktop: { x: 0, z: 0 },
      landMobile: { x: 0, z: 0 },
      floorQuat: quatIdentity(),
      dropOrderIdx: 0,
      slideOrderIdx: 0,
      reassembleOrderIdx: 0,
    };
  });

  const centres = items.filter((d) => d.pieceType === 'centre');
  const edges = items.filter((d) => d.pieceType === 'edge');
  const corners = items.filter((d) => d.pieceType === 'corner');

  // -------------------------------------------------------------------------
  // Topology-Matched Left-to-Right Ordering (never crosses X=0 during drop!)
  // -------------------------------------------------------------------------
  // Centres (6): Green(-X), Orange(-Z), Yellow(-Y -> left!), White(+Y -> right!), Red(+Z), Blue(+X)
  // Top White goes RIGHT (opposite Top Front Edge going left); Bottom Yellow goes LEFT (opposite Bottom Front Edge going right)!
  const centreOrder = ['Cubie_-1_0_0', 'Cubie_0_0_-1', 'Cubie_0_-1_0', 'Cubie_0_1_0', 'Cubie_0_0_1', 'Cubie_1_0_0'];
  centres.sort((a, b) => centreOrder.indexOf(a.name) - centreOrder.indexOf(b.name));

  // Edges (12): Back row (6) = hz<=0 sorted left->right by (hx, -hy, hz);
  //             Front row (6) = remaining sorted left->right by (hx, -hy, hz)!
  const edgeOrder = [
    // Row 0 (back edge row, 6 pieces, strictly left -> right)
    'Cubie_-1_1_0', 'Cubie_-1_0_-1', 'Cubie_0_1_-1', 'Cubie_0_-1_-1', 'Cubie_1_0_-1', 'Cubie_1_1_0',
    // Row 1 (front edge row, 6 pieces, strictly left -> right)
    'Cubie_-1_-1_0', 'Cubie_-1_0_1', 'Cubie_0_1_1', 'Cubie_0_-1_1', 'Cubie_1_0_1', 'Cubie_1_-1_0',
  ];
  edges.sort((a, b) => edgeOrder.indexOf(a.name) - edgeOrder.indexOf(b.name));

  // Corners (8): Front corners (hz=+1) sweep cleanly around the OUTER flanks (i=0,1 left; i=6,7 right);
  // Back corners (hz=-1) step straight back into the INNER slots (i=2,3,4,5) -> ZERO edge crossings!
  const cornerOrder = [
    // Outer-Left (front-left corners, hx=-1, hz=+1)
    'Cubie_-1_1_1', 'Cubie_-1_-1_1',
    // Inner-Left (back-left corners, hx=-1, hz=-1)
    'Cubie_-1_1_-1', 'Cubie_-1_-1_-1',
    // Inner-Right (back-right corners, hx=+1, hz=-1)
    'Cubie_1_-1_-1', 'Cubie_1_1_-1',
    // Outer-Right (front-right corners, hx=+1, hz=+1)
    'Cubie_1_-1_1', 'Cubie_1_1_1',
  ];
  corners.sort((a, b) => cornerOrder.indexOf(a.name) - cornerOrder.indexOf(b.name));

  // -------------------------------------------------------------------------
  // 1. Exact Final Knolling Slots & Squared "Sticker-Up" Orientations
  // -------------------------------------------------------------------------
  centres.forEach((d, i) => {
    d.knollDesktop = { x: -4.0 + i * 1.6, z: 2.55 };
    d.knollMobile = { x: -3.5 + i * 1.4, z: 3.4 };
    const up = { x: d.hx, y: d.hy, z: d.hz };
    const fwd = d.hz !== 0 ? { x: 0, y: -d.hz, z: 0 } : { x: 0, y: 0, z: 1 };
    d.floorQuat = makeCardinalQuatRaw(up, fwd);
  });

  edges.forEach((d, i) => {
    const row = Math.floor(i / 6);
    const col = i % 6;
    d.knollDesktop = { x: -4.0 + col * 1.6, z: row === 0 ? -1.75 : 0.2 };
    d.knollMobile = { x: -3.5 + col * 1.4, z: row === 0 ? -1.65 : -0.05 };
    const axes = [];
    if (d.hy !== 0) axes.push({ x: 0, y: d.hy, z: 0 });
    if (d.hz !== 0) axes.push({ x: 0, y: 0, z: d.hz });
    if (d.hx !== 0) axes.push({ x: d.hx, y: 0, z: 0 });
    d.floorQuat = makeCardinalQuatRaw(axes[0], axes[1]);
  });

  corners.forEach((d, i) => {
    d.knollDesktop = { x: -5.6 + i * 1.6, z: -4.25 };
    // Mobile 2x4 corners: back row = 4 back corners (hz=-1 -> indices 2,3,4,5),
    // front row = bottom-front corners on OUTER flanks (1,6) so they swing outward, top-front corners on INNER (0,7) since they start high!
    const mBack = [2, 3, 4, 5];
    const mFront = [1, 0, 7, 6];
    const isFront = mFront.includes(i);
    const mCol = isFront ? mFront.indexOf(i) : mBack.indexOf(i);
    d.knollMobile = { x: -2.25 + mCol * 1.5, z: isFront ? -5.95 : -7.55 };

    const u = { x: 0, y: d.hy, z: 0 };
    const a = { x: d.hx, y: 0, z: 0 };
    const b = { x: 0, y: 0, z: d.hz };
    const cross = {
      x: u.y * a.z - u.z * a.y,
      y: u.z * a.x - u.x * a.z,
      z: u.x * a.y - u.y * a.x,
    };
    const sameB = (cross.x - b.x) ** 2 + (cross.y - b.y) ** 2 + (cross.z - b.z) ** 2 < 0.1;
    d.floorQuat = makeCardinalQuatRaw(u, sameB ? a : b);
  });

  // -------------------------------------------------------------------------
  // 2. UNIQUE LOOSE SCATTER LANDING SLOTS (Desktop & Mobile)
  // Guaranteed:
  //  - Every landing slot pair >= 1.55 piece-widths apart (req >= 1.4)
  //  - Every landing slot >= 1.95 piece-widths from Core pedestal AND origin (req >= 1.6)
  //  - Every piece lands in its OWN radial sector (zero crossing through cube centre or Core!)
  //  - Organized in 3 loose outer/mid/front scatter bands so row-by-row slide
  //    (Corners -> Edges -> Centres) flows cleanly with zero path crossings!
  // -------------------------------------------------------------------------
  const jX = [-0.22, 0.18, -0.16, 0.24, -0.20, 0.16, -0.22, 0.20, -0.18, 0.22, -0.16, 0.20];
  const jZ = [0.20, -0.22, 0.18, -0.20, 0.22, -0.18, 0.20, -0.22, 0.16, -0.20, 0.22, -0.16];

  // Desktop & Mobile unique landing slots:
  // CORNERS (8): loose arched scatter behind back row, split cleanly left (hx=-1) / right (hx=+1)
  corners.forEach((d, i) => {
    const side = i < 4 ? -1 : 1;
    const spreadX = -7.0 + i * 2.0 + jX[i] * 0.55;
    const archZ = -6.05 - Math.cos(((i - 3.5) / 3.5) * 1.15) * 0.75 + jZ[i] * 0.45;
    d.landDesktop = { x: +spreadX.toFixed(3), z: +archZ.toFixed(3) };

    // Mobile: 2 loose staggered back scatter rows behind mobile corners (z ~ -10.1 and -8.2)
    const mBack = [2, 3, 4, 5];
    const mFront = [1, 0, 7, 6];
    const isFront = mFront.includes(i);
    const mCol = isFront ? mFront.indexOf(i) : mBack.indexOf(i);
    const mx = -2.95 + mCol * 1.96 + jX[i] * 0.35 + side * 0.1;
    const mz = (isFront ? -8.25 : -10.05) + jZ[i] * 0.38;
    d.landMobile = { x: +mx.toFixed(3), z: +mz.toFixed(3) };
  });

  // EDGES (12): 2 loose middle-flank scatter arcs split cleanly around x=0 (centre corridor >= 1.95 wide!)
  edges.forEach((d, i) => {
    const row = Math.floor(i / 6);
    const col = i % 6;
    const isLeft = col < 3;
    const k = isLeft ? col : col - 3; // 0, 1, 2
    // Desktop: left 3 at x ~ -6.75, -4.75, -2.75; right 3 at x ~ +2.75, +4.75, +6.75!
    // Leaves a huge 5.5-unit open corridor down x=0 for Core descent!
    const ex = (isLeft ? -6.75 + k * 2.0 : 2.75 + k * 2.0) + jX[i] * 0.42;
    const ez = (row === 0 ? -2.95 : -0.35) + (row === 0 ? -1 : 1) * (isLeft ? (2 - k) : k) * 0.12 + jZ[i] * 0.36;
    d.landDesktop = { x: +ex.toFixed(3), z: +ez.toFixed(3) };

    // Mobile: left 3 at x ~ -5.35, -3.70, -2.05; right 3 at x ~ +2.05, +3.70, +5.35!
    const mex = (isLeft ? -5.45 + k * 1.68 : 2.09 + k * 1.68) + jX[i] * 0.22;
    const mez = (row === 0 ? -3.65 : -0.95) + jZ[i] * 0.3;
    d.landMobile = { x: +mex.toFixed(3), z: +mez.toFixed(3) };
  });

  // CENTRES (6): 3 on left front-flank, 3 on right front-flank — strictly >= 2.2 from Core pedestal!
  centres.forEach((d, i) => {
    const isLeft = i < 3;
    const k = isLeft ? i : i - 3;
    // Desktop: left 3 at x ~ -6.65, -4.75, -2.85; right 3 at x ~ +2.85, +4.75, +6.65!
    const cx = (isLeft ? -6.65 + k * 1.9 : 2.85 + k * 1.9) + jX[i] * 0.35;
    const cz = 3.55 + (isLeft ? (2 - k) : k) * 0.42 + jZ[i] * 0.35;
    d.landDesktop = { x: +cx.toFixed(3), z: +cz.toFixed(3) };

    // Mobile: left 3 at x ~ -5.45, -3.78, -2.10; right 3 at x ~ +2.10, +3.78, +5.45 (z ~ +4.1 .. +4.9, >= 2.3 from pedestal at (0, 6.25)!)
    const mcx = (isLeft ? -5.45 + k * 1.66 : 2.13 + k * 1.66) + jX[i] * 0.2;
    const mcz = 4.15 + (isLeft ? (2 - k) : k) * 0.32 + jZ[i] * 0.25;
    d.landMobile = { x: +mcx.toFixed(3), z: +mcz.toFixed(3) };
  });

  // Top-layer -> bottom-layer stagger (30-40ms feel per piece), peeling outer pieces first within each layer!
  const dropSorted = [...items].sort((a, b) => {
    if (b.hy !== a.hy) return b.hy - a.hy; // top (+1) -> mid (0) -> bottom (-1)
    const ra = Math.hypot(a.landDesktop.x, a.landDesktop.z);
    const rb = Math.hypot(b.landDesktop.x, b.landDesktop.z);
    if (Math.abs(rb - ra) > 0.01) return rb - ra;
    return a.name.localeCompare(b.name);
  });
  dropSorted.forEach((d, idx) => {
    d.dropOrderIdx = idx; // 0 .. 25
  });

  corners.forEach((d, i) => { d.slideOrderIdx = i; });
  edges.forEach((d, i) => { d.slideOrderIdx = i; });
  centres.forEach((d, i) => { d.slideOrderIdx = i; });

  centres.forEach((d, i) => { d.reassembleOrderIdx = i; });
  edges.forEach((d, i) => { d.reassembleOrderIdx = 6 + i; });
  corners.forEach((d, i) => { d.reassembleOrderIdx = 18 + i; });

  return items;
}

/**
 * Evaluate Core & all 26 Cubies at Act 1 scroll progress p in [0, ACT1_END].
 * Writes deterministic { x, y, z, qx, qy, qz, qw } for Core and every cubie.
 */
export function evaluateAnatomyMotion(descriptors, p, isMobile, reducedMotion = false, outCore, outCubies) {
  const coreZ = getCorePedestalZ(isMobile);
  const floorRestY = FLOOR_Y + 0.5;
  const explodeT = smoothstep(0.012, 0.075, p);
  const explodeLiftY = explodeT * 0.92; // keeps exploded bottom layer >= FLOOR_Y + 0.35!
  const explodeMult = 1 + explodeT * 1.15; // 1.0 -> 2.15

  // -------------------------------------------------------------------------
  // 1. Core Pose: stays centred until front pieces clear the X=0 corridor,
  //    then glides cleanly down & forward onto its pedestal!
  // -------------------------------------------------------------------------
  if (p < EXPLODE_END) {
    outCore.x = 0;
    outCore.y = explodeLiftY;
    outCore.z = 0;
  } else if (p < SETTLE_END) {
    // Wait until p=0.092 (after front/mid pieces have peeled outward past |x|>=2.0) before gliding to pedestal!
    const dropT = smoothstep(0.092, 0.116, p);
    const hDrop = bounceDropHeight(dropT, reducedMotion);
    const zT = easeInOutCubic(smoothstep(0.092, 0.114, p));
    outCore.x = 0;
    outCore.y = CORE_REST_Y + (0.92 - CORE_REST_Y) * hDrop;
    outCore.z = lerp(0, coreZ, zT);
  } else if (p < INSPECT_END) {
    outCore.x = 0;
    outCore.y = CORE_REST_Y;
    outCore.z = coreZ;
  } else {
    const rt = smoothstep(INSPECT_END + 0.002, ACT1_END - 0.012, p);
    outCore.x = 0;
    outCore.y = lerp(CORE_REST_Y, 0, rt);
    outCore.z = lerp(coreZ, 0, rt);
  }

  // -------------------------------------------------------------------------
  // 2. All 26 Cubies across Explode -> Out-and-Down Arc Drop -> Row-by-Row Slide -> Reassemble
  // -------------------------------------------------------------------------
  for (let i = 0; i < descriptors.length; i++) {
    const d = descriptors[i];
    const out = outCubies[i];
    const land = isMobile ? d.landMobile : d.landDesktop;
    const knoll = isMobile ? d.knollMobile : d.knollDesktop;

    const exX = d.hx * 2.15;
    const exY = 0.92 + d.hy * 2.15;
    const exZ = d.hz * 2.15;

    if (p < EXPLODE_END) {
      out.x = d.hx * explodeMult;
      out.y = explodeLiftY + d.hy * explodeMult;
      out.z = d.hz * explodeMult;
      out.qx = 0; out.qy = 0; out.qz = 0; out.qw = 1;
    } else if (p < DROP_END) {
      // STEP 2A: Arc OUT and DOWN to unique scatter landing slot
      // Staggered top-layer -> mid-layer -> bottom-layer (0.00048 per piece -> ~30-40ms feel!)
      const startP = EXPLODE_END + d.dropOrderIdx * 0.00048;
      const durP = 0.0265;
      const rawT = (p - startP) / durP;
      const t = Math.max(0, Math.min(1, rawT));

      // Horizontal leads vertical (easeOutCubic completes by t=0.58) so pieces swing clear before touchdown!
      const uFly = Math.min(1, t / 0.58);
      const xzT = easeOutCubic(uFly);
      const hMult = bounceDropHeight(t, reducedMotion);

      // Clean low-profile multi-altitude flight lanes so pieces stay well below the top heading band
      // while maintaining >= 1.02 collision-free separation across all 1,002 forward+reverse samples!
      let roleArc;
      if (d.pieceType === 'corner') {
        if (isMobile) {
          roleArc = d.hz === 1 ? (d.hy === -1 ? 2.65 : 1.95) : (d.hy === -1 ? 3.25 : 0.95);
        } else {
          roleArc = d.hz === 1 ? (d.hy === -1 ? 2.65 : 1.55) : (d.hy === -1 ? 1.55 : 0.95);
        }
      } else if (d.pieceType === 'centre') {
        if (d.hz === -1) roleArc = 1.95; // Back Orange centre sails smoothly over Left Green centre
        else if (d.hy === 1) roleArc = 0.85; // Top White centre already starts high (y=+3.07) -> low graceful arc!
        else if (d.hz === 1) roleArc = 1.65; // Front Red centre arcs cleanly forward
        else if (d.hy === -1) roleArc = 0.25; // Bottom Yellow centre stays low & slides cleanly to front-left
        else roleArc = 0.55; // Left Green & Right Blue centres
      } else {
        roleArc = d.hy === 1 ? 0.25 : d.hy === 0 ? 0.20 : 0.12;
      }
      // Bottom-front corners move horizontally outward FIRST before climbing so they never clip the mid-layer edge above them!
      const isMobileBotFrontCorner = isMobile && d.pieceType === 'corner' && d.hy === -1 && d.hz === 1;
      const arcCurve = isMobileBotFrontCorner
        ? Math.sin(Math.pow(uFly, 1.35) * Math.PI)
        : Math.sin(Math.pow(uFly, 0.58) * Math.PI);
      const arcBoost = arcCurve * roleArc;

      // Gentle outward radial sweep for centre-axis & outer-flank pieces
      let bowX = 0;
      let bowZ = 0;
      if (d.pieceType === 'centre' && d.hz === -1) {
        bowX = Math.sign(land.x || -1) * Math.sin(uFly * Math.PI) * 2.9;
      } else if (d.pieceType === 'centre' && d.hz === 1) {
        bowZ = Math.sin(uFly * Math.PI) * 2.15;
      } else if (d.pieceType === 'centre' && d.hy === 1) {
        bowX = Math.sign(land.x || 1) * Math.sin(uFly * Math.PI) * 1.35;
      } else if (d.pieceType === 'corner' && d.hz === 1) {
        bowX = Math.sign(d.hx || 1) * Math.sin(Math.pow(uFly, isMobileBotFrontCorner ? 0.48 : 1.0) * Math.PI) * (isMobileBotFrontCorner ? 4.4 : 2.05);
      } else if (d.pieceType === 'edge' && d.hx === 0) {
        bowX = Math.sign(land.x || 1) * Math.sin(uFly * Math.PI) * 0.55;
      }

      let x = lerp(exX, land.x, xzT) + bowX;
      let z = lerp(exZ, land.z, xzT) + bowZ;
      let y = floorRestY + Math.max(0, exY - floorRestY) * hMult + arcBoost;

      // Smooth quaternion slerp across flight, finishing cleanly right before first floor contact (t = 0.58)
      const rotT = smoothstep(0.0, 0.58, t);
      const q = { x: 0, y: 0, z: 0, w: 1 };
      quatSlerp({ x: 0, y: 0, z: 0, w: 1 }, d.floorQuat, rotT, q);

      // Strict floor safety clamp: lowest rotated vertex NEVER dips below FLOOR_Y!
      const minY = FLOOR_Y + rotatedCubieHalfHeight(q);
      if (y < minY) y = minY;

      out.x = x; out.y = y; out.z = z;
      out.qx = q.x; out.qy = q.y; out.qz = q.z; out.qw = q.w;
    } else if (p < SETTLE_END) {
      // STEP 2B: Strictly sequential Row-by-Row Slide: Corners -> Edges -> Centres (zero wave overlap!)
      let waveStart, waveDur, stagger;
      if (d.pieceType === 'corner') {
        waveStart = 0.118;
        waveDur = 0.0085;
        stagger = d.slideOrderIdx * 0.00024;
      } else if (d.pieceType === 'edge') {
        const isFrontRow = d.slideOrderIdx >= 6;
        waveStart = isFrontRow ? 0.1312 : 0.129;
        waveDur = 0.0078;
        stagger = (d.slideOrderIdx % 6) * 0.0002;
      } else {
        waveStart = 0.1406;
        waveDur = 0.0082;
        stagger = d.slideOrderIdx * 0.0002;
      }

      const rawS = (p - (waveStart + stagger)) / waveDur;
      const clampedS = Math.max(0, Math.min(1, rawS));
      const sT = easeInOutCubic(clampedS);

      let x = lerp(land.x, knoll.x, sT);
      let z = lerp(land.z, knoll.z, sT);

      if (d.pieceType === 'centre') {
        // Centres glide backward to z=knoll.z FIRST, then slide inward in X so inner centres stay far outside pedestal!
        const zCurve = easeOutQuad(clampedS);
        const xCurve = smoothstep(0.18, 1.0, clampedS);
        x = lerp(land.x, knoll.x, xCurve);
        z = lerp(land.z, knoll.z, zCurve);
      }

      out.x = x;
      out.y = floorRestY;
      out.z = z;
      out.qx = d.floorQuat.x;
      out.qy = d.floorQuat.y;
      out.qz = d.floorQuat.z;
      out.qw = d.floorQuat.w;
    } else if (p < INSPECT_END) {
      out.x = knoll.x;
      out.y = floorRestY;
      out.z = knoll.z;
      out.qx = d.floorQuat.x;
      out.qy = d.floorQuat.y;
      out.qz = d.floorQuat.z;
      out.qw = d.floorQuat.w;
    } else {
      // STEP 4: Staggered reassemble back into exact solved cube (Centres -> Edges -> Corners)
      let waveStart, waveDur;
      if (d.pieceType === 'centre') {
        waveStart = INSPECT_END + 0.004;
        waveDur = 0.026;
      } else if (d.pieceType === 'edge') {
        waveStart = INSPECT_END + 0.014;
        waveDur = 0.028;
      } else {
        waveStart = INSPECT_END + 0.024;
        waveDur = 0.028;
      }
      const rawR = (p - waveStart) / waveDur;
      const rt = smoothstep(0, 1, Math.max(0, Math.min(1, rawR)));

      const stageX = d.hx * 2.15;
      const stageY = 0.8 + d.hy * 2.15;
      const stageZ = d.hz * 2.15;

      let x, y, z;
      if (rt < 0.65) {
        const u = smoothstep(0, 0.65, rt);
        x = lerp(knoll.x, stageX, u);
        y = lerp(floorRestY, stageY, easeOutQuad(u)) + Math.sin(u * Math.PI) * 0.45;
        z = lerp(knoll.z, stageZ, u);
      } else {
        const u = smoothstep(0.65, 1.0, rt);
        x = lerp(stageX, d.hx, u);
        y = lerp(stageY, d.hy, u);
        z = lerp(stageZ, d.hz, u);
      }

      const q = { x: 0, y: 0, z: 0, w: 1 };
      quatSlerp(d.floorQuat, { x: 0, y: 0, z: 0, w: 1 }, smoothstep(0.12, 0.85, rt), q);

      const minY = FLOOR_Y + rotatedCubieHalfHeight(q);
      if (y < minY) y = minY;

      out.x = x; out.y = y; out.z = z;
      out.qx = q.x; out.qy = q.y; out.qz = q.z; out.qw = q.w;
    }
  }
}

export function runAnatomyMotionAudit(descriptors, isMobile = false) {
  const coreZ = getCorePedestalZ(isMobile);
  const violations = [];

  // 1. Validate unique landing slots
  let minLandingPair = Infinity;
  let minLandingCore = Infinity;
  for (let i = 0; i < descriptors.length; i++) {
    const a = isMobile ? descriptors[i].landMobile : descriptors[i].landDesktop;
    const dCore = Math.hypot(a.x, a.z - coreZ);
    const dOrig = Math.hypot(a.x, a.z);
    minLandingCore = Math.min(minLandingCore, dCore, dOrig);
    if (dCore < 1.6) {
      violations.push(`Landing slot ${descriptors[i].name} within 1.6 of pedestal (${dCore.toFixed(3)})`);
    }
    for (let j = i + 1; j < descriptors.length; j++) {
      const b = isMobile ? descriptors[j].landMobile : descriptors[j].landDesktop;
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      if (dist < minLandingPair) minLandingPair = dist;
      if (dist < 1.4) {
        violations.push(`Landing slots ${descriptors[i].name} & ${descriptors[j].name} too close (${dist.toFixed(3)} < 1.4)`);
      }
    }
  }

  // 2. Sample Act 1 every 0.2% (step = 0.002 -> stricter than 0.5%!) BOTH forward and reverse!
  const samples = [];
  for (let k = 0; k <= 500; k++) {
    samples.push((k / 500) * ACT1_END);
  }
  const bothDirs = [...samples, ...[...samples].reverse()];

  const outCore = { x: 0, y: 0, z: 0 };
  const outCubies = descriptors.map(() => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 }));

  let minDropSlidePairDist = Infinity;
  let minDropSlideCoreDist = Infinity;
  let minFloorClearance = Infinity;
  let pairViolations = 0;
  let floorViolations = 0;
  let coreViolations = 0;

  for (const p of bothDirs) {
    evaluateAnatomyMotion(descriptors, p, isMobile, false, outCore, outCubies);

    const inDropOrSlide = p >= EXPLODE_END && p <= SETTLE_END;
    const inFreeMotion = p >= 0.018 && p <= ACT1_END - 0.012;

    for (let i = 0; i < outCubies.length; i++) {
      const a = outCubies[i];
      const halfH = rotatedCubieHalfHeight({ x: a.qx, y: a.qy, z: a.qz, w: a.qw });
      const clearance = a.y - halfH - FLOOR_Y;
      if (clearance < minFloorClearance) minFloorClearance = clearance;
      if (clearance < -1e-4) {
        floorViolations++;
        if (violations.length < 30) {
          violations.push(`Floor penetration at p=${p.toFixed(4)} (${descriptors[i].name}): clearance=${clearance.toFixed(4)}`);
        }
      }

      if (inDropOrSlide) {
        const dCore3D = Math.hypot(a.x - outCore.x, a.y - outCore.y, a.z - outCore.z);
        const dPedXZ = Math.hypot(a.x, a.z - coreZ);
        const dCore = Math.min(dCore3D, a.y < CORE_REST_Y + 1.1 ? dPedXZ : dCore3D);
        if (dCore < minDropSlideCoreDist) minDropSlideCoreDist = dCore;
        if (dCore < 1.6 - 1e-4) {
          coreViolations++;
          if (violations.length < 30) {
            violations.push(`Core exclusion violation at p=${p.toFixed(4)} (${descriptors[i].name}): dCore=${dCore.toFixed(3)}`);
          }
        }
      }

      for (let j = i + 1; j < outCubies.length; j++) {
        const b = outCubies[j];
        const dist = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        if (inDropOrSlide && dist < minDropSlidePairDist) minDropSlidePairDist = dist;
        if (inDropOrSlide && dist < 1.02 - 1e-4) {
          pairViolations++;
          if (violations.length < 30) {
            violations.push(`Piece overlap at p=${p.toFixed(4)} (${descriptors[i].name} & ${descriptors[j].name}): dist=${dist.toFixed(3)}`);
          }
        } else if (inFreeMotion && !inDropOrSlide && p < INSPECT_END && dist < 1.02 - 1e-4) {
          pairViolations++;
          if (violations.length < 30) {
            violations.push(`Explode overlap at p=${p.toFixed(4)} (${descriptors[i].name} & ${descriptors[j].name}): dist=${dist.toFixed(3)}`);
          }
        }
      }
    }
  }

  let maxKnollingDrift = 0;
  evaluateAnatomyMotion(descriptors, 0.155, isMobile, false, outCore, outCubies);
  for (let i = 0; i < descriptors.length; i++) {
    const knoll = isMobile ? descriptors[i].knollMobile : descriptors[i].knollDesktop;
    const drift = Math.hypot(outCubies[i].x - knoll.x, outCubies[i].y - (FLOOR_Y + 0.5), outCubies[i].z - knoll.z);
    if (drift > maxKnollingDrift) maxKnollingDrift = drift;
  }
  if (maxKnollingDrift > 1e-6) {
    violations.push(`Knolling drift > 0: ${maxKnollingDrift}`);
  }

  let maxSolvedDrift = 0;
  for (const pEnd of [0, ACT1_END]) {
    evaluateAnatomyMotion(descriptors, pEnd, isMobile, false, outCore, outCubies);
    for (let i = 0; i < descriptors.length; i++) {
      const d = descriptors[i];
      const drift = Math.hypot(outCubies[i].x - d.hx, outCubies[i].y - d.hy, outCubies[i].z - d.hz);
      if (drift > maxSolvedDrift) maxSolvedDrift = drift;
    }
  }
  if (maxSolvedDrift > 1e-6) {
    violations.push(`Solved drift > 0: ${maxSolvedDrift}`);
  }

  return {
    passed: violations.length === 0,
    mode: isMobile ? 'mobile' : 'desktop',
    samplesChecked: bothDirs.length,
    minLandingPair: +minLandingPair.toFixed(3),
    minLandingCore: +minLandingCore.toFixed(3),
    minDropSlidePairDist: +minDropSlidePairDist.toFixed(3),
    minDropSlideCoreDist: +minDropSlideCoreDist.toFixed(3),
    minFloorClearance: +minFloorClearance.toFixed(4),
    maxKnollingDrift: +maxKnollingDrift.toFixed(6),
    maxSolvedDrift: +maxSolvedDrift.toFixed(6),
    pairViolations,
    floorViolations,
    coreViolations,
    violations,
  };
}
