// 書き込みの受け口のファイルが、本文の知らない欄を誤りにしているか（docs/rules/architecture.md「受け口の本文の知らない欄」）。
// 書き込みの受け口（app・router の post・put・patch・delete）を持つファイルは、本文の読み方（body(c)・input(c) など）によらず全部を数える。
// 済みとみなすのは、共通の部品 src/core/request-fields.mjs をそのファイルが import しているか、部品を使う同じアプリのファイル（受け口のファイルではないもの）から
// 入力の検査の関数（名前が normalize で始まる・InputErrors で終わる）を import しているときだけ。
// いまの借りは test/request-fields-debt.json。新しいファイルが借りに入れば落ち、直したのに借りを減らさなくても落ちる。
// 直して数が減ったら `node test/request-fields-rules.test.mjs --write` で一覧を作り直す。--write は借りを減らすだけで、足そうとすると止まる。
// 見るのはファイルの単位で、受け口1本ずつではない（同じファイルの残りの受け口は、レビューで見る）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, writeFileSync, existsSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(app, 'src');
const debtPath = join(app, 'test', 'request-fields-debt.json');
const HELPER = join(src, 'core', 'request-fields.mjs');
// 言語で確かめる関数（名前が check で始まり、言語の定義 *-language.mjs を読むファイルから import したもの。言語の台帳 registry.mjs の checkDocument・条件書の checkRoyaltyDeal など）。
// AI が書く形を言語として定義した所は、言語の定義が知らない欄を誤りにする（architecture.md「受け口の本文の知らない欄」の最後の項）
const LANGUAGE_CHECKER = /^check/;
const isLanguageDefinition = (path) => /-language\.mjs$/.test(path);

const WRITE_ROUTE = /\b(?:app|router)\.(?:post|put|patch|delete)\(/;
const IMPORT = /^\s*import\s+\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]|^\s*import\s[^'"]*['"](\.[^'"]+)['"]/gm;
const CHECKER = /^normalize|InputErrors$/;

// 共通の部品を使わずに同じ役をしている受け口のファイル（理由つき）。足すときは、知らない欄をどこで誤りにしているかを書く
// routes は、そのファイルに置いてよい書き込みの受け口の全部（増えたら外す扱いが外れて落ちる）
const COVERED_ELSEWHERE = {
  'src/languages/languages-routes.mjs': {
    routes: ["app.post('/api/languages/:name/:version/check'"],
    reason: 'AI の言語の確かめる受け口（POST …/check）。何も書かず、本文の形は言語の定義が problems として返す（docs/rules/ai-languages.md、brain の D-052）',
  },
};
const writeRoutesOf = (text) => [...text.matchAll(/\b(?:app|router)\.(?:post|put|patch|delete)\('[^']*'/g)].map((m) => m[0]);

function files(dir) {
  return readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return entry.name.endsWith('.mjs') ? [path] : [];
  });
}

// [{path, names}]。names は {…} で import した名前（as の前の名前）
const importsOf = (path) => [...readFileSync(path, 'utf8').matchAll(IMPORT)]
  .map((m) => ({path: resolve(dirname(path), m[2] ?? m[3]), names: (m[1] ?? '').split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)}))
  .filter((entry) => existsSync(entry.path));
const usesHelper = (path) => importsOf(path).some((entry) => entry.path === HELPER);

export function scan() {
  const routes = files(src).filter((path) => WRITE_ROUTE.test(readFileSync(path, 'utf8')));
  const isRoute = new Set(routes);
  const guarded = (path) => usesHelper(path)
    || importsOf(path).some((entry) => !isRoute.has(entry.path) && entry.names.some((name) => LANGUAGE_CHECKER.test(name))
      && importsOf(entry.path).some((inner) => isLanguageDefinition(inner.path)))
    || importsOf(path).some((entry) => !isRoute.has(entry.path) && usesHelper(entry.path) && entry.names.some((name) => CHECKER.test(name)));
  return routes.filter((path) => !guarded(path)).map((path) => relative(app, path).split('\\').join('/'))
    .filter((path) => !Object.hasOwn(COVERED_ELSEWHERE, path)).sort();
}

if (process.argv.includes('--write')) {
  const before = existsSync(debtPath) ? JSON.parse(readFileSync(debtPath, 'utf8')).unguarded : null;
  const now = scan();
  const added = before ? now.filter((path) => !before.includes(path)) : [];
  if (added.length) {
    console.error(`借りに足そうとしています（足さない。知らない欄を誤りにしてから流す）:\n${added.join('\n')}`);
    process.exit(1);
  }
  writeFileSync(debtPath, `${JSON.stringify({note: '本文の知らない欄をまだ誤りにしていない、書き込みの受け口のファイル（返すべき借り）。直したら --write で減らす。足さない', unguarded: now}, null, 1)}\n`);
} else {
  const debt = JSON.parse(readFileSync(debtPath, 'utf8')).unguarded;
  const now = scan();

  test('本文を読む書き込みの受け口の新しいファイルは、知らない欄を誤りにしている（借りに足さない）', () => {
    assert.deepEqual(now.filter((path) => !debt.includes(path)), [], 'src/core/request-fields.mjs の unknownFieldErrors を入力の検査に足す');
  });

  test('知らない欄を誤りにしたファイルは、借りの一覧から消してある', () => {
    assert.deepEqual(debt.filter((path) => !now.includes(path)), [], 'node test/request-fields-rules.test.mjs --write で一覧を作り直す');
  });

  test('ほかの方法で知らない欄を誤りにしている受け口は、ファイルがあり理由が書いてある', () => {
    for (const [path, entry] of Object.entries(COVERED_ELSEWHERE)) {
      assert.ok(existsSync(join(app, path)), `${path} が無い（消したなら一覧からも消す）`);
      assert.notEqual(entry.reason.trim(), '', path);
      // 書き込みの受け口が決めた分だけであること（新しい受け口が増えたら、知らない欄を誤りにしてから一覧を直す）
      assert.deepEqual(writeRoutesOf(readFileSync(join(app, path), 'utf8')), entry.routes, path);
    }
  });

  test('経費・ロイヤリティ・製作委員会の台帳の受け口は、借りに入っていない（FR-EXP-PCOST-053 FR-SETL-ACCR-103 FR-SETL-COMM-027）', () => {
    for (const path of ['src/expenses/production-actual/actual-lines-routes.mjs', 'src/expenses/production-cost/production-cost-routes.mjs',
      'src/royalty/royalty-routes.mjs', 'src/committee/ledger/committee-ledger-routes.mjs']) {
      assert.ok(existsSync(join(app, path)), path);
      assert.equal(now.includes(path), false, path);
    }
  });
}
