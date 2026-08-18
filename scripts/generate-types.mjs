/**
 * Generates lib/types/database.ts from supabase/migrations/*.sql.
 *
 * The Phase 2 brief is explicit that the frontend's types must be derived from
 * the actual migrations rather than retyped from prose, so that Phase 3's swap
 * to real Supabase calls is a drop-in match. This parser reads the same files
 * that were applied to the project and emits enums and row types from them.
 *
 * Run: node scripts/generate-types.mjs
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations');
const OUT = path.join(ROOT, 'lib', 'types', 'database.ts');

const sql = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(path.join(MIGRATIONS, f), 'utf8'))
  .join('\n');

// --- enums -----------------------------------------------------------------
const enums = new Map();
const enumRe = /create\s+type\s+public\.(\w+)\s+as\s+enum\s*\(([\s\S]*?)\)\s*;/gi;
for (const m of sql.matchAll(enumRe)) {
  const values = [...m[2].matchAll(/'([^']+)'/g)].map((v) => v[1]);
  enums.set(m[1], values);
}

const KNOWN_TYPES = new Set([
  'uuid', 'text', 'date', 'time', 'timestamptz', 'timestamp', 'integer', 'int', 'int4',
  'smallint', 'bigint', 'numeric', 'real', 'boolean', 'bool', 'jsonb', 'json',
]);

const isKnownType = (raw) => {
  const t = raw.toLowerCase().replace(/\s*\(.*\)$/, '').trim();
  return KNOWN_TYPES.has(t) || t.startsWith('public.');
};

// --- tables ----------------------------------------------------------------
// Only the first CREATE TABLE for a given name is used; later migrations in
// this project alter behaviour through functions, not through column changes.
const tables = new Map();
const tableRe = /create\s+table\s+if\s+not\s+exists\s+public\.(\w+)\s*\(([\s\S]*?)\n\);/gi;
for (const m of sql.matchAll(tableRe)) {
  const name = m[1];
  if (tables.has(name)) continue;
  const columns = [];
  // Split on newlines rather than commas: several columns carry inline CHECK
  // constraints that contain commas of their own.
  for (const raw of m[2].split('\n')) {
    const line = raw.trim().replace(/,$/, '');
    if (!line || line.startsWith('--')) continue;
    // Skip constraint declarations and, critically, their continuation lines:
    // a multi-line CHECK wraps onto lines beginning `or (`, `and (` or `)`,
    // which otherwise parse as a column called "or" or "and".
    if (/^(constraint|primary\s+key|unique|check|foreign\s+key|exclude|or\b|and\b|\)|references)/i.test(line)) continue;
    const col = line.match(/^(\w+)\s+([\w.]+(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?)/);
    if (!col) continue;
    const [, colName, colType] = col;
    // A column's type must be one we recognise; anything else is a fragment of
    // some larger expression that happened to start with a bare word.
    if (!isKnownType(colType)) continue;
    columns.push({
      name: colName,
      type: colType.trim(),
      nullable: !/not\s+null/i.test(line) && !/primary\s+key/i.test(line),
    });
  }
  if (columns.length) tables.set(name, columns);
}

// --- type mapping ----------------------------------------------------------
const tsType = (pgType) => {
  const t = pgType.toLowerCase().replace(/\s*\(.*\)$/, '');
  if (t.startsWith('public.')) {
    const enumName = t.slice('public.'.length);
    if (enums.has(enumName)) return pascal(enumName);
  }
  if (['uuid', 'text', 'date', 'time', 'timestamptz', 'timestamp'].includes(t)) return 'string';
  if (['integer', 'int', 'int4', 'smallint', 'bigint', 'numeric', 'real'].includes(t)) return 'number';
  if (['boolean', 'bool'].includes(t)) return 'boolean';
  if (t === 'jsonb' || t === 'json') return 'Json';
  return 'string';
};

const pascal = (s) => s.replace(/(^|_)([a-z])/g, (_, __, c) => c.toUpperCase());

// --- emit ------------------------------------------------------------------
const lines = [];
lines.push('/* eslint-disable */');
lines.push('// ---------------------------------------------------------------------------');
lines.push('// GENERATED FILE — do not edit by hand.');
lines.push('//');
lines.push('// Produced by `node scripts/generate-types.mjs` from supabase/migrations/*.sql,');
lines.push('// so these enums and row shapes are the ones the database actually has. When');
lines.push('// Phase 3 swaps the fixture data layer for real Supabase calls, the types on');
lines.push('// both sides already agree.');
lines.push('// ---------------------------------------------------------------------------');
lines.push('');
lines.push('export type Json = string | number | boolean | null | { [k: string]: Json } | Json[];');
lines.push('');

for (const [name, values] of [...enums].sort()) {
  const T = pascal(name);
  lines.push(`export const ${T}Values = [${values.map((v) => `'${v}'`).join(', ')}] as const;`);
  lines.push(`export type ${T} = (typeof ${T}Values)[number];`);
  lines.push('');
}

for (const [name, columns] of [...tables].sort()) {
  lines.push(`export interface ${pascal(name)}Row {`);
  for (const c of columns) {
    lines.push(`  ${c.name}: ${tsType(c.type)}${c.nullable ? ' | null' : ''};`);
  }
  lines.push('}');
  lines.push('');
}

lines.push(`export const TABLE_NAMES = [${[...tables.keys()].sort().map((t) => `'${t}'`).join(', ')}] as const;`);
lines.push('export type TableName = (typeof TABLE_NAMES)[number];');
lines.push('');

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, lines.join('\n'));

console.log(`generated ${OUT}`);
console.log(`  enums:  ${enums.size}`);
console.log(`  tables: ${tables.size}`);
