#!/usr/bin/env node
/**
 * Face Recognition Accuracy & Threshold Calibration Test
 *
 * Evaluates:
 *  - Cosine similarity & L2 normalization
 *  - Multi-tenant isolation in verifyEmployeeFace
 *  - GAR, FAR, FRR, TRR across thresholds (0.50..0.85)
 *  - Simulated lighting, glasses, and pose angle perturbations (or real pairs via --json <file>)
 */
const assert = require('assert');
const fs = require('fs');
const {
  DEFAULT_FACE_THRESHOLD,
  cosineSimilarity,
  l2Normalize,
  verifyEmployeeFace,
  evaluateThresholdMetrics,
} = require('../src/utils/faceMatch');

function createRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function randomUnitVector(dim, rng) {
  const vec = new Array(dim);
  for (let i = 0; i < dim; i += 1) {
    // Box-Muller-like symmetric sample
    vec[i] = (rng() - 0.5) * 2 + (rng() - 0.5) * 2;
  }
  return l2Normalize(vec);
}

function addPerturbation(baseVec, noiseScale, rng) {
  const perturbed = baseVec.map((v) => v + (rng() - 0.5) * 2 * noiseScale);
  return l2Normalize(perturbed);
}

async function runTests() {
  const rng = createRng(20261216);
  const dim = 192;

  // 1. Verify L2 normalization and cosine similarity
  const v1 = randomUnitVector(dim, rng);
  const selfSim = cosineSimilarity(v1, v1);
  assert(Math.abs(selfSim - 1.0) < 1e-6, `Expected self-similarity 1.0, got ${selfSim}`);

  // 2. Verify multi-tenant isolation in verifyEmployeeFace
  const fakeModel = {
    lastQuery: null,
    async findOne(query) {
      this.lastQuery = query;
      return null;
    },
  };
  await verifyEmployeeFace(fakeModel, 'emp1', v1, DEFAULT_FACE_THRESHOLD, null, 'orgA');
  assert.strictEqual(fakeModel.lastQuery.organization, 'orgA', 'Query must include organization filter');

  const crossOrgRecord = {
    organization: 'orgB',
    embedding: v1,
    embeddings: [],
    model: 'mobilefacenet',
  };
  const crossTenantRes = await verifyEmployeeFace(
    fakeModel,
    'emp1',
    v1,
    DEFAULT_FACE_THRESHOLD,
    crossOrgRecord,
    'orgA'
  );
  assert.strictEqual(crossTenantRes.ok, false);
  assert.strictEqual(crossTenantRes.reason, 'TENANT_MISMATCH');

  const sameTenantRes = await verifyEmployeeFace(
    fakeModel,
    'emp1',
    v1,
    DEFAULT_FACE_THRESHOLD,
    { ...crossOrgRecord, organization: 'orgA' },
    'orgA'
  );
  assert.strictEqual(sameTenantRes.ok, true);
  assert.strictEqual(sameTenantRes.lowConfidenceWarning, false);

  // 3. Evaluate GAR / FAR / FRR across thresholds
  let pairs = [];
  const jsonIdx = process.argv.indexOf('--json');
  if (jsonIdx !== -1 && process.argv[jsonIdx + 1]) {
    const raw = fs.readFileSync(process.argv[jsonIdx + 1], 'utf8');
    pairs = JSON.parse(raw);
    console.log(`Loaded ${pairs.length} validation pairs from ${process.argv[jsonIdx + 1]}`);
  } else {
    // Generate synthetic 192-D evaluation pairs across conditions
    const identities = Array.from({ length: 30 }, () => randomUnitVector(dim, rng));
    const conditions = [
      { name: 'standard', noise: 0.035 },
      { name: 'low_light', noise: 0.055 },
      { name: 'glasses', noise: 0.05 },
      { name: 'off_angle', noise: 0.06 },
    ];

    for (let i = 0; i < identities.length; i += 1) {
      for (const cond of conditions) {
        pairs.push({
          gallery: identities[i],
          probe: addPerturbation(identities[i], cond.noise, rng),
          isSamePerson: true,
          condition: cond.name,
        });
      }
      // 4 impostor pairs per identity
      for (let k = 1; k <= 4; k += 1) {
        const other = identities[(i + k * 7) % identities.length];
        pairs.push({
          gallery: identities[i],
          probe: other,
          isSamePerson: false,
          condition: 'impostor',
        });
      }
    }
  }

  const evalSummary = evaluateThresholdMetrics(pairs);
  console.log('\n=== MobileFaceNet Threshold Evaluation (192-D Cosine) ===');
  console.log(`Pairs: ${evalSummary.totalPairs} (Genuine: ${evalSummary.genuinePairs}, Impostor: ${evalSummary.impostorPairs})`);
  console.table(evalSummary.results);
  console.log(`Default Threshold: ${DEFAULT_FACE_THRESHOLD} | Recommended Threshold: ${evalSummary.recommendedThreshold}`);

  const atDefault = evalSummary.results.find((r) => r.threshold === DEFAULT_FACE_THRESHOLD);
  assert(atDefault, 'Expected metrics at default threshold');
  assert(atDefault.gar >= 0.95, `Expected GAR >= 0.95 at ${DEFAULT_FACE_THRESHOLD}, got ${atDefault.gar}`);
  assert(atDefault.far <= 0.01, `Expected FAR <= 0.01 at ${DEFAULT_FACE_THRESHOLD}, got ${atDefault.far}`);
  console.log('\nAll face accuracy and tenant isolation checks passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
