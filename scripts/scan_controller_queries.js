const fs = require('fs');
const path = require('path');

const controllersDir = path.join(__dirname, '..', 'src', 'controllers');
const files = fs.readdirSync(controllersDir).filter(f => f.endsWith('.js'));

const report = {};

for (const file of files) {
  const content = fs.readFileSync(path.join(controllersDir, file), 'utf8');
  const lines = content.split('\n');
  const functions = [];
  let currentFn = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/exports\.([a-zA-Z0-9_]+)\s*=\s*(async\s*)?\(/) || line.match(/const\s+([a-zA-Z0-9_]+)\s*=\s*async\s*\(/);
    if (match) {
      currentFn = match[1];
    }
    if (currentFn && (line.includes('.find(') || line.includes('.findOne(') || line.includes('.findById(') || line.includes('.findByIdAndUpdate(') || line.includes('.findByIdAndDelete(') || line.includes('.aggregate(') || line.includes('.countDocuments('))) {
      functions.push({ fn: currentFn, line: i + 1, query: line.trim() });
    }
  }

  const hasTenantFilter = content.includes('getTenantFilter');
  report[file] = {
    hasTenantFilter,
    queryCount: functions.length,
    queries: functions
  };
}

// Print controllers that do queries without getTenantFilter
console.log('=== CONTROLLERS DOING QUERIES WITHOUT getTenantFilter ===');
for (const [file, info] of Object.entries(report)) {
  if (info.queryCount > 0 && !info.hasTenantFilter) {
    console.log(`\n[${file}] (${info.queryCount} queries):`);
    info.queries.forEach(q => console.log(`  L${q.line} in ${q.fn}: ${q.query.substring(0, 80)}`));
  }
}
