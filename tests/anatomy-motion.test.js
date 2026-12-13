import { createAnatomyDescriptors, runAnatomyMotionAudit } from '../js/anatomy-motion.js';

// Build canonical 26 cubie home positions (-1, 0, 1 excluding (0,0,0))
const specs = [];
for (let x = -1; x <= 1; x++) {
  for (let y = -1; y <= 1; y++) {
    for (let z = -1; z <= 1; z++) {
      if (x === 0 && y === 0 && z === 0) continue;
      specs.push({ name: `Cubie_${x}_${y}_${z}`, hx: x, hy: y, hz: z });
    }
  }
}

const descriptors = createAnatomyDescriptors(specs);

let allPassed = true;
for (const isMobile of [false, true]) {
  const report = runAnatomyMotionAudit(descriptors, isMobile);
  console.log(`\n=== ANATOMY MOTION AUDIT (${report.mode.toUpperCase()}) ===`);
  console.log(`Samples checked (forward + reverse every 0.2%): ${report.samplesChecked}`);
  console.log(`Min landing slot pair dist : ${report.minLandingPair} (req >= 1.400)`);
  console.log(`Min landing core clearance : ${report.minLandingCore} (req >= 1.600)`);
  console.log(`Min drop/slide pair dist   : ${report.minDropSlidePairDist} (req >= 1.020)`);
  console.log(`Min drop/slide core dist   : ${report.minDropSlideCoreDist} (req >= 1.600)`);
  console.log(`Min floor clearance        : ${report.minFloorClearance} (req >= 0.0000)`);
  console.log(`Max knolling drift         : ${report.maxKnollingDrift} (req === 0)`);
  console.log(`Max solved drift           : ${report.maxSolvedDrift} (req === 0)`);
  console.log(`Violations                 : pair=${report.pairViolations}, floor=${report.floorViolations}, core=${report.coreViolations}`);
  if (!report.passed) {
    allPassed = false;
    console.error('FIRST VIOLATIONS:');
    report.violations.slice(0, 15).forEach((v) => console.error('  -', v));
  } else {
    console.log('STATUS: PASS (0 violations!)');
  }
}

process.exit(allPassed ? 0 : 1);
