// 時刻つきの移行の名前と、作る道具。架空の SQL だけを使い、本番・staging には当てない。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chooseMigrationFileName, listMigrationFiles, migrationFileName } from '../scripts/migration-names.mjs';
import { convertMigrations } from '../scripts/pg-ddl.mjs';

const at = (iso) => new Date(iso);
const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));

test('時刻の名前は UTC の分までで、同じ分があれば次の分にずらす', () => {
  assert.equal(migrationFileName('location_notes', at('2026-11-24T08:00:30.000Z')), '20261124T0800_location_notes.sql');
  assert.equal(chooseMigrationFileName('notes', at('2026-11-24T08:59:00.000Z'), ['20261124T0859_other.sql']), '20261124T0900_notes.sql');
  assert.throws(() => migrationFileName('Notes', at('2026-11-24T08:00:00.000Z')), /英小文字/);
  assert.throws(() => migrationFileName('1notes', at('2026-11-24T08:00:00.000Z')), /英小文字/);
});

test('いまの migrations/ は、従来の4桁の連番がすべて先に並び、時刻つきがそのあとに時刻の順で続く', () => {
  const names = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql'));
  const legacy = names.filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  const stamped = names.filter((name) => /^\d{8}T\d{4}_[a-z][a-z0-9_]*\.sql$/.test(name)).sort();
  assert.equal(legacy.length + stamped.length, names.length, '連番でも時刻つきでもない名前がある');
  assert.deepEqual(listMigrationFiles(migrationsDir), [...legacy, ...stamped]);
  assert.equal(legacy.at(-1), '0071_production_location_parkings.sql');
  assert.ok(stamped.includes('20261126T2350_compensation_lines.sql'), '報酬の行の移行がある');
});

test('convertMigrations は連番のあとに時刻を読み、until は辞書順で切る', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mig-names-'));
  try {
    writeFileSync(join(dir, '0001_base.sql'), 'CREATE TABLE probe (id INTEGER PRIMARY KEY);\n');
    writeFileSync(join(dir, '20261124T0900_later.sql'), 'CREATE TABLE probe_later (id INTEGER PRIMARY KEY);\n');
    writeFileSync(join(dir, '20261124T0800_extra.sql'), 'CREATE TABLE probe_extra (id INTEGER PRIMARY KEY);\n');
    const all = convertMigrations({ dir, patches: [], appSources: [] });
    assert.deepEqual(all.errors, []);
    assert.deepEqual(all.sections.map((section) => section.file), ['0001_base.sql', '20261124T0800_extra.sql', '20261124T0900_later.sql']);
    const mid = convertMigrations({ dir, patches: [], appSources: [], until: '20261124T0800_extra.sql' });
    assert.deepEqual(mid.sections.map((section) => section.file), ['0001_base.sql', '20261124T0800_extra.sql']);
    const early = convertMigrations({ dir, patches: [], appSources: [], until: '0001_base.sql' });
    assert.deepEqual(early.sections.map((section) => section.file), ['0001_base.sql']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('new-migration.mjs は指定したフォルダに時刻つきのファイルを作り、本番の migrations/ には書かない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'new-mig-'));
  try {
    const script = fileURLToPath(new URL('../scripts/new-migration.mjs', import.meta.url));
    const run = () => spawnSync(process.execPath, [script, 'location_notes', '--dir', dir], { encoding: 'utf8' });
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout.trim(), /\d{8}T\d{4}_location_notes\.sql$/);
    const body = readFileSync(first.stdout.trim(), 'utf8');
    assert.match(body, /^-- /);
    assert.doesNotMatch(body, /\b(CREATE|INSERT|DROP|ALTER)\b/);
    const second = run();
    assert.equal(second.status, 0, second.stderr);
    assert.notEqual(first.stdout.trim(), second.stdout.trim());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
