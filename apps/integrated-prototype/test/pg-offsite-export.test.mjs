// core の scripts/ops/pg-offsite-export.mjs（staging の PostgreSQL の Cloudflare の外の写し。runbooks/08）の試験。
// 架空の小さなスキーマ（pg-export-fixture.mjs）を PGlite か手元の PostgreSQL に作り、道具の CLI の入口でフォルダへ書き出し、
// 同じフォルダを pg-restore.mjs の照合（--verify-only）と空の PG への戻しでそのまま読めることを確かめる。外部へ接続しない。
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {exportFixture, exportSchema} from './pg-export-fixture.mjs';
import {sha256} from '../src/data-platform/pg-export-store.mjs';
import {offsiteExportCli} from '../../../scripts/ops/pg-offsite-export.mjs';
import {restoreCli} from '../../../scripts/ops/pg-restore.mjs';

const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-offsite-fictional-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
};
// 道具は pg の Client を new して connect する。試験では架空の DB に開いた接続へ query を渡す口にする（end では閉じない。閉じるのは fixture）
const clientOf = connection => () => class {
  on() { /* 架空の接続。error の通知は使わない */ }
  async connect() {}
  query(...args) { return connection.client.query(...args); }
  async end() {}
};
const capture = () => {
  const lines = [];
  return {lines, out: line => lines.push(['out', line]), err: line => lines.push(['err', line])};
};
const filesUnder = dir => readdirSync(dir, {recursive: true, withFileTypes: true}).filter(e => e.isFile()).map(e => join(e.parentPath ?? e.path, e.name));

async function seedSource(t) {
  const source = await exportFixture(t);
  await source.client.query('INSERT INTO sales_source_files (id, original_base64, amount_yen, precise, bytes) VALUES ($1,$2,$3,$4,$5)',
    [1, '架空の原本の本文', '9007199254740991', '1.234567890123456789', Buffer.from([0, 255])]);
  await source.client.query('INSERT INTO sales_source_files (id, amount_yen) VALUES (2, -7), (3, NULL)');
  await source.client.query('INSERT INTO z_children (parent_id, amount_yen) VALUES (1, 12345678912345)');
  return source;
}

test('FR-CORE-DATA-043 外の写しの道具が書いたフォルダは、照合（--verify-only）を通り、空のPGへそのまま戻せて全行が元と一致する', async t => {
  const source = await seedSource(t), target = await exportFixture(t, {empty: true});
  const dir = tempDir(t), archive = join(dir, 'archive');
  const exported = capture();
  assert.equal(await offsiteExportCli(['--out', archive], {loadClient: clientOf(source), ...exported}), 0);
  assert.equal(exported.lines.length, 1);
  const [kind, line] = exported.lines[0];
  const result = JSON.parse(line);
  assert.equal(kind, 'out');
  assert.deepEqual(Object.keys(result), ['event', 'manifest_key', 'tables', 'rows']);
  assert.equal(result.event, 'pg_offsite_export_succeeded');
  assert.match(result.manifest_key, /^pg-daily\/[a-zA-Z0-9.-]+\/manifest\.json$/);
  assert.deepEqual([result.tables, result.rows], [2, '4']);
  // 成功の1行に行の値・金額を出さない
  assert.doesNotMatch(line, /架空の原本|9007199254740991|12345678912345/);
  // 新しい形を作らない: 既存の manifest の形（日次の書き出しと同じ format・表・parts）
  const manifest = JSON.parse(readFileSync(join(archive, result.manifest_key), 'utf8'));
  assert.equal(manifest.format, 'openingnight-pg-ndjson-v1');
  assert.deepEqual(manifest.tables.map(table => [table.table_name, table.row_count]), [['sales_source_files', '3'], ['z_children', '1']]);
  assert.deepEqual(manifest.blobs, []);

  const verified = capture();
  assert.equal(await restoreCli(['--verify-only', '--archive', archive, '--manifest', result.manifest_key], {
    loadClient: () => { throw new Error('照合だけでは接続しない'); }, ...verified}), 0);
  assert.deepEqual(verified.lines, [['out', JSON.stringify({event: 'pg_export_verified', tables: 2, rows: '4', blobs: 0})]]);

  const schema = join(dir, 'schema.sql');
  writeFileSync(schema, exportSchema);
  const restored = capture();
  assert.equal(await restoreCli(['--archive', archive, '--manifest', result.manifest_key, '--schema', schema, '--confirm-empty-target'],
    {loadClient: clientOf(target), ...restored}), 0);
  for (const table of ['sales_source_files', 'z_children']) {
    assert.deepEqual((await target.client.query(`SELECT * FROM ${table} ORDER BY id`)).rows,
      (await source.client.query(`SELECT * FROM ${table} ORDER BY id`)).rows, table);
  }
});

test('FR-CORE-DATA-043 R2の原本を指す行があると外の写しは artifact_not_offsite で止まり、manifest も書きかけの行も残さない', async t => {
  const source = await seedSource(t);
  const data = Buffer.from('架空の原本'), hash = sha256(data);
  const reference = `@r2:v1:private/workbench/sha256/${hash.slice(0, 2)}/${hash}:${hash}:${data.length}`;
  // 書きかけの part を消すことは、part を書いてから失敗する偽の書き出しで core の scripts/ops/pg-offsite-export.test.mjs が見る
  await source.client.query('INSERT INTO sales_source_files (id, original_base64, amount_yen) VALUES (4, $1, 5)', [reference]);
  const dir = tempDir(t), archive = join(dir, 'archive');
  const run = capture();
  assert.equal(await offsiteExportCli(['--out', archive], {loadClient: clientOf(source), ...run}), 1);
  assert.deepEqual(run.lines, [['err', JSON.stringify({event: 'pg_offsite_export_failed', cause: 'artifact_not_offsite'})]]);
  assert.doesNotMatch(run.lines[0][1], new RegExp(hash));
  assert.deepEqual(filesUnder(archive), []);

  // 形の壊れた参照は、原本を読みに行く前に参照の形の語で止まる
  await source.client.query('DELETE FROM sales_source_files WHERE id = 4');
  await source.client.query('INSERT INTO sales_source_files (id, original_base64) VALUES (5, $1)', [`@r2:v1:private/elsewhere/${hash}:${hash}:1`]);
  const malformed = capture();
  assert.equal(await offsiteExportCli(['--out', archive], {loadClient: clientOf(source), ...malformed}), 1);
  assert.deepEqual(malformed.lines, [['err', JSON.stringify({event: 'pg_offsite_export_failed', cause: 'invalid_artifact_reference'})]]);
  assert.deepEqual(filesUnder(archive), []);

  // 参照を消せば同じフォルダへ書き出せる（失敗の後に書きかけが残っていない）
  await source.client.query('DELETE FROM sales_source_files WHERE id = 5');
  assert.equal(await offsiteExportCli(['--out', archive], {loadClient: clientOf(source), ...capture()}), 0);
});

test('FR-CORE-DATA-043 照合（--verify-only）は壊れた・欠けた・件数の違う写しを固定の語の1行で断る', async t => {
  const source = await seedSource(t);
  const dir = tempDir(t), archive = join(dir, 'archive');
  const exported = capture();
  assert.equal(await offsiteExportCli(['--out', archive], {loadClient: clientOf(source), ...exported}), 0);
  const key = JSON.parse(exported.lines[0][1]).manifest_key;
  const manifestPath = join(archive, key), manifestText = readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestText);
  const partPath = join(archive, manifest.tables[0].parts[0].key), partText = readFileSync(partPath, 'utf8');
  const verify = async () => {
    const run = capture();
    const code = await restoreCli(['--verify-only', '--archive', archive, '--manifest', key], run);
    return {code, lines: run.lines};
  };
  const failed = cause => ({code: 1, lines: [['err', JSON.stringify({event: 'pg_restore_failed', cause})]]});

  // part の1字を変える
  writeFileSync(partPath, partText.replace('-7', '-8'));
  assert.deepEqual(await verify(), failed('part_checksum'));
  // part を消す
  rmSync(partPath);
  assert.deepEqual(await verify(), failed('part_missing_or_large'));
  writeFileSync(partPath, partText);
  // manifest の件数だけを変える（part と表の SHA-256 は合っている）。読んだ行から数えた件数で見つける
  const counted = structuredClone(manifest);
  counted.tables[0].row_count = '4';
  writeFileSync(manifestPath, JSON.stringify(counted));
  assert.deepEqual(await verify(), failed('restore_reconciliation'));
  // manifest の金額の合計だけを変える
  const summed = structuredClone(manifest);
  summed.tables[1].money_sums.amount_yen = '12345678912346';
  writeFileSync(manifestPath, JSON.stringify(summed));
  assert.deepEqual(await verify(), failed('restore_reconciliation'));
  // 表の SHA-256 を変える
  const hashed = structuredClone(manifest);
  hashed.tables[1].sha256 = '0'.repeat(64);
  writeFileSync(manifestPath, JSON.stringify(hashed));
  assert.deepEqual(await verify(), failed('table_checksum'));
  // 別の世代を指す part のキー（フォルダの外への道筋を含む）は読まない
  const escaped = structuredClone(manifest);
  escaped.tables[0].parts[0].key = `${key.slice(0, -'/manifest.json'.length)}/../../outside.ndjson`;
  writeFileSync(manifestPath, JSON.stringify(escaped));
  assert.deepEqual(await verify(), failed('part_order'));
  // 元に戻せば通る（上の失敗が戻した写しのせいでないこと）
  writeFileSync(manifestPath, manifestText);
  assert.equal((await verify()).code, 0);
  for (const value of ['架空の原本', '9007199254740991', '12345678912345']) {
    assert.doesNotMatch(JSON.stringify(await verify()), new RegExp(value));
  }
});
