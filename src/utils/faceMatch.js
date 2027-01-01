const crypto = require('crypto');
const DEFAULT_FACE_THRESHOLD = parseFloat(process.env.FACE_MATCH_THRESHOLD || '0.68');
const recentEmbeddingCache = new Map(); // employeeId -> [{ hash, ts }]
const EMBEDDING_REPLAY_TTL_MS = 24 * 60 * 60 * 1000;

function computeEmbeddingHash(vec) {
  const canonical = vec.map((n) => Number(n).toFixed(6)).join(',');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function isReplayedEmbedding(employeeId, hash) {
  const key = String(employeeId);
  const now = Date.now();
  const list = (recentEmbeddingCache.get(key) || []).filter(
    (item) => now - item.ts < EMBEDDING_REPLAY_TTL_MS
  );
  const seen = list.some((item) => item.hash === hash);
  recentEmbeddingCache.set(key, list);
  return seen;
}

function rememberEmbeddingHash(employeeId, hash) {
  const key = String(employeeId);
  const now = Date.now();
  const list = (recentEmbeddingCache.get(key) || []).filter(
    (item) => now - item.ts < EMBEDDING_REPLAY_TTL_MS
  );
  list.push({ hash, ts: now });
  recentEmbeddingCache.set(key, list.slice(-10));
}

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) {
    throw new Error('Vectors must be non-null and same length');
  }

  let dot = 0;
  let magA = 0;
  let magB = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }

  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

/**
 * Euclidean distance (lower = more similar).
 */
function euclideanDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += (a[i] - b[i]) ** 2;
  }
  return Math.sqrt(sum);
}

/**
 * L2 normalize a vector (critical for consistent cosine scoring).
 */
function l2Normalize(vec) {
  if (!Array.isArray(vec)) return vec;
  const mag = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  if (mag === 0) return vec;
  return vec.map((v) => v / mag);
}

/**
 * Face match with a calibrated threshold.
 * Threshold guidance for MobileFaceNet cosine similarity:
 *   0.60 → Lenient (dim lighting / angled)
 *   0.68 → Balanced & Recommended (high security, minimal false rejections)
 *   0.75+ → Strict (high false rejections in varying daylight/indoor lighting)
 */
function verifyFaceMatch(liveEmbedding, storedEmbedding, threshold = DEFAULT_FACE_THRESHOLD) {
  const liveNorm = l2Normalize(liveEmbedding);
  const storedNorm = l2Normalize(storedEmbedding);

  const similarity = cosineSimilarity(liveNorm, storedNorm);
  const distance = euclideanDistance(liveNorm, storedNorm);

  return {
    matched: similarity >= threshold,
    similarity: parseFloat(similarity.toFixed(4)),
    distance: parseFloat(distance.toFixed(4)),
    threshold,
  };
}

/**
 * Verifies employee face against active biometric profile.
 * Supports multi-sample gallery: compares against primary embedding AND
 * all enrolled gallery templates, taking the maximum similarity score.
 */
async function verifyEmployeeFace(
  FaceEmbedding,
  employeeId,
  liveEmbedding,
  threshold = DEFAULT_FACE_THRESHOLD,
  preloadedRecord = null,
  organization = null
) {
  if (!Array.isArray(liveEmbedding) || liveEmbedding.length < 128) {
    return { ok: false, status: 400, reason: 'INVALID_EMBEDDING', message: 'Invalid face data.' };
  }

  const embeddingHash = computeEmbeddingHash(liveEmbedding);
  if (isReplayedEmbedding(employeeId, embeddingHash)) {
    return {
      ok: false,
      status: 401,
      reason: 'FACE_REPLAY_DETECTED',
      message: 'Duplicate face capture detected. Please capture a fresh live photo.',
    };
  }

  const record = preloadedRecord !== null
    ? preloadedRecord
    : await FaceEmbedding.findOne({
      employee: employeeId,
      isActive: true,
      ...(organization ? { organization } : {}),
    });
  if (!record) {
    return {
      ok: false,
      status: 404,
      reason: 'NOT_ENROLLED',
      message: 'Face not registered. Please register your face before punching in.',
    };
  }

  if (organization && record.organization && String(record.organization) !== String(organization)) {
    return {
      ok: false,
      status: 403,
      reason: 'TENANT_MISMATCH',
      message: 'Face template does not belong to this organization.',
    };
  }

  const liveNorm = l2Normalize(liveEmbedding);
  const primaryNorm = l2Normalize(record.embedding);

  let bestSimilarity = cosineSimilarity(liveNorm, primaryNorm);
  let bestDistance = euclideanDistance(liveNorm, primaryNorm);

  // If multi-sample gallery exists, compare against all registered templates and take best match
  if (Array.isArray(record.embeddings) && record.embeddings.length > 0) {
    for (const storedVec of record.embeddings) {
      if (Array.isArray(storedVec) && storedVec.length >= 128) {
        const storedNorm = l2Normalize(storedVec);
        const sim = cosineSimilarity(liveNorm, storedNorm);
        if (sim > bestSimilarity) {
          bestSimilarity = sim;
          bestDistance = euclideanDistance(liveNorm, storedNorm);
        }
      }
    }
  }

  const similarity = parseFloat(bestSimilarity.toFixed(4));
  const distance = parseFloat(bestDistance.toFixed(4));
  const margin = parseFloat((similarity - threshold).toFixed(4));
  const lowConfidenceWarning = similarity < threshold + 0.05;
  const matched = similarity >= threshold;

  if (bestSimilarity >= 0.9999) {
    return {
      ok: false,
      status: 401,
      reason: 'FACE_REPLAY_DETECTED',
      message: 'Invalid static face template detected. Please capture a live photo.',
      similarity,
      threshold,
    };
  }

  if (!matched) {
    return {
      ok: false,
      status: 401,
      reason: 'FACE_MISMATCH',
      message: 'Face does not match your registered profile.',
      similarity,
      threshold,
      distance,
      margin,
    };
  }

  rememberEmbeddingHash(employeeId, embeddingHash);

  return {
    ok: true,
    similarity,
    threshold,
    distance,
    margin,
    lowConfidenceWarning,
    model: record.model,
  };
}

/**
 * Evaluate GAR, FAR, FRR, TAR, and TRR across candidate similarity thresholds
 * for genuine and impostor embedding pairs.
 *
 * @param {Array<{probe: number[], gallery: number[], isSamePerson: boolean, condition?: string}>} pairs
 * @param {number[]} thresholds
 */
function evaluateThresholdMetrics(
  pairs,
  thresholds = [0.50, 0.55, 0.60, 0.65, 0.68, 0.70, 0.72, 0.75, 0.80, 0.85]
) {
  if (!Array.isArray(pairs) || pairs.length === 0) {
    return { totalPairs: 0, genuinePairs: 0, impostorPairs: 0, results: [], recommendedThreshold: DEFAULT_FACE_THRESHOLD };
  }

  const scored = pairs.map((p) => {
    const sim = cosineSimilarity(l2Normalize(p.probe), l2Normalize(p.gallery));
    return {
      similarity: parseFloat(sim.toFixed(4)),
      isSamePerson: Boolean(p.isSamePerson),
      condition: p.condition || 'standard',
    };
  });

  const genuinePairs = scored.filter((s) => s.isSamePerson).length;
  const impostorPairs = scored.filter((s) => !s.isSamePerson).length;

  const results = thresholds.map((threshold) => {
    let tp = 0; // genuine accepted
    let fn = 0; // genuine rejected
    let fp = 0; // impostor accepted
    let tn = 0; // impostor rejected

    for (const s of scored) {
      const accepted = s.similarity >= threshold;
      if (s.isSamePerson) {
        if (accepted) tp += 1;
        else fn += 1;
      } else {
        if (accepted) fp += 1;
        else tn += 1;
      }
    }

    const gar = genuinePairs > 0 ? parseFloat((tp / genuinePairs).toFixed(4)) : null;
    const frr = genuinePairs > 0 ? parseFloat((fn / genuinePairs).toFixed(4)) : null;
    const far = impostorPairs > 0 ? parseFloat((fp / impostorPairs).toFixed(4)) : null;
    const trr = impostorPairs > 0 ? parseFloat((tn / impostorPairs).toFixed(4)) : null;
    const accuracy = parseFloat(((tp + tn) / scored.length).toFixed(4));

    return { threshold, tp, fn, fp, tn, gar, frr, far, trr, accuracy };
  });

  // Pick threshold minimizing (FAR + FRR) with tie-breaker favoring lower FAR
  let best = results[0];
  for (const r of results) {
    const bestErr = (best.far ?? 0) + (best.frr ?? 0);
    const curErr = (r.far ?? 0) + (r.frr ?? 0);
    if (curErr < bestErr || (curErr === bestErr && (r.far ?? 0) < (best.far ?? 0))) {
      best = r;
    }
  }

  return {
    totalPairs: scored.length,
    genuinePairs,
    impostorPairs,
    results,
    recommendedThreshold: best ? best.threshold : DEFAULT_FACE_THRESHOLD,
  };
}

module.exports = {
  DEFAULT_FACE_THRESHOLD,
  cosineSimilarity,
  euclideanDistance,
  l2Normalize,
  verifyFaceMatch,
  verifyEmployeeFace,
  evaluateThresholdMetrics,
};
