// src/lib/supabaseDb.js
// Mongoose-compatible Supabase PostgreSQL adapter.
// Enables all 64 StaffSync models and 52 controllers to run on Supabase Postgres
// tables (`id TEXT PRIMARY KEY, ..., doc JSONB`) when DB_PROVIDER=supabase.

const mongoose = require('mongoose');
const { getSupabaseClient } = require('../config/supabase');

const isPlainObject = (v) =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  !(v instanceof Date) &&
  !(v instanceof RegExp) &&
  !mongoose.isValidObjectId(v) &&
  !(v instanceof mongoose.Types.ObjectId) &&
  !Buffer.isBuffer(v);

const toIdString = (v) => {
  if (v === null || v === undefined) return v;
  if (typeof v === 'string') return v;
  if (v instanceof mongoose.Types.ObjectId) return v.toString();
  if (typeof v === 'object' && v._id !== undefined) return toIdString(v._id);
  if (typeof v.toHexString === 'function') return v.toHexString();
  return String(v);
};

const sanitizeForJson = (val) => {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (val instanceof Date) return val.toISOString();
  if (val instanceof mongoose.Types.ObjectId || (val && typeof val.toHexString === 'function')) {
    return val.toHexString();
  }
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeForJson(item));
  }
  if (typeof val === 'object') {
    if (typeof val.toObject === 'function') {
      return sanitizeForJson(val.toObject({ depopulate: true }));
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined && typeof v !== 'function') {
        out[k] = sanitizeForJson(v);
      }
    }
    return out;
  }
  return val;
};

const getByPath = (obj, pathStr) => {
  if (!obj || !pathStr) return undefined;
  const parts = String(pathStr).split('.');
  let curr = [obj];
  for (const part of parts) {
    const next = [];
    for (const item of curr) {
      if (item === null || item === undefined) continue;
      if (Array.isArray(item)) {
        if (/^\d+$/.test(part)) {
          next.push(item[Number(part)]);
        } else {
          for (const el of item) {
            if (el && typeof el === 'object') next.push(el[part]);
          }
        }
      } else if (typeof item === 'object') {
        next.push(item[part]);
      }
    }
    curr = next;
  }
  if (curr.length === 0) return undefined;
  if (curr.length === 1) return curr[0];
  return curr;
};

const setByPath = (obj, pathStr, value) => {
  const parts = String(pathStr).split('.');
  let curr = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!curr[k] || typeof curr[k] !== 'object') curr[k] = {};
    curr = curr[k];
  }
  curr[parts[parts.length - 1]] = sanitizeForJson(value);
};

const deleteByPath = (obj, pathStr) => {
  const parts = String(pathStr).split('.');
  let curr = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!curr || typeof curr !== 'object') return;
    curr = curr[k];
  }
  if (curr && typeof curr === 'object') {
    delete curr[parts[parts.length - 1]];
  }
};

const normalizeComparable = (v) => {
  if (v === null || v === undefined) return v;
  if (v instanceof Date) return v.getTime();
  if (v instanceof mongoose.Types.ObjectId || (typeof v === 'object' && typeof v.toHexString === 'function')) {
    return v.toHexString();
  }
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) {
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return t;
  }
  return v;
};

const equalsValue = (a, b) => {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (b instanceof RegExp) return b.test(String(a));
  const na = normalizeComparable(a);
  const nb = normalizeComparable(b);
  if (na === nb) return true;
  if (typeof na === 'object' || typeof nb === 'object') return false;
  if (String(na) === String(nb)) return true;
  return false;
};

const matchesCondition = (fieldVal, cond) => {
  if (Array.isArray(fieldVal)) {
    // Check whole array operators first
    if (isPlainObject(cond)) {
      if (cond.$size !== undefined && fieldVal.length !== cond.$size) return false;
      if (cond.$all !== undefined) {
        const allOk = cond.$all.every((reqItem) => {
          if (isPlainObject(reqItem) && reqItem.$elemMatch !== undefined) {
            return fieldVal.some((el) => matchesFilter(el, reqItem.$elemMatch));
          }
          return fieldVal.some((el) => equalsValue(el, reqItem));
        });
        if (!allOk) return false;
      }
      if (cond.$elemMatch !== undefined) {
        const elemOk = fieldVal.some((el) => matchesFilter(el, cond.$elemMatch));
        if (!elemOk) return false;
      }
      const otherKeys = Object.keys(cond).filter((k) => !['$size', '$all', '$elemMatch'].includes(k));
      if (otherKeys.length === 0) return true;
      const subCond = {};
      for (const k of otherKeys) subCond[k] = cond[k];
      if (fieldVal.some((el) => matchesCondition(el, subCond))) return true;
      if (cond.$in && fieldVal.some((el) => cond.$in.some((item) => equalsValue(el, item)))) return true;
      return false;
    }
    return fieldVal.some((el) => equalsValue(el, cond));
  }

  if (cond instanceof RegExp) {
    return fieldVal !== null && fieldVal !== undefined && cond.test(String(fieldVal));
  }

  if (isPlainObject(cond)) {
    const ops = Object.keys(cond).filter((k) => k.startsWith('$'));
    if (ops.length === 0) {
      return equalsValue(fieldVal, cond) || JSON.stringify(fieldVal) === JSON.stringify(sanitizeForJson(cond));
    }

    for (const op of ops) {
      const target = cond[op];
      switch (op) {
        case '$eq':
          if (!equalsValue(fieldVal, target)) return false;
          break;
        case '$ne':
          if (equalsValue(fieldVal, target)) return false;
          break;
        case '$gt':
          if (fieldVal === null || fieldVal === undefined) return false;
          if (!(normalizeComparable(fieldVal) > normalizeComparable(target))) return false;
          break;
        case '$gte':
          if (fieldVal === null || fieldVal === undefined) return false;
          if (!(normalizeComparable(fieldVal) >= normalizeComparable(target))) return false;
          break;
        case '$lt':
          if (fieldVal === null || fieldVal === undefined) return false;
          if (!(normalizeComparable(fieldVal) < normalizeComparable(target))) return false;
          break;
        case '$lte':
          if (fieldVal === null || fieldVal === undefined) return false;
          if (!(normalizeComparable(fieldVal) <= normalizeComparable(target))) return false;
          break;
        case '$in':
          if (!Array.isArray(target) || !target.some((item) => equalsValue(fieldVal, item))) return false;
          break;
        case '$nin':
          if (Array.isArray(target) && target.some((item) => equalsValue(fieldVal, item))) return false;
          break;
        case '$exists': {
          const exists = fieldVal !== undefined;
          if (Boolean(target) !== exists) return false;
          break;
        }
        case '$regex': {
          const flags = cond.$options || '';
          const rx = target instanceof RegExp ? target : new RegExp(target, flags);
          if (fieldVal === null || fieldVal === undefined || !rx.test(String(fieldVal))) return false;
          break;
        }
        case '$options':
          break;
        case '$not':
          if (matchesCondition(fieldVal, target)) return false;
          break;
        default:
          break;
      }
    }
    return true;
  }

  return equalsValue(fieldVal, cond);
};

const matchesFilter = (doc, filter = {}) => {
  if (!filter || Object.keys(filter).length === 0) return true;
  if (!doc || typeof doc !== 'object') return false;

  for (const [key, value] of Object.entries(filter)) {
    if (key === '$and') {
      if (!Array.isArray(value) || !value.every((sub) => matchesFilter(doc, sub))) return false;
    } else if (key === '$or') {
      if (!Array.isArray(value) || !value.some((sub) => matchesFilter(doc, sub))) return false;
    } else if (key === '$nor') {
      if (Array.isArray(value) && value.some((sub) => matchesFilter(doc, sub))) return false;
    } else if (key === '$expr') {
      // Basic $expr support if encountered
      continue;
    } else {
      const actual = getByPath(doc, key);
      if (!matchesCondition(actual, value)) return false;
    }
  }
  return true;
};

const applyUpdate = (originalDoc, update = {}, isInsert = false) => {
  const doc = sanitizeForJson({ ...originalDoc });
  const hasOperators = Object.keys(update).some((k) => k.startsWith('$'));

  if (!hasOperators) {
    for (const [k, v] of Object.entries(update)) {
      if (k.includes('.')) setByPath(doc, k, v);
      else doc[k] = sanitizeForJson(v);
    }
  } else {
    if (isInsert && update.$setOnInsert) {
      for (const [k, v] of Object.entries(update.$setOnInsert)) {
        if (k.includes('.')) setByPath(doc, k, v);
        else doc[k] = sanitizeForJson(v);
      }
    }
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        if (k.includes('.')) setByPath(doc, k, v);
        else doc[k] = sanitizeForJson(v);
      }
    }
    if (update.$unset) {
      for (const k of Object.keys(update.$unset)) {
        if (k.includes('.')) deleteByPath(doc, k);
        else delete doc[k];
      }
    }
    if (update.$inc) {
      for (const [k, delta] of Object.entries(update.$inc)) {
        const cur = Number(getByPath(doc, k)) || 0;
        setByPath(doc, k, cur + Number(delta));
      }
    }
    if (update.$push) {
      for (const [k, val] of Object.entries(update.$push)) {
        let arr = getByPath(doc, k);
        if (!Array.isArray(arr)) arr = [];
        else arr = [...arr];
        if (isPlainObject(val) && Array.isArray(val.$each)) {
          arr.push(...val.$each.map(sanitizeForJson));
          if (typeof val.$slice === 'number') {
            arr = val.$slice < 0 ? arr.slice(val.$slice) : arr.slice(0, val.$slice);
          }
        } else {
          arr.push(sanitizeForJson(val));
        }
        setByPath(doc, k, arr);
      }
    }
    if (update.$addToSet) {
      for (const [k, val] of Object.entries(update.$addToSet)) {
        let arr = getByPath(doc, k);
        if (!Array.isArray(arr)) arr = [];
        else arr = [...arr];
        const items = isPlainObject(val) && Array.isArray(val.$each) ? val.$each : [val];
        for (const item of items) {
          const clean = sanitizeForJson(item);
          if (!arr.some((el) => equalsValue(el, clean))) arr.push(clean);
        }
        setByPath(doc, k, arr);
      }
    }
    if (update.$pull) {
      for (const [k, cond] of Object.entries(update.$pull)) {
        const arr = getByPath(doc, k);
        if (Array.isArray(arr)) {
          const filtered = arr.filter((el) =>
            isPlainObject(cond) ? !matchesFilter(el, cond) : !equalsValue(el, cond)
          );
          setByPath(doc, k, filtered);
        }
      }
    }
    if (update.$pop) {
      for (const [k, dir] of Object.entries(update.$pop)) {
        const arr = getByPath(doc, k);
        if (Array.isArray(arr)) {
          const copy = [...arr];
          if (dir === -1) copy.shift();
          else copy.pop();
          setByPath(doc, k, copy);
        }
      }
    }
  }

  doc.updatedAt = new Date().toISOString();
  return doc;
};

const sortDocs = (docs, sortSpec) => {
  if (!sortSpec || (typeof sortSpec === 'object' && Object.keys(sortSpec).length === 0)) {
    return docs;
  }
  const entries = [];
  if (typeof sortSpec === 'string') {
    for (const part of sortSpec.trim().split(/\s+/)) {
      if (!part) continue;
      if (part.startsWith('-')) entries.push([part.slice(1), -1]);
      else entries.push([part.replace(/^\+/, ''), 1]);
    }
  } else if (typeof sortSpec === 'object') {
    for (const [k, v] of Object.entries(sortSpec)) {
      const dir = v === -1 || v === 'desc' || v === 'descending' ? -1 : 1;
      entries.push([k, dir]);
    }
  }
  if (!entries.length) return docs;

  return [...docs].sort((a, b) => {
    for (const [field, dir] of entries) {
      const va = normalizeComparable(getByPath(a, field));
      const vb = normalizeComparable(getByPath(b, field));
      if (va === vb) continue;
      if (va === undefined || va === null) return 1;
      if (vb === undefined || vb === null) return -1;
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
    }
    return 0;
  });
};

const getHiddenSchemaFields = (schema) => {
  const hidden = [];
  if (!schema || !schema.paths) return hidden;
  for (const [pathName, schemaType] of Object.entries(schema.paths)) {
    if (schemaType?.options?.select === false) {
      hidden.push(pathName);
    }
  }
  return hidden;
};

const applySelect = (doc, selectSpec, schema) => {
  if (!doc || typeof doc !== 'object') return doc;
  const hidden = getHiddenSchemaFields(schema);
  const copy = { ...doc };

  if (!selectSpec) {
    for (const h of hidden) deleteByPath(copy, h);
    return copy;
  }

  let tokens = [];
  if (typeof selectSpec === 'string') {
    tokens = selectSpec.trim().split(/\s+/).filter(Boolean);
  } else if (typeof selectSpec === 'object') {
    for (const [k, v] of Object.entries(selectSpec)) {
      tokens.push(v ? k : `-${k}`);
    }
  }

  const plusOnly = tokens.every((t) => t.startsWith('+') || t.startsWith('-'));
  const explicitPlus = tokens.filter((t) => t.startsWith('+')).map((t) => t.slice(1));
  const explicitMinus = tokens.filter((t) => t.startsWith('-')).map((t) => t.slice(1));
  const inclusive = tokens.filter((t) => !t.startsWith('-') && !t.startsWith('+'));

  if (inclusive.length > 0 && !plusOnly) {
    const out = {};
    if (!explicitMinus.includes('_id') && copy._id !== undefined) {
      out._id = copy._id;
    }
    for (const field of inclusive) {
      const v = getByPath(copy, field);
      if (v !== undefined) setByPath(out, field, v);
    }
    for (const field of explicitPlus) {
      const v = getByPath(copy, field);
      if (v !== undefined) setByPath(out, field, v);
    }
    return out;
  }

  for (const h of hidden) {
    if (!explicitPlus.includes(h)) {
      deleteByPath(copy, h);
    }
  }
  for (const m of explicitMinus) {
    deleteByPath(copy, m);
  }
  return copy;
};

const modelRegistry = new Map();

const extractRowColumns = (schema, plainDoc) => {
  const paths = schema?.paths || {};
  const id = toIdString(plainDoc._id);
  const row = {
    id,
    doc: sanitizeForJson({ ...plainDoc, _id: id }),
    created_at: plainDoc.createdAt ? new Date(plainDoc.createdAt).toISOString() : new Date().toISOString(),
    updated_at: plainDoc.updatedAt ? new Date(plainDoc.updatedAt).toISOString() : new Date().toISOString(),
  };

  if (paths.organization) {
    row.organization = plainDoc.organization ? toIdString(plainDoc.organization) : null;
  }
  if (paths.user) {
    row.user_id = plainDoc.user ? toIdString(plainDoc.user) : null;
  }
  if (paths.employee) {
    row.employee = plainDoc.employee ? toIdString(plainDoc.employee) : null;
  }
  if (paths.email) {
    row.email = plainDoc.email ? String(plainDoc.email) : null;
  }
  if (paths.employeeId) {
    row.employee_id = plainDoc.employeeId ? String(plainDoc.employeeId) : null;
  }
  if (paths.status) {
    row.status = plainDoc.status ? String(plainDoc.status) : null;
  }
  if (paths.isActive) {
    row.is_active = plainDoc.isActive !== undefined ? Boolean(plainDoc.isActive) : true;
  }
  if (paths.date) {
    row.date = plainDoc.date ? new Date(plainDoc.date).toISOString() : null;
  }
  if (paths.companyCode) {
    row.company_code = plainDoc.companyCode ? String(plainDoc.companyCode) : null;
  }
  if (paths.slug) {
    row.slug = plainDoc.slug ? String(plainDoc.slug) : null;
  }

  return row;
};

const missingTableColumns = new Map();

const markMissingColumn = (table, col) => {
  if (!table || !col) return;
  let set = missingTableColumns.get(table);
  if (!set) {
    set = new Set();
    missingTableColumns.set(table, set);
  }
  set.add(col);
};

const extractMissingColumn = (error) => {
  const msg = String(error?.message || '');
  const pgrstMatch = msg.match(/Could not find the '([^']+)' column/i);
  if (pgrstMatch) return pgrstMatch[1];
  const pgColMatch = msg.match(
    /column\s+(?:[a-zA-Z0-9_"]+\.)?"?([a-zA-Z0-9_]+)"?(?:\s+of relation\s+"[^"]+")?\s+does not exist/i
  );
  if (pgColMatch) return pgColMatch[1];
  return null;
};

const stripMissingColumns = (table, payload) => {
  const missing = missingTableColumns.get(table);
  if (!missing || missing.size === 0) return payload;
  const cleanOne = (obj) => {
    const copy = { ...obj };
    for (const col of missing) delete copy[col];
    return copy;
  };
  return Array.isArray(payload) ? payload.map(cleanOne) : cleanOne(payload);
};

const executeWriteWithSchemaFallback = async (table, payload, op) => {
  for (let attempt = 0; attempt < 6; attempt++) {
    const sanitized = stripMissingColumns(table, payload);
    const { error } = await op(sanitized);
    if (!error) return null;
    const missingCol = extractMissingColumn(error);
    if (missingCol && !['id', 'doc', 'created_at', 'updated_at'].includes(missingCol)) {
      markMissingColumn(table, missingCol);
      continue;
    }
    return error;
  }
  return new Error(`Exceeded schema column fallback retries on "${table}"`);
};

const PUSHABLE_DOC_FIELDS = new Set([
  'sessionId',
  'status',
  'email',
  'employeeId',
  'user',
  'employee',
  'role',
  'reportingManager',
  'department',
  'type',
  'category',
]);

const analyzePushableFilters = (table, filter, allowOrgFilter = true) => {
  const ops = [];
  let allPushed = true;

  if (!filter || typeof filter !== 'object' || Object.keys(filter).length === 0) {
    return { ops, allPushed: true };
  }

  for (const [key, val] of Object.entries(filter)) {
    if (key === '_id') {
      if (typeof val === 'string' || val instanceof mongoose.Types.ObjectId) {
        ops.push({ kind: 'eq', col: 'id', val: toIdString(val) });
      } else if (isPlainObject(val) && Array.isArray(val.$in) && val.$in.length > 0) {
        ops.push({ kind: 'in', col: 'id', val: val.$in.map(toIdString) });
      } else {
        allPushed = false;
      }
      continue;
    }

    if (key === 'organization') {
      const canPushOrg =
        allowOrgFilter &&
        !(missingTableColumns.get(table)?.has('organization'));
      if (
        canPushOrg &&
        (typeof val === 'string' || val instanceof mongoose.Types.ObjectId)
      ) {
        ops.push({ kind: 'eq', col: 'organization', val: toIdString(val) });
      } else {
        allPushed = false;
      }
      continue;
    }

    if (PUSHABLE_DOC_FIELDS.has(key)) {
      const col = `doc->>${key}`;
      if (typeof val === 'string' || typeof val === 'number' || val instanceof mongoose.Types.ObjectId) {
        ops.push({ kind: 'eq', col, val: String(toIdString(val)) });
      } else if (isPlainObject(val) && Array.isArray(val.$in) && val.$in.length > 0 && val.$in.every((x) => typeof x === 'string' || typeof x === 'number' || x instanceof mongoose.Types.ObjectId)) {
        ops.push({ kind: 'in', col, val: val.$in.map((x) => String(toIdString(x))) });
      } else {
        allPushed = false;
      }
      continue;
    }

    allPushed = false;
  }

  return { ops, allPushed };
};

const applyPushableOps = (q, ops) => {
  let out = q;
  for (const op of ops) {
    if (op.kind === 'eq') out = out.eq(op.col, op.val);
    else if (op.kind === 'in') out = out.in(op.col, op.val);
  }
  return out;
};

const fetchTableRows = async (table, filter = {}, { allowOrgFilter = true, maxRows = 0 } = {}) => {
  const client = getSupabaseClient();
  const pageSize = maxRows > 0 && maxRows < 1000 ? maxRows : 1000;
  let from = 0;
  const rows = [];

  const { ops } = analyzePushableFilters(table, filter, allowOrgFilter);

  const buildQuery = () =>
    applyPushableOps(client.from(table).select('id, doc, created_at, updated_at'), ops);

  while (true) {
    const end = maxRows > 0 ? Math.min(from + pageSize - 1, maxRows - 1) : from + pageSize - 1;
    const { data, error } = await buildQuery().range(from, end);
    if (error) {
      const missingCol = extractMissingColumn(error);
      if (missingCol && allowOrgFilter && missingCol === 'organization') {
        markMissingColumn(table, missingCol);
        return fetchTableRows(table, filter, { allowOrgFilter: false, maxRows });
      }
      throw new Error(`[SUPABASE DB] Query failed on table "${table}": ${error.message}`);
    }
    if (!data || data.length === 0) break;
    for (const r of data) {
      const doc = r.doc || {};
      if (!doc._id) doc._id = r.id;
      if (!doc.createdAt && r.created_at) doc.createdAt = r.created_at;
      if (!doc.updatedAt && r.updated_at) doc.updatedAt = r.updated_at;
      rows.push(doc);
    }
    if (data.length < pageSize) break;
    if (maxRows > 0 && rows.length >= maxRows) break;
    from += pageSize;
  }

  return rows;
};

const populateDocs = async (docs, populateSpecs, schema, { hydrate = false } = {}) => {
  if (!populateSpecs || !populateSpecs.length || !docs.length) return docs;

  for (const spec of populateSpecs) {
    const pathStr = typeof spec === 'string' ? spec : spec.path;
    const selectFields = typeof spec === 'object' ? spec.select : undefined;
    const nestedPopulate = typeof spec === 'object' ? spec.populate : undefined;
    const explicitModel = typeof spec === 'object' ? spec.model : undefined;
    if (!pathStr) continue;

    // Infer ref model from Mongoose schema
    let refName = explicitModel;
    if (!refName && schema) {
      const sp = schema.path(pathStr);
      refName =
        sp?.options?.ref ||
        sp?.caster?.options?.ref ||
        sp?.$embeddedSchemaType?.options?.ref;
      if (!refName && pathStr.includes('.')) {
        const parts = pathStr.split('.');
        const parentPath = schema.path(parts[0]);
        if (parentPath?.schema) {
          const subSp = parentPath.schema.path(parts.slice(1).join('.'));
          refName = subSp?.options?.ref || subSp?.caster?.options?.ref;
        }
      }
    }
    if (!refName) continue;

    const targetModel = modelRegistry.get(refName);
    if (!targetModel) continue;

    // Collect all referenced IDs across docs
    const ids = new Set();
    const collectIds = (obj, parts) => {
      if (!obj || typeof obj !== 'object') return;
      if (parts.length === 1) {
        const val = obj[parts[0]];
        if (Array.isArray(val)) {
          val.forEach((v) => v && ids.add(toIdString(v)));
        } else if (val) {
          ids.add(toIdString(val));
        }
        return;
      }
      const [head, ...rest] = parts;
      const next = obj[head];
      if (Array.isArray(next)) {
        next.forEach((item) => collectIds(item, rest));
      } else if (next) {
        collectIds(next, rest);
      }
    };

    const parts = pathStr.split('.');
    docs.forEach((d) => collectIds(d, parts));
    if (ids.size === 0) continue;

    let q = targetModel.find({ _id: { $in: Array.from(ids) } });
    if (selectFields) q = q.select(selectFields);
    if (nestedPopulate) q = q.populate(nestedPopulate);
    if (!hydrate) q = q.lean();
    const relatedDocs = await q;
    const map = new Map(relatedDocs.map((rd) => [toIdString(rd._id), rd]));

    const assignPopulated = (obj, p) => {
      if (!obj || typeof obj !== 'object') return;
      if (p.length === 1) {
        const val = obj[p[0]];
        if (Array.isArray(val)) {
          const nextArr = val.map((v) => map.get(toIdString(v)) || v).filter(Boolean);
          if (hydrate && typeof obj.set === 'function') {
            obj.set(pathStr, nextArr, { strict: false });
          } else {
            obj[p[0]] = nextArr;
          }
        } else if (val) {
          const nextVal = map.get(toIdString(val)) || null;
          if (hydrate && typeof obj.set === 'function' && nextVal) {
            obj.set(pathStr, nextVal, { strict: false });
          } else if (!hydrate) {
            obj[p[0]] = nextVal;
          }
        }
        return;
      }
      const [head, ...rest] = p;
      const next = obj[head];
      if (Array.isArray(next)) {
        next.forEach((item) => assignPopulated(item, rest));
      } else if (next) {
        assignPopulated(next, rest);
      }
    };

    docs.forEach((d) => assignPopulated(d, parts));
  }

  return docs;
};

const runPreHooks = async (schema, hookName, doc) => {
  if (!schema?.s?.hooks) return;
  await new Promise((resolve, reject) => {
    schema.s.hooks.execPre(hookName, doc, [], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
};

const evalAggregateExpr = (doc, expr) => {
  if (expr === null || expr === undefined) return expr;
  if (typeof expr === 'string') {
    return expr.startsWith('$') ? getByPath(doc, expr.slice(1)) : expr;
  }
  if (typeof expr === 'number' || typeof expr === 'boolean') return expr;
  if (isPlainObject(expr)) {
    if (expr.$eq) {
      return equalsValue(evalAggregateExpr(doc, expr.$eq[0]), evalAggregateExpr(doc, expr.$eq[1]));
    }
    if (expr.$ne) {
      return !equalsValue(evalAggregateExpr(doc, expr.$ne[0]), evalAggregateExpr(doc, expr.$ne[1]));
    }
    if (expr.$in) {
      const needle = evalAggregateExpr(doc, expr.$in[0]);
      const haystack = evalAggregateExpr(doc, expr.$in[1]);
      return Array.isArray(haystack) && haystack.some((x) => equalsValue(needle, x));
    }
    if (expr.$cond) {
      const [condExpr, thenExpr, elseExpr] = Array.isArray(expr.$cond)
        ? expr.$cond
        : [expr.$cond.if, expr.$cond.then, expr.$cond.else];
      return evalAggregateExpr(doc, condExpr)
        ? evalAggregateExpr(doc, thenExpr)
        : evalAggregateExpr(doc, elseExpr);
    }
    if (expr.$ifNull) {
      const v0 = evalAggregateExpr(doc, expr.$ifNull[0]);
      return v0 !== null && v0 !== undefined ? v0 : evalAggregateExpr(doc, expr.$ifNull[1]);
    }
    if (expr.$size) {
      const arr = evalAggregateExpr(doc, expr.$size);
      return Array.isArray(arr) ? arr.length : 0;
    }
    const out = {};
    for (const [k, v] of Object.entries(expr)) {
      out[k] = evalAggregateExpr(doc, v);
    }
    return out;
  }
  return expr;
};

const buildSelectedFieldsMap = (selectSpec) => {
  if (!selectSpec) return undefined;
  const map = {};
  if (typeof selectSpec === 'string') {
    const tokens = selectSpec.trim().split(/\s+/).filter(Boolean);
    const hasInclusive = tokens.some((t) => !t.startsWith('-') && !t.startsWith('+'));
    for (const t of tokens) {
      if (t.startsWith('-')) {
        map[t.slice(1)] = 0;
      } else if (t.startsWith('+')) {
        // `+field` unhides a schema-hidden field without turning the query into
        // an inclusion-only projection that drops `_id`, `role`, etc.
        if (hasInclusive) map[t.slice(1)] = 1;
      } else {
        map[t] = 1;
      }
    }
    if (hasInclusive && map._id === undefined) map._id = 1;
    return Object.keys(map).length ? map : undefined;
  }
  if (typeof selectSpec === 'object') {
    for (const [k, v] of Object.entries(selectSpec)) {
      map[k] = v ? 1 : 0;
    }
    return Object.keys(map).length ? map : undefined;
  }
  return undefined;
};

function createSupabaseModel(RealModel, modelName, schema) {
  const tableName = RealModel.collection.collectionName;

  const hydrateDocument = (rawDoc, { isNew = false, selectSpec = null } = {}) => {
    if (!rawDoc) return null;
    const clean = sanitizeForJson({ ...rawDoc });
    const selectedMap = buildSelectedFieldsMap(selectSpec);
    const visible = applySelect(clean, selectSpec, schema);

    const hiddenFields = getHiddenSchemaFields(schema);
    let effectiveSelectedMap = selectedMap;
    if (!effectiveSelectedMap) {
      const excludedHidden = hiddenFields.filter((h) => !(h in visible));
      if (excludedHidden.length > 0) {
        effectiveSelectedMap = {};
        for (const h of excludedHidden) {
          effectiveSelectedMap[h] = 0;
        }
      }
    }

    const preservedUnselected = {};
    if (!isNew) {
      for (const k of Object.keys(clean)) {
        if (!(k in visible)) {
          preservedUnselected[k] = clean[k];
        }
      }
    }

    const doc = isNew ? new RealModel(clean) : RealModel.hydrate(visible, effectiveSelectedMap);

    doc.save = async function (options = {}) {
      const now = new Date();
      if (!this._id) this._id = new mongoose.Types.ObjectId();
      if (!this.createdAt) this.createdAt = now;
      this.updatedAt = now;

      if (options?.validateBeforeSave !== false) {
        await this.validate();
      }
      await runPreHooks(schema, 'save', this);

      const plain = sanitizeForJson(this.toObject({ depopulate: true, virtuals: false }));
      if (!isNew) {
        for (const [k, val] of Object.entries(preservedUnselected)) {
          if (!this.isModified(k) && !(k in plain)) {
            plain[k] = val;
          }
        }
      }
      if (!plain._id) plain._id = new mongoose.Types.ObjectId().toString();
      if (!plain.createdAt) plain.createdAt = now.toISOString();
      plain.updatedAt = new Date().toISOString();

      const row = extractRowColumns(schema, plain);
      const client = getSupabaseClient();
      const error = await executeWriteWithSchemaFallback(tableName, row, (sanitized) =>
        client.from(tableName).upsert(sanitized, { onConflict: 'id' })
      );
      if (error) {
        throw new Error(`[SUPABASE DB] Save failed on "${tableName}": ${error.message}`);
      }
      this.isNew = false;
      return this;
    };

    doc.deleteOne = async function () {
      const id = toIdString(this._id);
      const client = getSupabaseClient();
      const { error } = await client.from(tableName).delete().eq('id', id);
      if (error) {
        throw new Error(`[SUPABASE DB] deleteOne failed on "${tableName}": ${error.message}`);
      }
      return { acknowledged: true, deletedCount: 1 };
    };

    doc.populate = async function (spec) {
      const specs = Array.isArray(spec) ? spec : [spec];
      await populateDocs([this], specs, schema, { hydrate: true });
      return this;
    };

    return doc;
  };

  class SupabaseQuery {
    constructor(mode, filter = {}) {
      this._mode = mode; // 'find' | 'findOne'
      this._filter = filter || {};
      this._select = null;
      this._populates = [];
      this._sort = null;
      this._skip = 0;
      this._limit = 0;
      this._lean = false;
    }

    select(spec) {
      this._select = spec;
      return this;
    }

    populate(pathOrSpec, selectFields) {
      if (Array.isArray(pathOrSpec)) {
        pathOrSpec.forEach((p) => this.populate(p));
      } else if (typeof pathOrSpec === 'string') {
        this._populates.push({ path: pathOrSpec, select: selectFields });
      } else if (pathOrSpec && typeof pathOrSpec === 'object') {
        this._populates.push(pathOrSpec);
      }
      return this;
    }

    sort(spec) {
      this._sort = spec;
      return this;
    }

    skip(n) {
      this._skip = Number(n) || 0;
      return this;
    }

    limit(n) {
      this._limit = Number(n) || 0;
      return this;
    }

    lean(opts = true) {
      this._lean = Boolean(opts);
      return this;
    }

    session() {
      return this;
    }

    collation() {
      return this;
    }

    async exec() {
      const { allPushed } = analyzePushableFilters(tableName, this._filter, true);
      let maxRows = 0;
      if (allPushed && !this._sort) {
        if (this._mode === 'findOne') maxRows = (this._skip || 0) + 1;
        else if (this._limit > 0) maxRows = (this._skip || 0) + this._limit;
      }

      const allRows = await fetchTableRows(tableName, this._filter, { maxRows });
      let matched = allRows.filter((d) => matchesFilter(d, this._filter));

      if (this._sort) matched = sortDocs(matched, this._sort);
      if (this._skip > 0) matched = matched.slice(this._skip);
      if (this._mode === 'findOne') {
        matched = matched.slice(0, 1);
      } else if (this._limit > 0) {
        matched = matched.slice(0, this._limit);
      }

      const projected = matched.map((d) => applySelect(d, this._select, schema));

      if (this._lean) {
        if (this._populates.length > 0 && projected.length > 0) {
          await populateDocs(projected, this._populates, schema, { hydrate: false });
        }
        return this._mode === 'findOne' ? projected[0] || null : projected;
      }

      const hydrated = matched.map((d) =>
        hydrateDocument(d, { isNew: false, selectSpec: this._select })
      );
      if (this._populates.length > 0 && hydrated.length > 0) {
        await populateDocs(hydrated, this._populates, schema, { hydrate: true });
      }

      return this._mode === 'findOne' ? hydrated[0] || null : hydrated;
    }

    then(resolve, reject) {
      return this.exec().then(resolve, reject);
    }

    catch(reject) {
      return this.exec().catch(reject);
    }
  }

  function ModelConstructor(data = {}) {
    return hydrateDocument(data, { isNew: true });
  }

  ModelConstructor.modelName = modelName;
  ModelConstructor.schema = schema;
  ModelConstructor.collection = RealModel.collection;

  ModelConstructor.find = (filter = {}) => new SupabaseQuery('find', filter);
  ModelConstructor.findOne = (filter = {}) => new SupabaseQuery('findOne', filter);
  ModelConstructor.findById = (id) => {
    if (!id) return new SupabaseQuery('findOne', { _id: '__none__' });
    return new SupabaseQuery('findOne', { _id: toIdString(id) });
  };

  ModelConstructor.create = async (docsOrDoc) => {
    if (Array.isArray(docsOrDoc)) {
      const created = [];
      for (const item of docsOrDoc) {
        const doc = hydrateDocument(item, { isNew: true });
        await doc.save();
        created.push(doc);
      }
      return created;
    }
    const doc = hydrateDocument(docsOrDoc, { isNew: true });
    await doc.save();
    return doc;
  };

  ModelConstructor.insertMany = async (docs = []) => {
    if (!Array.isArray(docs) || !docs.length) return [];
    const hydrated = [];
    const rows = [];
    for (const item of docs) {
      const doc = hydrateDocument(item, { isNew: true });
      const now = new Date();
      if (!doc._id) doc._id = new mongoose.Types.ObjectId();
      if (!doc.createdAt) doc.createdAt = now;
      doc.updatedAt = now;
      await doc.validate();
      await runPreHooks(schema, 'save', doc);
      const plain = sanitizeForJson(doc.toObject({ depopulate: true, virtuals: false }));
      rows.push(extractRowColumns(schema, plain));
      doc.isNew = false;
      hydrated.push(doc);
    }
    const client = getSupabaseClient();
    const error = await executeWriteWithSchemaFallback(tableName, rows, (sanitized) =>
      client.from(tableName).upsert(sanitized, { onConflict: 'id' })
    );
    if (error) {
      throw new Error(`[SUPABASE DB] insertMany failed on "${tableName}": ${error.message}`);
    }
    return hydrated;
  };

  ModelConstructor.updateOne = async (filter, update, options = {}) => {
    const rows = await fetchTableRows(tableName, filter);
    const target = rows.find((d) => matchesFilter(d, filter));
    if (!target) {
      if (options.upsert) {
        const seed = {};
        for (const [k, v] of Object.entries(filter || {})) {
          if (!k.startsWith('$') && !isPlainObject(v)) seed[k] = v;
        }
        const merged = applyUpdate(seed, update, true);
        const doc = hydrateDocument(merged, { isNew: true });
        await doc.save();
        return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: doc._id };
      }
      return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    }
    const updated = applyUpdate(target, update, false);
    const client = getSupabaseClient();
    const error = await executeWriteWithSchemaFallback(
      tableName,
      extractRowColumns(schema, updated),
      (sanitized) => client.from(tableName).update(sanitized).eq('id', toIdString(updated._id))
    );
    if (error) throw new Error(`[SUPABASE DB] updateOne failed: ${error.message}`);
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  };

  ModelConstructor.updateMany = async (filter, update) => {
    const rows = await fetchTableRows(tableName, filter);
    const targets = rows.filter((d) => matchesFilter(d, filter));
    if (!targets.length) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    const client = getSupabaseClient();
    const updatedRows = targets.map((t) => extractRowColumns(schema, applyUpdate(t, update, false)));
    const error = await executeWriteWithSchemaFallback(tableName, updatedRows, (sanitized) =>
      client.from(tableName).upsert(sanitized, { onConflict: 'id' })
    );
    if (error) throw new Error(`[SUPABASE DB] updateMany failed: ${error.message}`);
    return { acknowledged: true, matchedCount: targets.length, modifiedCount: targets.length };
  };

  ModelConstructor.bulkWrite = async (ops = []) => {
    let matchedCount = 0;
    let modifiedCount = 0;
    let upsertedCount = 0;
    let insertedCount = 0;
    let deletedCount = 0;

    for (const op of ops || []) {
      if (op.updateOne) {
        const { filter, update, upsert } = op.updateOne;
        const r = await ModelConstructor.updateOne(filter || {}, update || {}, { upsert: Boolean(upsert) });
        matchedCount += r.matchedCount || 0;
        modifiedCount += r.modifiedCount || 0;
        upsertedCount += r.upsertedCount || 0;
      } else if (op.updateMany) {
        const { filter, update } = op.updateMany;
        const r = await ModelConstructor.updateMany(filter || {}, update || {});
        matchedCount += r.matchedCount || 0;
        modifiedCount += r.modifiedCount || 0;
      } else if (op.insertOne) {
        await ModelConstructor.create(op.insertOne.document);
        insertedCount += 1;
      } else if (op.deleteOne) {
        const r = await ModelConstructor.deleteOne(op.deleteOne.filter || {});
        deletedCount += r.deletedCount || 0;
      } else if (op.deleteMany) {
        const r = await ModelConstructor.deleteMany(op.deleteMany.filter || {});
        deletedCount += r.deletedCount || 0;
      } else if (op.replaceOne) {
        const { filter, replacement, upsert } = op.replaceOne;
        const r = await ModelConstructor.updateOne(filter || {}, { $set: replacement || {} }, { upsert: Boolean(upsert) });
        matchedCount += r.matchedCount || 0;
        modifiedCount += r.modifiedCount || 0;
        upsertedCount += r.upsertedCount || 0;
      }
    }

    return {
      acknowledged: true,
      matchedCount,
      modifiedCount,
      upsertedCount,
      insertedCount,
      deletedCount,
    };
  };

  ModelConstructor.findOneAndUpdate = async (filter, update, options = {}) => {
    const rows = await fetchTableRows(tableName, filter);
    const target = rows.find((d) => matchesFilter(d, filter));
    if (!target) {
      if (options.upsert) {
        const seed = {};
        for (const [k, v] of Object.entries(filter || {})) {
          if (!k.startsWith('$') && !isPlainObject(v)) seed[k] = v;
        }
        const merged = applyUpdate(seed, update, true);
        const doc = hydrateDocument(merged, { isNew: true });
        await doc.save();
        return options.lean ? sanitizeForJson(doc.toObject()) : doc;
      }
      return null;
    }
    const updated = applyUpdate(target, update, false);
    const client = getSupabaseClient();
    const error = await executeWriteWithSchemaFallback(
      tableName,
      extractRowColumns(schema, updated),
      (sanitized) => client.from(tableName).update(sanitized).eq('id', toIdString(updated._id))
    );
    if (error) throw new Error(`[SUPABASE DB] findOneAndUpdate failed: ${error.message}`);
    const resultDoc = options.new || options.returnDocument === 'after' ? updated : target;
    return options.lean ? applySelect(resultDoc, null, schema) : hydrateDocument(resultDoc, { isNew: false });
  };

  ModelConstructor.findByIdAndUpdate = async (id, update, options = {}) => {
    if (!id) return null;
    return ModelConstructor.findOneAndUpdate({ _id: toIdString(id) }, update, options);
  };

  ModelConstructor.deleteOne = async (filter) => {
    const rows = await fetchTableRows(tableName, filter);
    const target = rows.find((d) => matchesFilter(d, filter));
    if (!target) return { acknowledged: true, deletedCount: 0 };
    const client = getSupabaseClient();
    const { error } = await client.from(tableName).delete().eq('id', toIdString(target._id));
    if (error) throw new Error(`[SUPABASE DB] deleteOne failed: ${error.message}`);
    return { acknowledged: true, deletedCount: 1 };
  };

  ModelConstructor.deleteMany = async (filter = {}) => {
    const rows = await fetchTableRows(tableName, filter);
    const targets = rows.filter((d) => matchesFilter(d, filter));
    if (!targets.length) return { acknowledged: true, deletedCount: 0 };
    const client = getSupabaseClient();
    const ids = targets.map((t) => toIdString(t._id));
    const { error } = await client.from(tableName).delete().in('id', ids);
    if (error) throw new Error(`[SUPABASE DB] deleteMany failed: ${error.message}`);
    return { acknowledged: true, deletedCount: ids.length };
  };

  ModelConstructor.findOneAndDelete = async (filter, options = {}) => {
    const rows = await fetchTableRows(tableName, filter);
    const target = rows.find((d) => matchesFilter(d, filter));
    if (!target) return null;
    const client = getSupabaseClient();
    const { error } = await client.from(tableName).delete().eq('id', toIdString(target._id));
    if (error) throw new Error(`[SUPABASE DB] findOneAndDelete failed: ${error.message}`);
    return options.lean ? applySelect(target, null, schema) : hydrateDocument(target, { isNew: false });
  };

  ModelConstructor.findByIdAndDelete = async (id, options = {}) => {
    if (!id) return null;
    return ModelConstructor.findOneAndDelete({ _id: toIdString(id) }, options);
  };

  ModelConstructor.countDocuments = async (filter = {}) => {
    const { ops, allPushed } = analyzePushableFilters(tableName, filter, true);
    if (allPushed) {
      const client = getSupabaseClient();
      const q = applyPushableOps(
        client.from(tableName).select('id', { count: 'exact', head: true }),
        ops
      );
      const { count, error } = await q;
      if (!error) return count || 0;
    }
    const rows = await fetchTableRows(tableName, filter);
    return rows.filter((d) => matchesFilter(d, filter)).length;
  };

  ModelConstructor.estimatedDocumentCount = async () => {
    const client = getSupabaseClient();
    const { count, error } = await client.from(tableName).select('id', { count: 'exact' }).limit(1);
    if (error) throw new Error(`[SUPABASE DB] count failed: ${error.message}`);
    return count || 0;
  };

  ModelConstructor.exists = async (filter = {}) => {
    const rows = await fetchTableRows(tableName, filter);
    const match = rows.find((d) => matchesFilter(d, filter));
    return match ? { _id: match._id } : null;
  };

  ModelConstructor.distinct = async (field, filter = {}) => {
    const rows = await fetchTableRows(tableName, filter);
    const matched = rows.filter((d) => matchesFilter(d, filter));
    const set = new Set();
    for (const d of matched) {
      const v = getByPath(d, field);
      if (Array.isArray(v)) v.forEach((x) => x !== undefined && set.add(x));
      else if (v !== undefined) set.add(v);
    }
    return Array.from(set);
  };

  ModelConstructor.aggregate = async (pipeline = []) => {
    const initialMatch = pipeline[0]?.$match || {};
    let docs = await fetchTableRows(tableName, initialMatch);

    for (const stage of pipeline) {
      if (stage.$match) {
        docs = docs.filter((d) => matchesFilter(d, stage.$match));
      } else if (stage.$unwind) {
        const cfg = typeof stage.$unwind === 'string' ? { path: stage.$unwind } : stage.$unwind;
        const pathKey = cfg.path.replace(/^\$/, '');
        const nextDocs = [];
        for (const d of docs) {
          const arr = getByPath(d, pathKey);
          if (Array.isArray(arr) && arr.length > 0) {
            for (const item of arr) {
              const copy = sanitizeForJson(d);
              setByPath(copy, pathKey, item);
              nextDocs.push(copy);
            }
          } else if (cfg.preserveNullAndEmptyArrays) {
            const copy = sanitizeForJson(d);
            setByPath(copy, pathKey, null);
            nextDocs.push(copy);
          }
        }
        docs = nextDocs;
      } else if (stage.$lookup) {
        const { from, localField, foreignField, as } = stage.$lookup;
        let foreignDocs = [];
        const foreignModel = Array.from(modelRegistry.values()).find(
          (m) => m.collection.collectionName === from
        );
        if (foreignModel) {
          foreignDocs = await fetchTableRows(from, {});
        }
        docs = docs.map((d) => {
          const lv = getByPath(d, localField);
          const matches = foreignDocs.filter((fd) => equalsValue(getByPath(fd, foreignField), lv));
          return { ...d, [as]: matches };
        });
      } else if (stage.$addFields || stage.$set) {
        const fieldsSpec = stage.$addFields || stage.$set;
        docs = docs.map((d) => {
          const copy = { ...d };
          for (const [k, expr] of Object.entries(fieldsSpec)) {
            setByPath(copy, k, evalAggregateExpr(copy, expr));
          }
          return copy;
        });
      } else if (stage.$group) {
        const groups = new Map();
        const idExpr = stage.$group._id;
        for (const d of docs) {
          const groupKeyVal = idExpr === null ? null : evalAggregateExpr(d, idExpr);
          const keyStr = JSON.stringify(groupKeyVal);
          if (!groups.has(keyStr)) {
            const seed = { _id: groupKeyVal };
            for (const [accKey, accSpec] of Object.entries(stage.$group)) {
              if (accKey === '_id') continue;
              if (accSpec.$sum !== undefined) seed[accKey] = 0;
              else if (accSpec.$avg !== undefined) seed[accKey] = { sum: 0, count: 0 };
              else if (accSpec.$push !== undefined || accSpec.$addToSet !== undefined) seed[accKey] = [];
              else seed[accKey] = undefined;
            }
            groups.set(keyStr, seed);
          }
          const grp = groups.get(keyStr);
          for (const [accKey, accSpec] of Object.entries(stage.$group)) {
            if (accKey === '_id') continue;
            if (accSpec.$sum !== undefined) {
              const inc = typeof accSpec.$sum === 'number' ? accSpec.$sum : Number(evalAggregateExpr(d, accSpec.$sum)) || 0;
              grp[accKey] += inc;
            } else if (accSpec.$avg !== undefined) {
              const v = Number(evalAggregateExpr(d, accSpec.$avg));
              if (!Number.isNaN(v)) {
                grp[accKey].sum += v;
                grp[accKey].count += 1;
              }
            } else if (accSpec.$min !== undefined) {
              const v = evalAggregateExpr(d, accSpec.$min);
              if (grp[accKey] === undefined || v < grp[accKey]) grp[accKey] = v;
            } else if (accSpec.$max !== undefined) {
              const v = evalAggregateExpr(d, accSpec.$max);
              if (grp[accKey] === undefined || v > grp[accKey]) grp[accKey] = v;
            } else if (accSpec.$first !== undefined && grp[accKey] === undefined) {
              grp[accKey] = evalAggregateExpr(d, accSpec.$first);
            } else if (accSpec.$last !== undefined) {
              grp[accKey] = evalAggregateExpr(d, accSpec.$last);
            } else if (accSpec.$push !== undefined) {
              grp[accKey].push(evalAggregateExpr(d, accSpec.$push));
            } else if (accSpec.$addToSet !== undefined) {
              const v = evalAggregateExpr(d, accSpec.$addToSet);
              if (!grp[accKey].some((x) => equalsValue(x, v))) grp[accKey].push(v);
            }
          }
        }
        docs = Array.from(groups.values()).map((g) => {
          for (const [k, accSpec] of Object.entries(stage.$group)) {
            if (k !== '_id' && accSpec.$avg !== undefined) {
              g[k] = g[k].count > 0 ? g[k].sum / g[k].count : 0;
            }
          }
          return g;
        });
      } else if (stage.$project) {
        docs = docs.map((d) => {
          const out = {};
          const spec = stage.$project;
          if (spec._id !== 0 && d._id !== undefined) out._id = d._id;
          for (const [k, v] of Object.entries(spec)) {
            if (v === 0) {
              delete out[k];
            } else if (v === 1) {
              const val = getByPath(d, k);
              if (val !== undefined) setByPath(out, k, val);
            } else {
              setByPath(out, k, evalAggregateExpr(d, v));
            }
          }
          return out;
        });
      } else if (stage.$sort) {
        docs = sortDocs(docs, stage.$sort);
      } else if (stage.$skip) {
        docs = docs.slice(stage.$skip);
      } else if (stage.$limit) {
        docs = docs.slice(0, stage.$limit);
      } else if (stage.$count) {
        docs = [{ [stage.$count]: docs.length }];
      }
    }

    return docs;
  };

  ModelConstructor.startSession = async () => createNoopSession();

  if (schema?.statics) {
    for (const [staticName, fn] of Object.entries(schema.statics)) {
      ModelConstructor[staticName] = fn.bind(ModelConstructor);
    }
  }

  modelRegistry.set(modelName, ModelConstructor);
  return ModelConstructor;
}

const createNoopSession = () => {
  const session = {
    startTransaction: () => {},
    commitTransaction: async () => {},
    abortTransaction: async () => {},
    endSession: async () => {},
    withTransaction: async (fn) => fn(session),
  };
  return session;
};

let patched = false;

function patchMongooseForSupabase() {
  if (patched) return;
  patched = true;

  mongoose.startSession = async () => createNoopSession();
  if (mongoose.connection) {
    mongoose.connection.startSession = async () => createNoopSession();
  }

  const origModel = mongoose.model.bind(mongoose);
  mongoose.model = function (name, schema, collection, options) {
    if (!schema) {
      if (modelRegistry.has(name)) return modelRegistry.get(name);
      return origModel(name);
    }
    const real = origModel(name, schema, collection, options);
    return createSupabaseModel(real, name, schema);
  };
}

module.exports = {
  patchMongooseForSupabase,
  createSupabaseModel,
  modelRegistry,
};
