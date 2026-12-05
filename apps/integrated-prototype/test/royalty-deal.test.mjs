// ロイヤリティの条件書（言語 royalty-deal/1）: 定義・確かめる関数・条件版の入力への写し・予行の受け口を確かめる。
// 期待値は docs/requirements/settlement/royalty-deal.md と、会社ルートの plans/2026-11-23-deal-terms-language.md の「ロイヤリティから実装する」から。
// 架空のデータだけを使う。ON_TEST_DB=pg で受け口の試験が PostgreSQL で流れる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {openTestDb, writeMark} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {findLanguage} from '../src/languages/registry.mjs';
import {languageArtifacts, staleArtifacts} from '../scripts/build-languages.mjs';
import {ROYALTY_DEAL_LANGUAGE_ID, ROYALTY_DEAL_FIELDS, ROYALTY_DEAL_NOT_IN_LANGUAGE, royaltyDealJsonSchema} from '../src/royalty/royalty-deal-language.mjs';
import {ROYALTY_DEAL_MINI_SAMPLE} from '../src/royalty/royalty-deal-guide.mjs';
import {checkRoyaltyDeal, readRate, readYen, PROBLEMS_MAX} from '../src/royalty/royalty-deal-model.mjs';
import {DEAL_PREVIEW_MAX_BYTES} from '../src/royalty/royalty-deal-routes.mjs';
import {comparePreview, sampleSources} from '../src/royalty/royalty-deal-preview-model.mjs';
import {
  accrueAgreement, normalizeTermInput, CALC_METHODS, BASE_KINDS, TARGET_CHANNELS, ROYALTY_CATEGORIES, WINDOW_FEE_BASES, EXPENSE_BASES,
} from '../src/royalty/royalty-model.mjs';

const app = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const readJson = async (path) => JSON.parse(await readFile(app(path), 'utf8'));
const sample = await readJson('demo-fixtures/languages/royalty-deal-1.json');
const mini = () => structuredClone(ROYALTY_DEAL_MINI_SAMPLE);
const changed = (change, base = mini()) => { change(base); return checkRoyaltyDeal(base); };
const paths = (problems) => problems.map((p) => p.path);
const cite = (value, clause = '第5条', page = 3) => ({value, clause, page});

// ---- 定義と台帳 ----

test('FR-SETL-DEAL-001 台帳に full で載り、どのオブジェクトも知らない欄を断り、欄ごとに説明文を持ち、生成物が定義と合う', () => {
  const language = findLanguage(ROYALTY_DEAL_LANGUAGE_ID);
  assert.deepEqual({fit: language.fit, writer: language.writer, spec: language.spec, check: language.checkRef, eval: language.eval, skill: language.teach.skill, guide: language.teach.guide},
    {fit: 'full', writer: 'ai', spec: 'src/royalty/royalty-deal-language.mjs', check: 'src/royalty/royalty-deal-model.mjs#checkRoyaltyDeal', eval: 'eval/languages/royalty-deal-1', skill: 'royalty-deal', guide: true});
  assert.match(language.approver, /人のログインで承認/);
  const schema = royaltyDealJsonSchema();
  assert.equal(schema.$id, 'royalty-deal/1');
  let objects = 0;
  const walk = (node, where) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'object' && node.properties) {
      objects += 1;
      assert.equal(node.additionalProperties, false, where);
      for (const [key, child] of Object.entries(node.properties)) assert.ok(child.description, `${where}.${key} の説明文`);
    }
    for (const [key, child] of Object.entries(node)) if (typeof child === 'object') walk(child, `${where}/${key}`);
  };
  walk(schema, '$');
  // 一番外・source・holder・効く月・terms・terms の9欄・unread・unsupported
  assert.equal(objects, 16);
  assert.deepEqual(staleArtifacts(languageArtifacts([language])), []);
  // 定義の説明文を1か所変えると、形とガイドの両方が古いと分かる
  const edited = {...language, jsonSchema: () => ({...language.jsonSchema(), description: '変えた'}), guide: () => language.guide().replace('条件書。率と額', '条件書（変えた）。率と額')};
  assert.deepEqual(staleArtifacts(languageArtifacts([edited])), [language.artifacts.schema, language.artifacts.guide]);
});

test('FR-SETL-DEAL-001 ガイドは手で書く節と定義から作る節を分け、すべての欄・選べる値・入れないものを載せ、正規表現を出さず、見本は問題0', () => {
  const guide = findLanguage(ROYALTY_DEAL_LANGUAGE_ID).guide();
  for (const heading of ['## 書く順番（手で書く節）', '## よくある誤り（手で書く節）', '## 言語に入れないもの（定義の隣の一覧から作る節）', '## 欄の一覧（定義から作る節）', '## 小さな見本']) {
    assert.ok(guide.includes(heading), heading);
  }
  const schema = royaltyDealJsonSchema();
  for (const key of [...Object.keys(schema.properties), ...Object.keys(schema.properties.terms.properties), 'value', 'clause', 'page', 'field', 'reason', 'summary', 'partyName', 'category', 'document', 'pages']) {
    assert.ok(guide.includes(`| \`${key}\` |`), key);
  }
  assert.ok(guide.includes(`${CALC_METHODS.map((v) => JSON.stringify(v)).join('・')} のどれか`));
  assert.ok(guide.includes(`${BASE_KINDS.map((v) => JSON.stringify(v)).join('・')} のどれか`));
  for (const item of ROYALTY_DEAL_NOT_IN_LANGUAGE) assert.ok(guide.includes(item), item);
  assert.doesNotMatch(guide, /\\d|\(0\[1-9\]/);
  assert.ok(guide.includes('| `value` | 必ず | 月 YYYY-MM（例 "2027-01"） |'));
  const checked = checkRoyaltyDeal(mini());
  assert.deepEqual([checked.status, checked.problems, checked.needsPerson], ['ready', [], []]);
  assert.ok(guide.includes(JSON.stringify(ROYALTY_DEAL_MINI_SAMPLE, null, 2)));
  // unread に書ける欄の名前は、条件書の欄（効く月と terms の9欄）と同じ
  assert.deepEqual(Object.keys(ROYALTY_DEAL_FIELDS), ['effectiveFrom', ...Object.keys(schema.properties.terms.properties).map((key) => `terms.${key}`)]);
});

// 表の定義（CREATE TABLE の中）から、列の CHECK の IN の値を読む
const createTable = (sql, table) => {
  const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  assert.ok(start >= 0, table);
  return sql.slice(start, sql.indexOf('\n);', start));
};
const quoted = (text) => [...text.matchAll(/'([^']*)'/g)].map((m) => m[1]);
const columnCheck = (sql, table, column) => {
  const found = new RegExp(`\\n\\s*${column}\\s+TEXT[^\\n]*?\\b${column}\\s+IN\\s*\\(([^)]*)\\)`).exec(createTable(sql, table));
  assert.ok(found, `${table}.${column}`);
  return quoted(found[1]);
};

test('FR-SETL-DEAL-002 選べる名前（計算の方法・基礎・対象の流通・種別）は、言語・royalty-model.mjs の一覧・表の CHECK（royalty.sql と移行 0003）で同じ', async () => {
  const schema = royaltyDealJsonSchema();
  const terms = schema.properties.terms.properties;
  const language = {
    calc_method: terms.calcMethod.properties.value.enum, base_kind: terms.baseKind.properties.value.enum,
    channel_group: terms.channels.properties.value.items.enum, category: schema.properties.holder.properties.category.enum,
  };
  const model = {calc_method: CALC_METHODS, base_kind: BASE_KINDS, channel_group: TARGET_CHANNELS, category: ROYALTY_CATEGORIES};
  const tables = {calc_method: 'royalty_term_versions', base_kind: 'royalty_term_versions', channel_group: 'royalty_term_channels', category: 'royalty_agreements'};
  for (const file of ['src/royalty/royalty.sql', 'migrations/0003_royalty_committee.sql']) {
    const sql = await readFile(app(file), 'utf8');
    for (const [column, table] of Object.entries(tables)) {
      const fromTable = columnCheck(sql, table, column);
      assert.deepEqual([...language[column]].sort(), [...fromTable].sort(), `${file} ${column}: 言語と表`);
      assert.deepEqual([...model[column]].sort(), [...fromTable].sort(), `${file} ${column}: 一覧と表`);
    }
    // 窓口手数料率が要る基礎（言語の組み合わせの決まり）も表の CHECK と同じ
    const windowed = /\(base_kind IN \(([^)]*)\) AND window_fee_bps IS NOT NULL\)/.exec(createTable(sql, 'royalty_term_versions'));
    assert.deepEqual([...WINDOW_FEE_BASES].sort(), quoted(windowed[1]).sort(), `${file} 窓口手数料率の基礎`);
  }
  assert.deepEqual([...EXPENSE_BASES].sort(), ['after_window_fee_and_expenses', 'committee_income_after_expenses']);
});

// ---- 率と額の読み取り ----

test('FR-SETL-DEAL-003 率は数字・小数点・%（全角を含む）だけを読み、percentToBps で bp にし、読めない表記は誤りにして丸めない', () => {
  for (const [text, bps] of [['5%', 500], ['12.5％', 1250], ['５％', 500], ['0.01%', 1], ['100%', 10000], ['5 %', 500], ['12.55%', 1255], ['0%', 0]]) {
    assert.deepEqual(readRate(text), {ok: true, bps}, text);
    const result = changed((d) => { d.terms.rate.value = text; });
    assert.equal(result.input.rateBps, bps, text);
  }
  for (const text of ['五パーセント', '5割', '0.05', '5', '12.555%', '1,5%', '1 2%', '五%', '5％％', '']) {
    const result = changed((d) => { d.terms.rate.value = text; });
    assert.equal(result.status, 'invalid', text);
    assert.equal(result.input, null, `${text} は写さない`);
    assert.deepEqual(paths(result.problems), ['$.terms.rate.value'], text);
  }
  assert.match(changed((d) => { d.terms.rate.value = '五パーセント'; }).problems[0].message, /^率 "五パーセント" は読めない。.*unread に書く$/);
  assert.match(changed((d) => { d.terms.rate.value = '12.555%'; }).problems[0].message, /小数が3桁以上/);
  // 0〜100% を外れる率は、条件版の受け口と同じ検査（normalizeTermInput）の文で返す
  const over = changed((d) => { d.terms.windowFeeRate.value = '150%'; });
  assert.deepEqual(over.problems, [{path: '$.terms.windowFeeRate.value', message: '窓口手数料率は0〜100%で入れてください', allowed: '0%〜100%（例 "20%"）'}]);
  // 数の型は形の誤り
  const number = changed((d) => { d.terms.rate.value = 5; });
  assert.deepEqual([number.problems[0].path, number.problems[0].message], ['$.terms.rate.value', '型が違う（いまは数）']);
});

const fixed = (amount, extra = {}) => (d) => { d.terms = {calcMethod: cite('fixed_monthly'), fixedAmount: cite(amount), ...extra}; };

test('FR-SETL-DEAL-004 額は円の読み取り（parseYen）の範囲だけを読み、万・漢数字・注記・小数・負の額・数の型は誤りにして丸めない', () => {
  for (const [text, yen] of [['3,000,000円', 3000000], ['３，０００，０００円', 3000000], ['¥3,000,000', 3000000], ['3000000', 3000000], ['0円', 0], ['3,000,000 円', 3000000], ['3、000、000円', 3000000]]) {
    assert.deepEqual(readYen(text), {ok: true, yen}, text);
    assert.equal(changed(fixed(text)).input.fixedAmountYen, yen, text);
  }
  for (const text of ['300万円', '金3,000,000円', '三百万円', '3,000,000円（税抜）', '1.5円', '-1,000円', '▲1,000', '3 000 000円', '']) {
    const result = changed(fixed(text));
    assert.equal(result.status, 'invalid', text);
    assert.equal(result.input, null, `${text} は写さない`);
    assert.deepEqual(paths(result.problems), ['$.terms.fixedAmount.value'], text);
  }
  // 前払金・支払の下限も同じ読み方
  const both = changed((d) => { d.terms.advance = cite('300万円'); d.terms.minPayment = cite('一万円'); });
  assert.deepEqual(paths(both.problems), ['$.terms.advance.value', '$.terms.minPayment.value']);
  const ok = changed((d) => { d.terms.advance = cite('300,000円'); d.terms.minPayment = cite('10,000円'); });
  assert.deepEqual([ok.input.advanceYen, ok.input.minPaymentYen], [300000, 10000]);
  const absent = checkRoyaltyDeal(mini());
  assert.deepEqual([absent.input.advanceYen, absent.input.minPaymentYen], [0, null], '書かなければ前払0円・下限なし');
  assert.deepEqual(paths(changed(fixed(3000000)).problems), ['$.terms.fixedAmount.value']);
});

test('FR-SETL-DEAL-004 額の小数点・ピリオドと崩れた3桁区切りは読まない（3.000円を3円、1,0000円を10000円と取り違えない）', () => {
  // 小数点やピリオドを区切りに使った表記、区切りの位置が3桁でない表記は誤りにする
  for (const text of ['3.000円', '300.000円', '3.000,00円', '1。000円', '1,0000円', '3,00,0円', '1,000、000円', '1.000.000円', '3,000.5円', ',000円', '3,000,円']) {
    assert.equal(readYen(text).ok, false, text);
    const result = changed(fixed(text));
    assert.deepEqual([result.status, result.input, paths(result.problems)], ['invalid', null, ['$.terms.fixedAmount.value']], text);
    assert.match(result.problems[0].message, /unread に書く/, text);
  }
  // 3桁ごとの区切り（「,」か「、」の片方）か区切りなしの数字と、末尾の .0・.00 だけを読む
  for (const [text, yen] of [['3,000,000.00円', 3000000], ['3000000.0', 3000000], ['１，０００円', 1000], ['¥1,000', 1000], ['999円', 999], ['1,000円', 1000]]) {
    assert.deepEqual(readYen(text), {ok: true, yen}, text);
  }
});

// ---- 組み合わせ・ページ・unread ----

test('FR-SETL-DEAL-005 計算の方法と基礎の組み合わせで、要る欄が無い・使わない欄があると誤り。経費を引く基礎は費目を必ず書く', () => {
  const cases = [
    [(d) => { delete d.terms.windowFeeRate; }, ['$.terms.windowFeeRate'], /基礎が after_window_fee のときは窓口手数料率（terms.windowFeeRate）を必ず書く/],
    [(d) => { d.terms.baseKind.value = 'gross_sales'; }, ['$.terms.windowFeeRate'], /基礎が gross_sales のときは窓口手数料率（terms.windowFeeRate）を書かない/],
    [(d) => { d.terms.baseKind.value = 'after_window_fee_and_expenses'; }, ['$.terms.expenseCategories'], /控除する経費の費目（terms.expenseCategories）を必ず書く（契約で決めた費目。D-017）/],
    [(d) => { d.terms.expenseCategories = cite(['宣伝費']); }, ['$.terms.expenseCategories'], /基礎が after_window_fee のときは控除する経費の費目/],
    [(d) => { delete d.terms.rate; }, ['$.terms.rate'], /計算の方法が rate のときは料率（terms.rate）を必ず書く/],
    [(d) => { delete d.terms.baseKind; }, ['$.terms.baseKind'], /必ず書く/],
    [(d) => { d.terms.fixedAmount = cite('100円'); }, ['$.terms.fixedAmount'], /計算の方法が rate のときは毎月の定額/],
    [fixed('100円', {channels: cite(['digital'])}), ['$.terms.channels'], /計算の方法が fixed_monthly のときは対象の流通/],
    [(d) => { d.terms = {calcMethod: cite('manual'), rate: cite('5%')}; }, ['$.terms.rate'], /計算の方法が manual のときは料率/],
    [(d) => { d.terms = {calcMethod: cite('fixed_monthly')}; }, ['$.terms.fixedAmount'], /毎月の定額（terms.fixedAmount）を必ず書く/],
    [(d) => { delete d.terms.calcMethod; }, ['$.terms.calcMethod'], /計算の方法（terms.calcMethod）を必ず書く/],
    [(d) => { delete d.effectiveFrom; }, ['$.effectiveFrom'], /効く月（effectiveFrom）を必ず書く/],
  ];
  for (const [change, expected, message] of cases) {
    const result = changed(change);
    assert.equal(result.status, 'invalid', String(message));
    assert.deepEqual(paths(result.problems), expected, String(message));
    assert.match(result.problems[0].message, message);
    assert.equal(result.input, null);
  }
  assert.equal(changed((d) => { d.terms.baseKind.value = 'gross_sales'; }).problems[0].allowed, 'この組み合わせで書ける欄: baseKind・rate・advance・minPayment・channels');
  // 写せる組み合わせ: 毎月定額・実額入力・経費を引く基礎（費目つき）
  assert.equal(changed(fixed('50,000円')).status, 'ready');
  assert.equal(changed((d) => { d.terms = {calcMethod: cite('manual'), advance: cite('100,000円')}; }).input.calcMethod, 'manual');
  const expenses = changed((d) => { d.terms.baseKind.value = 'committee_income_after_expenses'; delete d.terms.windowFeeRate; d.terms.expenseCategories = cite(['委員会の宣伝費']); });
  assert.deepEqual([expenses.status, expenses.input.expenseCategories, expenses.input.windowFeeBps], ['ready', ['委員会の宣伝費'], null]);
});

test('FR-SETL-DEAL-005 空白だけの費目は誤りにし、経費を引く基礎の版が「全費目の控除」に化けない', () => {
  const expenseBase = (categories) => (d) => { d.terms.baseKind.value = 'after_window_fee_and_expenses'; d.terms.expenseCategories = cite(categories); };
  const blank = changed(expenseBase(['  ', '　']));
  assert.deepEqual([blank.status, blank.input, paths(blank.problems)], ['invalid', null, ['$.terms.expenseCategories.value[0]', '$.terms.expenseCategories.value[1]']]);
  assert.match(blank.problems[0].message, /空白だけ/);
  const mixed = changed(expenseBase(['宣伝費', ' ']));
  assert.deepEqual(paths(mixed.problems), ['$.terms.expenseCategories.value[1]']);
  // 前後の空白は条件版の受け口と同じく落として写す
  assert.deepEqual(changed(expenseBase([' 宣伝費　'])).input.expenseCategories, ['宣伝費']);
});

test('FR-SETL-DEAL-005 ページは契約書のページ数まで、値を書いた欄を unread にも書く・同じ欄を2回書く・使わない欄を unread に書くと誤り', () => {
  const pages = changed((d) => { d.terms.rate.page = 7; d.unsupported.push({clause: '第9条', page: 8, summary: '架空'}); });
  assert.deepEqual(pages.problems.map((p) => [p.path, p.allowed]), [['$.terms.rate.page', '1〜6'], ['$.unsupported[0].page', '1〜6']]);
  assert.match(pages.problems[0].message, /ページ 7 は契約書のページ数（6）を超える/);
  assert.deepEqual(paths(changed((d) => { d.terms.rate.page = 6; }).problems), [], 'ちょうどページ数はよい');
  const both = changed((d) => { d.unread.push({field: 'terms.rate', reason: '架空'}); });
  assert.deepEqual(paths(both.problems), ['$.unread[0].field']);
  assert.match(both.problems[0].message, /値を書いているので unread に書かない/);
  const twice = changed((d) => { delete d.terms.rate; d.unread.push({field: 'terms.rate', reason: '架空'}, {field: 'terms.rate', reason: '架空'}); });
  assert.deepEqual(paths(twice.problems), ['$.unread[1].field']);
  const unusedUnread = changed((d) => { fixed('100円')(d); d.unread.push({field: 'terms.rate', reason: '架空'}); });
  assert.deepEqual(paths(unusedUnread.problems), ['$.unread[0].field']);
  assert.match(unusedUnread.problems[0].message, /使わないので、unread にも書かない/);
  // 知らない欄・知らない名前は形の誤り
  assert.deepEqual(paths(changed((d) => { d.terms.bonus = cite('5%'); }).problems), ['$.terms.bonus']);
  assert.deepEqual(paths(changed((d) => { d.terms.baseKind.value = 'net_sales'; }).problems), ['$.terms.baseKind.value']);
  assert.deepEqual(paths(changed((d) => { d.unread.push({field: 'terms.bonus', reason: '架空'}); }).problems), ['$.unread[0].field']);
  assert.deepEqual(paths(changed((d) => { d.format = 'royalty-deal/2'; }).problems), ['$.format']);
});

// ---- 写し ----

test('FR-SETL-DEAL-006 条件書を条件版の入力へ写し、normalizeTermInput の誤り0で、根拠の条項は値ごとの条項とページから作る', () => {
  const result = checkRoyaltyDeal(structuredClone(sample));
  assert.equal(result.status, 'ready');
  const expected = {
    effectiveFrom: '2027-04', calcMethod: 'rate', baseKind: 'after_window_fee_and_expenses', rateBps: 1250, windowFeeBps: 2000, fixedAmountYen: null,
    advanceYen: 300000, minPaymentYen: 10000, reason: null, channels: ['rental', 'sell', 'digital'], expenseCategories: ['宣伝費'],
    clauseReference: '「架空の脚本契約書（架空）.pdf」第10条（6ページ。効く月）／第6条1項（4ページ。計算の方法・基礎・料率）／第6条2項（4ページ。窓口手数料率）'
      + '／第7条（5ページ。前払金）／第8条（5ページ。支払の下限）／第2条（2ページ。対象の流通）／第6条3項（4ページ。控除する経費の費目）',
  };
  assert.deepEqual(result.input, expected);
  // 写した入力は、条件版を足す受け口の検査をそのまま通る（同じ値に戻る）
  assert.deepEqual(normalizeTermInput(result.input), {ok: true, errors: [], value: expected});
  // 版にするときの理由は人が渡す（条件書には無い）
  assert.equal(checkRoyaltyDeal(structuredClone(sample), {reason: '覚書（架空）'}).input.reason, '覚書（架空）');
  // 条項の文字が長すぎて根拠の条項が500文字を超えると、受け口の検査の誤りを条件書の一番外に返す
  const long = changed((d) => { for (const key of ['calcMethod', 'baseKind', 'rate', 'windowFeeRate', 'channels']) d.terms[key].clause = `第${key}条`.padEnd(60, '項'); d.effectiveFrom.clause = 'x'.repeat(60); d.source.document = 'あ'.repeat(120); });
  assert.deepEqual(long.problems.map((p) => [p.path, p.allowed]), [['$', 'clause を短く書く（例 "第5条1項"）']]);
  assert.match(long.problems[0].message, /^根拠の条項は500文字以内です/);
});

test('FR-SETL-DEAL-007 unread・unsupported は problems にせず needsPerson で返す。unread があれば写さず、unsupported だけなら書けた分を写す', async () => {
  const check = findLanguage(ROYALTY_DEAL_LANGUAGE_ID).check;
  const unread = mini();
  delete unread.terms.rate;
  unread.unread.push({field: 'terms.rate', reason: '料率が「五分」と書かれていて数字にできない（架空）'});
  const r1 = checkRoyaltyDeal(unread);
  assert.deepEqual({status: r1.status, problems: r1.problems, input: r1.input}, {status: 'needs_person', problems: [], input: null});
  assert.deepEqual(r1.needsPerson, [{path: '$.unread[0]', message: '料率（terms.rate）が契約書から読めていない（料率が「五分」と書かれていて数字にできない（架空））。人が契約書を見て決める', allowed: null}]);
  assert.deepEqual(await check(unread), [], '台帳の確かめる関数（problems）は誤りにしない');
  const unsupported = mini();
  unsupported.unsupported.push({clause: '第6条4項', page: 5, summary: '売上の累計が1億円を超えた月から料率を7%に上げる（架空）'});
  const r2 = checkRoyaltyDeal(unsupported);
  assert.deepEqual([r2.status, r2.problems, r2.input.rateBps], ['needs_person', [], 500]);
  assert.deepEqual(paths(r2.needsPerson), ['$.unsupported[0]']);
  assert.match(r2.needsPerson[0].message, /この言語で書けない条件がある（第6条4項・5ページ: 売上の累計が1億円を超えた月から料率を7%に上げる（架空））/);
  assert.deepEqual(await check(unsupported), []);
  // 読めない欄の誤りは重ねず、ほかの誤りは出す（計算の方法が読めれば、窓口手数料率の範囲は見る）
  const mixed = structuredClone(unread);
  mixed.terms.windowFeeRate.value = '150%';
  assert.deepEqual(paths(checkRoyaltyDeal(mixed).problems), ['$.terms.windowFeeRate.value']);
  // 基礎が読めなければ、基礎に依る欄（窓口手数料率・費目）は要る・要らないを決めない
  const base = mini();
  delete base.terms.baseKind;
  base.terms.expenseCategories = cite(['宣伝費']);
  base.unread.push({field: 'terms.baseKind', reason: '架空'});
  assert.deepEqual([checkRoyaltyDeal(base).status, checkRoyaltyDeal(base).problems], ['needs_person', []]);
  // 計算の方法か効く月が読めなければ写さない
  const method = mini();
  delete method.terms.calcMethod;
  method.unread.push({field: 'terms.calcMethod', reason: '架空'});
  assert.deepEqual([checkRoyaltyDeal(method).status, checkRoyaltyDeal(method).input], ['needs_person', null]);
  // 形の誤りがあれば needsPerson より先に誤りを返し、状態は invalid
  const broken = structuredClone(unsupported);
  broken.terms.rate.value = '五%';
  assert.deepEqual([checkRoyaltyDeal(broken).status, checkRoyaltyDeal(broken).input], ['invalid', null]);
});

test('FR-SETL-DEAL-006 問題と人が見るものは先頭50件までにし、残りの数を truncated と最後の1行で返す', () => {
  assert.equal(PROBLEMS_MAX, 50);
  const many = changed((d) => { d.terms.channels.value = Array(10000).fill('x'); });
  assert.equal(many.status, 'invalid');
  assert.equal(many.problems.length, PROBLEMS_MAX + 1);
  assert.ok(many.problems.slice(0, PROBLEMS_MAX).every((p) => p.path.startsWith('$.terms.channels.value[')));
  assert.deepEqual(many.truncated, {problems: 10000 - PROBLEMS_MAX, needsPerson: 0});
  assert.deepEqual(many.problems.at(-1), {path: null, message: `ほかに問題が ${10000 - PROBLEMS_MAX} 件ある（先頭の${PROBLEMS_MAX}件だけを返した）。上を直してから確かめ直す`, allowed: null});
  const people = changed((d) => { for (let i = 0; i < 60; i += 1) d.unsupported.push({clause: `第${i}条`, page: 1, summary: '架空'}); });
  assert.deepEqual([people.status, people.problems, people.needsPerson.length, people.truncated], ['needs_person', [], PROBLEMS_MAX + 1, {problems: 0, needsPerson: 10}]);
  // ちょうど50件は切らない
  const fifty = changed((d) => { for (let i = 0; i < 50; i += 1) d.unsupported.push({clause: `第${i}条`, page: 1, summary: '架空'}); });
  assert.deepEqual([fifty.needsPerson.length, fifty.truncated], [50, {problems: 0, needsPerson: 0}]);
});

// ---- 予行の額（純関数） ----

const rateTerm = (over = {}) => ({id: 1, versionNo: 1, effectiveFrom: '2025-01', calcMethod: 'rate', baseKind: 'gross_sales', rateBps: 1000, windowFeeBps: null, fixedAmountYen: null,
  advanceYen: 0, minPaymentYen: null, channels: [], expenseCategories: [], ...over});
const manualTerm = (over = {}) => rateTerm({calcMethod: 'manual', baseKind: null, rateBps: null, ...over});
const agreementOf = (terms) => ({id: 1, workId: 1, holderId: 10, category: 'director', terms});

test('FR-SETL-DEAL-015 実額入力の版の側は、架空の売上で0円や差に見せず、額と差を null にして unavailable と理由を返す（写した版・前の版のどちらでも）', () => {
  // 写した版が実額入力、前の版が料率
  const proposed = manualTerm({id: null, versionNo: 2, effectiveFrom: '2025-04'});
  const sample = sampleSources(proposed);
  const toManual = comparePreview({agreement: agreementOf([rateTerm()]), proposed, sources: sample, from: sample.from, to: sample.to});
  assert.equal(toManual.months.length, 12);
  for (const row of toManual.months) {
    assert.deepEqual([row.before.royaltyYen, row.after.royaltyYen, row.after.calcMethod, row.diffYen], [100000, null, 'manual', null], row.month);
    assert.deepEqual(row.unavailable.map((u) => u.side), ['after'], row.month);
    assert.match(row.unavailable[0].reason, /実額入力/);
  }
  assert.deepEqual(toManual.totals, {beforeYen: 0, afterYen: 0, diffYen: 0, heldMonths: 0, partialHoldMonths: 0, unavailableMonths: 12});
  // 逆向き: 前の版が実額入力、写した版が料率
  const rate = rateTerm({id: null, versionNo: 2, effectiveFrom: '2025-04', rateBps: 500});
  const fromManual = comparePreview({agreement: agreementOf([manualTerm()]), proposed: rate, sources: sampleSources(rate), from: '2025-04', to: '2026-03'});
  assert.equal(fromManual.months.length, 12);
  for (const row of fromManual.months) {
    assert.deepEqual([row.before.royaltyYen, row.before.calcMethod, row.after.royaltyYen, row.diffYen], [null, 'manual', 50000, null], row.month);
    assert.deepEqual(row.unavailable.map((u) => u.side), ['before'], row.month);
  }
  assert.equal(fromManual.totals.unavailableMonths, 12);
  // 実額入力が無ければ unavailable は空
  const plain = comparePreview({agreement: agreementOf([rateTerm()]), proposed: rate, sources: sampleSources(rate), from: '2025-04', to: '2026-03'});
  assert.ok(plain.months.every((row) => row.unavailable.length === 0));
});

test('FR-SETL-DEAL-015 一部の売上が保留の月は合計に入れたまま partialHoldMonths に数え、額が出ない月は合計から外して heldMonths に数える', () => {
  // 写した版はレンタルだけ。区分未確認のビデオグラム（package）50,000円は決められず保留、レンタル 100,000円 × 5%
  const proposed = rateTerm({id: null, versionNo: 2, effectiveFrom: '2025-04', rateBps: 500, channels: ['rental']});
  const sales = [{accountingMonth: '2025-04', amount: 100000, channelGroup: 'rental'}, {accountingMonth: '2025-04', amount: 50000, channelGroup: 'package'}];
  const partial = comparePreview({agreement: agreementOf([rateTerm()]), proposed, sources: {sales, expenses: [], committee: null, manual: []}, from: '2025-04', to: '2025-04'});
  const [row] = partial.months;
  assert.deepEqual([row.before.royaltyYen, row.after.royaltyYen, row.after.holdSalesYen, row.diffYen], [15000, 5000, 50000, -10000]);
  assert.deepEqual(partial.totals, {beforeYen: 15000, afterYen: 5000, diffYen: -10000, heldMonths: 0, partialHoldMonths: 1, unavailableMonths: 0});
  // 本委員会収入を基礎にする版で委員会の条件が無い月は、額が出ないので合計から外す
  const committee = rateTerm({id: null, versionNo: 2, effectiveFrom: '2025-04', baseKind: 'committee_income'});
  const held = comparePreview({agreement: agreementOf([rateTerm()]), proposed: committee, sources: {sales, expenses: [], committee: null, manual: []}, from: '2025-04', to: '2025-04'});
  assert.deepEqual([held.months[0].after.royaltyYen, held.months[0].diffYen], [null, null]);
  assert.deepEqual(held.totals, {beforeYen: 0, afterYen: 0, diffYen: 0, heldMonths: 1, partialHoldMonths: 0, unavailableMonths: 0});
});

// ---- 予行の受け口 ----

async function fixture(t) {
  const db = await openTestDb({t});
  const local = createApp({db, mode: 'local'});
  const login = async (email) => (await local.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})})).headers.get('set-cookie').split(';')[0];
  const admin = await login('admin@openingnight.invalid');
  const service = createApp({db, mode: 'worker', authenticate: async () => ({...await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now()), via: 'service_token', auth_kind: 'service_token'})});
  const send = (target, cookie) => async (path, {method = 'GET', body, raw, headers = {}} = {}) => {
    const response = await target.request(`/api${path}`, {method, headers: {...(cookie ? {cookie} : {}), 'content-type': 'application/json', ...headers}, body: raw ?? (body === undefined ? undefined : JSON.stringify(body))});
    const text = await response.text();
    return {status: response.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })()};
  };
  const as = {admin: send(local, admin), ai: send(service, null), login: async (email) => send(local, await login(email))};
  let n = 0;
  const sale = async (month, amount, {workId = 1, product = 1} = {}) => {
    n += 1;
    const r = await as.admin('/sales', {method: 'POST', body: {workId, report_key: `RD-${n}`, kind: 'digital', description: `架空売上 ${n}`, quantity: 1, basis_reason: '架空の根拠', recognition_basis_id: 1,
      partner_id: 2, product_id: product, period_from: `${month}-01`, period_to: `${month}-28`, sales_month: month, amount_ex_tax: amount, tax_amount: amount / 10, amount_inc_tax: amount + amount / 10}});
    assert.ok(r.status < 300, r.text);
  };
  await db.run("INSERT INTO partners(id,org_id,code,name,kind) VALUES(10,1,'PT-RD-DIR','架空 太郎','other')");
  const create = async (overrides = {}) => {
    const r = await as.admin('/royalty/agreements', {method: 'POST', body: {workId: 1, holderPartnerId: 10, category: 'director', agreementCode: 'RD-DIR-1', title: '架空の監督料契約',
      term: {effectiveFrom: '2025-01', calcMethod: 'rate', baseKind: 'gross_sales', rateBps: 1000, clauseReference: '第8条（架空）'},
      schedule: {phases: [{startsMonth: '2025-01', cycleKind: 'monthly'}]}, ...overrides}});
    assert.equal(r.status, 201, r.text);
    return r.json.agreementId;
  };
  return {db, as, sale, create};
}

// 予行で送る条件書（架空）: 2025-04 から、窓口手数料20%を引いた額の5%、配信だけ
const proposal = () => {
  const d = mini();
  d.effectiveFrom.value = '2025-04';
  d.terms.channels.value = ['digital'];
  return d;
};

test('FR-SETL-DEAL-008 予行の額は、いまの版の列に写した版を足して accrueAgreement を直接呼んだ結果と同じで、前の版のままとの差を月ごとに返す', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  for (const [month, amount] of [['2025-02', 200000], ['2025-04', 300000], ['2025-06', 50000]]) await f.sale(month, amount);
  const response = await f.as.admin(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: proposal()});
  assert.equal(response.status, 200, response.text);
  const body = response.json;
  assert.deepEqual([body.status, body.valid, body.wrote, body.problems, body.needsPerson], ['ready', true, false, [], []]);
  assert.deepEqual(body.order, {previousVersionNo: 1, previousEffectiveFrom: '2025-01', afterPrevious: true, reasonRequired: true});
  assert.deepEqual(body.holder, {documentName: '架空 太郎', agreementName: '架空 太郎', sameName: true});
  assert.equal(body.preview.versionNo, 2);

  // 直接 accrueAgreement を呼ぶ: 契約のいまの版（受け口の詳細から）と、予行が返した写しの版
  const detail = (await f.as.admin(`/royalty/agreements/${id}`)).json;
  const current = detail.terms.map((term) => ({id: term.id, versionNo: term.versionNo, effectiveFrom: term.effectiveFrom, calcMethod: term.calcMethod, baseKind: term.baseKind,
    rateBps: term.rateBps, windowFeeBps: term.windowFeeBps, fixedAmountYen: term.fixedAmountYen, channels: term.channels, expenseCategories: term.expenseCategories}));
  const proposed = {id: null, versionNo: 2, ...body.input};
  const agreement = {id, workId: 1, holderId: 10, category: 'director', terms: current};
  const direct = (sales, from, to) => {
    const before = accrueAgreement({agreement, sales, toMonth: to, fromMonth: from});
    const after = accrueAgreement({agreement: {...agreement, terms: [...current, proposed]}, sales, toMonth: to, fromMonth: from});
    return {before: Object.fromEntries(before.map((i) => [i.accrualMonth, i.royaltyYen])), after: Object.fromEntries(after.map((i) => [i.accrualMonth, i.royaltyYen]))};
  };
  const byMonth = (months, side) => Object.fromEntries(months.filter((m) => m[side]).map((m) => [m.month, m[side].royaltyYen]));

  // いまの売上（作品1の配信の売上。効く月 2025-04 から）
  const actual = body.preview.actual;
  assert.equal(actual.from, '2025-04');
  const lines = [{accountingMonth: '2025-04', amount: 300000, channelGroup: 'digital'}, {accountingMonth: '2025-06', amount: 50000, channelGroup: 'digital'}];
  const expectedActual = direct(lines, actual.from, actual.to);
  assert.deepEqual({before: byMonth(actual.months, 'before'), after: byMonth(actual.months, 'after')}, expectedActual);
  // 手で計算した額: 2025-04 は 300,000円。前の版は売上×10%＝30,000円、写した版は (300,000−窓口手数料60,000)×5%＝12,000円
  assert.deepEqual(actual.months.map((m) => [m.month, m.before.royaltyYen, m.after.royaltyYen, m.diffYen]), [['2025-04', 30000, 12000, -18000], ['2025-06', 5000, 2000, -3000]]);
  assert.deepEqual(actual.totals, {beforeYen: 35000, afterYen: 14000, diffYen: -21000, heldMonths: 0, partialHoldMonths: 0, unavailableMonths: 0});
  assert.deepEqual([actual.months[0].after.termVersionNo, actual.months[0].after.windowFeeYen, actual.months[0].after.baseYen], [2, 60000, 240000]);
  assert.ok(!actual.months.some((m) => m.month < '2025-04'), '効く月より前（2025-02）は出さない');

  // 架空の売上の型（効く月から12か月、毎月 1,000,000円。対象の流通の先頭＝配信）
  const s = body.preview.sample;
  assert.deepEqual([s.from, s.to, s.channel, s.months.length], ['2025-04', '2026-03', 'digital', 12]);
  assert.match(s.pattern, /効く月から12か月、毎月 1,000,000円/);
  const sampleLines = s.months.map((m) => ({accountingMonth: m.month, amount: 1000000, channelGroup: 'digital'}));
  assert.deepEqual({before: byMonth(s.months, 'before'), after: byMonth(s.months, 'after')}, direct(sampleLines, s.from, s.to));
  assert.ok(s.months.every((m) => m.before.royaltyYen === 100000 && m.after.royaltyYen === 40000 && m.diffYen === -60000));
  assert.deepEqual(s.totals, {beforeYen: 1200000, afterYen: 480000, diffYen: -720000, heldMonths: 0, partialHoldMonths: 0, unavailableMonths: 0});
});

test('FR-SETL-DEAL-008 前の版より後でない月は、条件版を足す受け口と同じ文の誤りで、額を出さない。種別が違えば誤り、権利者の名前は比べるだけ', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  for (const month of ['2025-01', '2024-12']) {
    const doc = proposal();
    doc.effectiveFrom.value = month;
    const preview = (await f.as.admin(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: doc})).json;
    assert.deepEqual([preview.status, preview.preview, preview.order.afterPrevious], ['invalid', null, false], month);
    assert.deepEqual(preview.problems.map((p) => [p.path, p.allowed]), [['$.effectiveFrom.value', '2025-02 以降の月']], month);
    // 同じ入力を条件版を足す受け口へ送ったときの文と同じ
    const direct = await f.as.admin(`/royalty/agreements/${id}/terms`, {method: 'POST', body: {...checkRoyaltyDeal(doc, {reason: '架空'}).input}});
    assert.equal(direct.status, 400);
    assert.deepEqual(preview.problems.map((p) => p.message), direct.json.details.errors.filter((e) => e.field === 'effectiveFrom').map((e) => e.message), month);
  }
  const other = proposal();
  other.holder = {partyName: '架空 次郎', category: 'music'};
  const mismatch = (await f.as.admin(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: other})).json;
  assert.deepEqual(mismatch.problems.map((p) => [p.path, p.allowed]), [['$.holder.category', '"director"']]);
  assert.match(mismatch.problems[0].message, /選んだ契約の種別は 監督料（director）で、条件書と違う/);
  assert.deepEqual(mismatch.holder, {documentName: '架空 次郎', agreementName: '架空 太郎', sameName: false});
});

test('FR-SETL-DEAL-007 FR-SETL-DEAL-008 FR-SETL-DEAL-016 予行は、書けない条件があれば needs_person と人が見る条件を返し、読めない欄があれば写さず額を出さない。読めない率は誤り', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const unsupported = proposal();
  unsupported.unsupported.push({clause: '第6条4項', page: 5, summary: '売上の累計が1億円を超えた月から料率を7%に上げる（架空）'});
  const r1 = (await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: unsupported})).json;
  assert.deepEqual([r1.status, r1.valid, r1.problems, paths(r1.needsPerson)], ['needs_person', true, [], ['$.unsupported[0]']]);
  assert.equal(r1.preview.sample.months.length, 12, '書けた分の額は見せる');
  assert.ok(r1.preview.notes.includes('書けない条件（unsupported）1件は、この額に入っていない。人が見るまで版にしない'), r1.preview.notes.join('\n'));
  const ready = (await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: proposal()})).json;
  assert.ok(!ready.preview.notes.some((note) => note.includes('unsupported')), '書けない条件が無ければ注記しない');
  const unread = proposal();
  delete unread.terms.rate;
  unread.unread.push({field: 'terms.rate', reason: '料率が「五分」と書かれていて数字にできない（架空）'});
  const r2 = (await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: unread})).json;
  assert.deepEqual([r2.status, r2.input, r2.preview, paths(r2.needsPerson)], ['needs_person', null, null, ['$.unread[0]']]);
  const word = proposal();
  word.terms.rate.value = '五パーセント';
  const r3 = (await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: word})).json;
  assert.deepEqual([r3.status, r3.valid, r3.input, r3.preview, paths(r3.problems)], ['invalid', false, null, null, ['$.terms.rate.value']]);
});

test('FR-SETL-DEAL-009 予行は DB にも audit_log にも何も書かない（誤り・人が見る・額を出す、のどの場合も）', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  await f.sale('2025-04', 300000);
  const before = await writeMark(f.db);
  const audit = Number((await f.db.get('SELECT COUNT(*) AS n FROM audit_log')).n);
  const unread = proposal();
  delete unread.terms.rate;
  unread.unread.push({field: 'terms.rate', reason: '架空'});
  for (const [who, body] of [['admin', proposal()], ['ai', proposal()], ['ai', unread], ['admin', {format: 'royalty-deal/1'}]]) {
    const response = await f.as[who](`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body});
    assert.equal(response.status, 200, response.text);
  }
  assert.deepEqual(await writeMark(f.db), before);
  assert.equal(Number((await f.db.get('SELECT COUNT(*) AS n FROM audit_log')).n), audit);
  assert.equal(Number((await f.db.get('SELECT COUNT(*) AS n FROM royalty_term_versions WHERE agreement_id=?', [id])).n), 1);
});

test('FR-SETL-DEAL-010 予行は条件版の受け口と同じ権限: 制作担当と財務権限の無い人は 403、別の組織の契約は 404。本文は 64KB まで、JSON でなければ本文を返さずに 400', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  await f.db.run("INSERT INTO projects(id,org_id,code,title,status) VALUES(3,1,'PRJ-RD-SECRET','架空の別案件','active')");
  await f.db.run("INSERT INTO works(id,org_id,project_id,code,title) VALUES(3,1,3,'WRK-RD-SECRET','架空の別作品')");
  const secret = await f.create({workId: 3, agreementCode: 'RD-DIR-SECRET', title: '架空の別作品の監督料'});
  const production = await f.as.login('production@openingnight.invalid');
  const denied = await production(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: proposal()});
  assert.deepEqual([denied.status, denied.json.error], [403, 'ロイヤリティは財務担当の画面です']);
  const editor = await f.as.login('editor@openingnight.invalid');
  assert.equal((await editor(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: proposal()})).status, 200, '作品1の財務権限がある編集担当は通る');
  const noFinance = await editor(`/royalty/agreements/${secret}/terms/preview`, {method: 'POST', body: proposal()});
  assert.deepEqual([noFinance.status, noFinance.json.error], [403, 'この契約の作品の財務権限がありません']);
  const outsider = await f.as.login('outsider@other.invalid');
  const foreign = await outsider(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: proposal()});
  assert.deepEqual([foreign.status, foreign.json.error], [404, '契約が見つかりません']);
  // 本文の大きさ: ちょうど上限は受ける（中身の誤りとして返る）、1バイト超えると 413
  const fill = (bytes) => JSON.stringify({note: 'x'.repeat(bytes - JSON.stringify({note: ''}).length)});
  const edge = await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', raw: fill(DEAL_PREVIEW_MAX_BYTES)});
  assert.deepEqual([edge.status, edge.json.status], [200, 'invalid']);
  const over = await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', raw: fill(DEAL_PREVIEW_MAX_BYTES + 1)});
  assert.deepEqual([over.status, over.json.error], [413, '条件書は 64KB までです。契約1つの条件だけを送ってください']);
  const notJson = await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', raw: '{"format": secret-text'});
  assert.equal(notJson.status, 400);
  assert.doesNotMatch(notJson.text, /secret-text/);
});

test('FR-SETL-DEAL-011 AI のサービストークンは予行・確かめる・ガイドを使え、条件の版を足す受け口は 403 で何も書かない', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const preview = await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: proposal()});
  assert.deepEqual([preview.status, preview.json.status], [200, 'ready']);
  const check = await f.as.ai('/languages/royalty-deal/1/check', {method: 'POST', body: sample});
  assert.deepEqual([check.status, check.json.valid, check.json.problems], [200, true, []]);
  const guide = await f.as.ai('/languages/royalty-deal/1/guide');
  assert.equal(guide.text, await readFile(app('docs/languages/royalty-deal-1.guide.md'), 'utf8'));
  assert.deepEqual((await f.as.ai('/languages/royalty-deal/1/schema')).json, await readJson('docs/languages/royalty-deal-1.schema.json'));
  const before = await writeMark(f.db);
  const append = await f.as.ai(`/royalty/agreements/${id}/terms`, {method: 'POST', body: {...preview.json.input, reason: '架空'}});
  assert.equal(append.status, 403);
  assert.match(append.json.error, /^AI のトークンでは、この受け口（POST \/api\/royalty\/agreements\/\d+\/terms）に書き込めません/);
  assert.deepEqual(await writeMark(f.db), before);
  // 人のログインなら、予行が写した入力で版を足せる（段 B の承認がこの道を通る）
  const human = await f.as.admin(`/royalty/agreements/${id}/terms`, {method: 'POST', body: {...preview.json.input, reason: '覚書（架空）'}});
  assert.equal(human.status, 201, human.text);
});

test('FR-SETL-DEAL-010 予行は、申告された本文の長さ（content-length）が 64KB を超えれば本文を読まずに 413', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const response = await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', raw: '{}', headers: {'content-length': String(DEAL_PREVIEW_MAX_BYTES + 1)}});
  assert.deepEqual([response.status, response.json?.error], [413, '条件書は 64KB までです。契約1つの条件だけを送ってください']);
  // 申告がちょうど上限なら読む（中身の誤りとして返る）
  const edge = await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', raw: '{}', headers: {'content-length': String(DEAL_PREVIEW_MAX_BYTES)}});
  assert.deepEqual([edge.status, edge.json?.status], [200, 'invalid']);
});

test('FR-SETL-DEAL-010 予行の計算の途中の予想外の例外は、例外の文も SQL も出さずに決まった文の 422 で返す', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  await f.sale('2025-04', 300000);
  // 売上を読むところで DB が投げる入口（中身の文を返さないことを見る）
  const failing = new Proxy(f.db, {get(target, key) {
    if (key === 'all') return async (sql, params) => { if (String(sql).includes('FROM sale_lines s')) throw new Error('内部の文 secret-sql SELECT'); return target.all(sql, params); };
    const value = target[key];
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  const app = createApp({db: failing, mode: 'worker', authenticate: async () => ({...await identityForEmail(f.db, 'admin@openingnight.invalid', '', Date.now()), via: 'access', auth_kind: 'person'})});
  const response = await app.request(`/api/royalty/agreements/${id}/terms/preview`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(proposal())});
  const text = await response.text();
  assert.equal(response.status, 422);
  assert.equal(JSON.parse(text).error, '予行の計算で止まりました。条件書と契約を確かめて送り直してください。続くときは管理者に連絡してください');
  assert.doesNotMatch(text, /secret-sql|SELECT/);
});

test('FR-SETL-DEAL-006 1万件の誤りになる本文でも、確かめるだけと予行は問題を先頭50件と残りの数で返す', async (t) => {
  const f = await fixture(t);
  const id = await f.create();
  const many = proposal();
  many.terms.channels.value = Array(10000).fill('x');
  assert.ok(JSON.stringify(many).length < DEAL_PREVIEW_MAX_BYTES);
  const check = (await f.as.ai('/languages/royalty-deal/1/check', {method: 'POST', body: many})).json;
  assert.deepEqual([check.valid, check.problems.length, check.problems.at(-1).path], [false, PROBLEMS_MAX + 1, null]);
  const preview = (await f.as.ai(`/royalty/agreements/${id}/terms/preview`, {method: 'POST', body: many})).json;
  assert.deepEqual([preview.status, preview.problems.length, preview.truncated, preview.preview], ['invalid', PROBLEMS_MAX + 1, {problems: 10000 - PROBLEMS_MAX, needsPerson: 0}, null]);
});
