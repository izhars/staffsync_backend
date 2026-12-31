const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Build Mongo/Supabase $or regex conditions for searching `phone`
 * with or without leading `91` / `+91` / `0` prefixes.
 */
function buildPhoneConditions(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 4) return [];

  const candidates = new Set([digits]);
  if (digits.length > 10 && digits.startsWith('91')) {
    candidates.add(digits.slice(2));
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    candidates.add(digits.slice(1));
  }
  if (digits.length === 10) {
    candidates.add(`91${digits}`);
  }

  return Array.from(candidates).map((c) => ({
    phone: { $regex: escapeRegex(c), $options: 'i' },
  }));
}

module.exports = { buildPhoneConditions, escapeRegex };
