const DEFAULT_FACE_THRESHOLD = parseFloat(process.env.FACE_MATCH_THRESHOLD || '0.68');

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
async function verifyEmployeeFace(FaceEmbedding, employeeId, liveEmbedding, threshold = DEFAULT_FACE_THRESHOLD, preloadedRecord = null) {
  if (!Array.isArray(liveEmbedding) || liveEmbedding.length < 128) {
    return { ok: false, status: 400, reason: 'INVALID_EMBEDDING', message: 'Invalid face data.' };
  }

  const record = preloadedRecord !== null
    ? preloadedRecord
    : await FaceEmbedding.findOne({ employee: employeeId, isActive: true });
  if (!record) {
    return {
      ok: false,
      status: 404,
      reason: 'NOT_ENROLLED',
      message: 'Face not registered. Please register your face before punching in.',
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
  const matched = similarity >= threshold;

  if (!matched) {
    return {
      ok: false,
      status: 401,
      reason: 'FACE_MISMATCH',
      message: 'Face does not match your registered profile.',
      similarity,
      threshold,
      distance,
    };
  }

  return { ok: true, similarity, threshold, distance, model: record.model };
}

module.exports = {
  DEFAULT_FACE_THRESHOLD,
  cosineSimilarity,
  euclideanDistance,
  l2Normalize,
  verifyFaceMatch,
  verifyEmployeeFace,
};
