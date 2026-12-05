// 組織の境界: org_id の列を持つ表を読む・直す・消す SQL が、組織の条件（org_id）を持っているか（docs/rules/database.md「組織の境界」）。
// SQLite・D1 には行単位の権限（RLS）が無いので、手書きの `org_id=?` が境界のすべてになる。1つ抜けると、別の組織の行が読める。
// 見ること: src/ の .mjs の文字列（'…'・"…"・`…`）のうち、SELECT・WITH・UPDATE・DELETE で始まり、FROM・JOIN・UPDATE で org_id の列を持つ表を
// 指しているのに、org_id の比べる条件（`org_id=`・`org_id IN`・`org_id IS`）が文のどこにも無いもの（列に org_id を並べただけの文は通さない）。理由のある形は下の KINDS と test/org-scope-exceptions.json に理由つきで載せる。
// 見ないこと（検査の限界）: 比べる条件が1つあれば通す（JOIN した2つ目の表の条件が抜けていても見つけない）。`${…}` で組み立てた条件の中身・入れ子のテンプレートの後ろ半分。
// INSERT で始まる文と、.sql の中の文（トリガー）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exceptions = JSON.parse(readFileSync(join(app, 'test', 'org-scope-exceptions.json'), 'utf8')).exceptions;

const walk = (dir) => readdirSync(dir, {withFileTypes: true}).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const rel = (path) => relative(app, path).split('\\').join('/');

// org_id の列を持つ表（移行と src の表の定義から）
export function orgTables() {
  const tables = new Set();
  for (const file of [...walk(join(app, 'migrations')), ...walk(join(app, 'src'))].filter((f) => f.endsWith('.sql'))) {
    const text = readFileSync(file, 'utf8').replace(/--.*$/gm, '');
    for (const m of text.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)\s*\(([\s\S]*?)\)[^;(]*;/gi)) if (/\borg_id\b/i.test(m[2])) tables.add(m[1].toLowerCase());
    for (const m of text.matchAll(/ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+org_id\b/gi)) tables.add(m[1].toLowerCase());
  }
  return tables;
}

// 組織の条件が無くてよい形（文の形で決まるもの）と理由
const KINDS = [
  {kind: 'next_id', test: (sql) => /^\s*SELECT\s+COALESCE\(MAX\(id\),0\)\+1(?:\s+AS)?\s+\w+\s+FROM\s+\w+\s*$/i.test(sql), reason: '表全体で次の ID を採るだけの文（ID は組織をまたいで一意。行の中身は読まない。採った ID の飛び方から、ほかの組織がその表を使った量の大まかな増え方は分かる）'},
  {kind: 'token', test: (sql) => /^\s*UPDATE\s+\w+_previews\s+SET\s+[\w\s=,]+\s+WHERE\s+token\s*=\s*\?\s*$/i.test(sql), reason: '取込の下書きを使い終えた印を、推測できない token で1行だけ付ける（同じ受け口が先に token・org_id・user_id で読んで確かめている）'},
  {kind: 'migration', test: (sql, file) => /-migration\.mjs$/.test(file), reason: '表の作り直しの移行で、全組織の行を写す（受け口から呼ばない）'},
];

const ORG_CONDITION = /\borg_id\s*(?:=|<>|!=|\bIN\b|\bIS\b)|(?:=|\bIN\b)\s*\(?\s*\w+\.org_id\b/i;
const STRING = /`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g;

// 組織の条件の無い文の一覧 [{file, sql, kind}]。kind は KINDS の名前か null（理由が要る）
export function scan(tables = orgTables()) {
  const found = [];
  for (const path of walk(join(app, 'src')).filter((f) => /\.(mjs|js)$/.test(f))) {
    const file = rel(path);
    for (const [literal] of readFileSync(path, 'utf8').matchAll(STRING)) {
      const sql = literal.slice(1, -1);
      if (!/^\W*(SELECT|WITH|UPDATE|DELETE)\b/i.test(sql)) continue;
      const refs = [...sql.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+(\w+)/gi)].map((m) => m[1].toLowerCase()).filter((name) => tables.has(name));
      if (!refs.length || ORG_CONDITION.test(sql)) continue;
      found.push({file, sql: sql.replace(/\s+/g, ' ').trim(), kind: KINDS.find((k) => k.test(sql, file))?.kind ?? null});
    }
  }
  return found;
}

const found = scan();
const explained = (row) => (exceptions[row.file] ?? []).find((e) => row.sql.includes(e.match));

test('org_id の列を持つ表を読む・直す・消す SQL は、組織の条件を持つか、理由のある形か、理由つきの例外に載っている', () => {
  const missing = found.filter((row) => !row.kind && !explained(row));
  assert.deepEqual(missing.map((row) => `${row.file}: ${row.sql.slice(0, 160)}`), [],
    '文に org_id の条件を足す。条件が要らない理由があるなら test/org-scope-exceptions.json に match（文の一部）と reason を書く');
});

test('理由つきの例外は、いまある文を指し、理由が書いてある（消した文の例外を残さない）', () => {
  for (const [file, list] of Object.entries(exceptions)) {
    for (const e of list) {
      assert.equal(typeof e.reason === 'string' && e.reason.trim().length > 0, true, `${file} の ${e.match} に理由が無い`);
      assert.ok(found.some((row) => row.file === file && !row.kind && row.sql.includes(e.match)), `${file} の例外「${e.match}」が指す文が無い（消すか直す）`);
    }
  }
});

test('検査は org_id の条件が無い文を見つけ、条件のある文と組織の無い表の文は通す（検査そのものの確かめ）', () => {
  const tables = new Set(['works']);
  const sample = (sql) => [...`const q = \`${sql}\`;`.matchAll(STRING)].map(([s]) => s.slice(1, -1))
    .filter((s) => [...s.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+(\w+)/gi)].some((m) => tables.has(m[1].toLowerCase())) && !ORG_CONDITION.test(s));
  assert.equal(sample('SELECT * FROM works WHERE id=?').length, 1);
  assert.equal(sample('SELECT * FROM works WHERE org_id=? AND id=?').length, 0);
  assert.equal(sample('SELECT * FROM labels WHERE id=?').length, 0);
  // 列に org_id を並べただけで、条件が無い文は落とす
  assert.equal(sample('SELECT org_id,id FROM works').length, 1);
  assert.equal(sample('SELECT w.id FROM works w JOIN projects p ON p.org_id=w.org_id AND p.id=w.project_id').length, 0);
  // 決まった形は、その形だけの文に限る
  assert.equal(KINDS.find((k) => k.kind === 'next_id').test('SELECT COALESCE(MAX(id),0)+1 AS id FROM works'), true);
  assert.equal(KINDS.find((k) => k.kind === 'next_id').test('SELECT COALESCE(MAX(id),0)+1 AS id FROM works JOIN x ON x.id=works.id'), false);
  assert.equal(KINDS.find((k) => k.kind === 'token').test('UPDATE import_previews SET consumed=1 WHERE token=?'), true);
  assert.equal(KINDS.find((k) => k.kind === 'token').test('SELECT * FROM import_previews WHERE token=?'), false);
  assert.ok(orgTables().has('works'));
  assert.ok(orgTables().size > 100);
});
