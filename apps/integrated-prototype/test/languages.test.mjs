// 言語の台帳（src/languages/registry.mjs）・日々スケの言語の定義（src/production/call-sheet-language.mjs）・生成物（docs/languages/）・
// 言語の共通の入口（src/languages/languages-routes.mjs）を確かめる。期待値は docs/requirements/core/ai-languages.md と docs/rules/ai-languages.md から。
// データは架空。ON_TEST_DB=pg で受け口の試験が PostgreSQL で流れる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {openTestDb, writeMark} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {LANGUAGES, LANGUAGE_ID, WRITERS, FITS, findLanguage} from '../src/languages/registry.mjs';
import {CALL_SHEET_LANGUAGE_ID, callSheetJsonSchema} from '../src/production/call-sheet-language.mjs';
import {CALL_SHEET_MINI_SAMPLE} from '../src/production/call-sheet-guide.mjs';
import {checkCallSheetJson} from '../src/production/call-sheet-source-check.mjs';
import {languageArtifacts, staleArtifacts} from '../scripts/build-languages.mjs';
import {CHECK_MAX_BYTES, registerLanguageRoutes} from '../src/languages/languages-routes.mjs';
import {Hono} from 'hono';
import {runWithoutLocalDb} from '../scripts/import-call-sheets.mjs';

const app = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const readJson = async (path) => JSON.parse(await readFile(app(path), 'utf8'));
const demo = await readJson('demo-fixtures/call-sheets/call-sheets-demo.json');
const broken = (change) => { const copy = structuredClone(demo); change(copy); return checkCallSheetJson(copy); };
const at = (problems, path) => problems.filter((p) => p.path === path);

test('FR-CORE-LANG-001 台帳の行は決まった欄をそろえ、識別子は 名前/数字 で重ならない', () => {
  assert.ok(LANGUAGES.length >= 8);
  const ids = LANGUAGES.map((language) => language.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const language of LANGUAGES) {
    assert.match(language.id, LANGUAGE_ID, language.id);
    for (const key of ['name', 'purpose', 'spec', 'checkRef', 'sample']) assert.equal(typeof language[key], 'string', `${language.id} ${key}`);
    assert.ok(WRITERS.includes(language.writer), language.id);
    assert.ok(FITS.includes(language.fit), language.id);
    assert.ok(language.approver === null || (typeof language.approver === 'string' && language.approver.length > 0), language.id);
    assert.ok(language.teach === null || (typeof language.teach.guide === 'boolean' && (language.teach.skill === null || typeof language.teach.skill === 'string')), language.id);
    assert.equal(language.fit === 'full', typeof language.guide === 'function' && typeof language.jsonSchema === 'function', `${language.id} full だけがガイドと形を持つ`);
    assert.equal(language.fit === 'full', language.teach?.guide === true, `${language.id} full だけがガイドで教える`);
  }
  assert.equal(findLanguage('call-sheet/1').fit, 'full');
  assert.equal(findLanguage('call-sheet/2'), null);
  for (const bad of ['call-sheet', 'Call-Sheet/1', 'call-sheet/0', 'call-sheet/1.0', 'call_sheet/1']) assert.doesNotMatch(bad, LANGUAGE_ID, bad);
});

test('FR-CORE-LANG-002 どの言語も仕様の正本と見本が実在し、確かめる関数は関数で、見本を通すと問題0', async () => {
  for (const language of LANGUAGES) {
    assert.ok(existsSync(app(language.spec)), `${language.id} spec ${language.spec}`);
    assert.ok(existsSync(app(language.sample)), `${language.id} sample ${language.sample}`);
    const [file, name] = language.checkRef.split('#');
    assert.equal(typeof (await import(`../${file}`))[name], 'function', `${language.id} ${language.checkRef}`);
    assert.equal(typeof language.check, 'function', language.id);
    assert.deepEqual(await language.check(await readJson(language.sample)), [], language.id);
  }
});

test('FR-CORE-LANG-002 台帳の確かめる関数は、壊した見本で問題を返す（包み方で誤りを捨てていない）', async () => {
  const breakers = {
    'call-sheet/1': (d) => { d.sheets[0].weekday = '火'; },
    'royalty-deal/1': (d) => { d.terms.rate.value = '五パーセント'; },
    'budget-read/1': (d) => { d.kind = 'other'; },
    'sales-report-mapping/1': (d) => { d.mappings = d.mappings.filter((m) => m.target !== 'tax_amount'); },
    'workbench-steps/1': (d) => { d.steps[0].operation = 'drop_table'; },
    'royalty-terms/1': (d) => { delete d.clauseReference; },
    'shoot-ai-results/1': (d) => { d.scenes[0].second.reading = 'maybe'; },
    'actual-lines/1': (d) => { d.lines[0].categoryCode = 'Z'; },
    'props-import/1': (d) => { d.items[1].key = d.items[0].key; },
  };
  assert.deepEqual(Object.keys(breakers).sort(), LANGUAGES.map((l) => l.id).sort());
  for (const language of LANGUAGES) {
    const document = await readJson(language.sample);
    breakers[language.id](document);
    const problems = await language.check(document);
    assert.ok(problems.length >= 1, language.id);
    for (const p of problems) assert.ok(typeof p.message === 'string' && p.message.length > 0 && 'path' in p && 'allowed' in p, language.id);
  }
});

test('FR-CORE-LANG-003 生成物（形とガイド）は定義と合い、定義を1か所変えると古いと分かる', () => {
  assert.deepEqual(staleArtifacts(), []);
  const full = LANGUAGES.filter((language) => language.fit === 'full');
  assert.deepEqual(languageArtifacts().map((a) => a.path).sort(), full.flatMap((l) => [l.artifacts.schema, l.artifacts.guide]).sort());
  // 入れ子の欄（一番外の欄のうち、中に欄を持つオブジェクト）の説明文は、形とガイドの欄の一覧の両方に出る。
  // full の言語ごとに最初の入れ子の欄の説明文を1か所変えた写しで作ると、形とガイドの両方が古いと分かる（日々スケは work、条件書は source）
  const nested = (schema) => Object.keys(schema.properties).find((key) => schema.properties[key].type === 'object' && schema.properties[key].properties && schema.properties[key].description);
  for (const language of full) assert.ok(nested(language.jsonSchema()), `${language.id} に入れ子の欄がある`);
  assert.equal(nested(findLanguage(CALL_SHEET_LANGUAGE_ID).jsonSchema()), 'work');
  const changed = full.map((language) => {
    const key = nested(language.jsonSchema());
    const text = language.jsonSchema().properties[key].description;
    assert.ok(language.guide().includes(`### $.${key}\n\n${text}`), `${language.id} の ${key} の説明文がガイドの欄の一覧に出る`);
    return {...language, jsonSchema: () => {
      const schema = language.jsonSchema();
      schema.properties[key].description = `${text}（変えた）`;
      return schema;
    }, guide: () => language.guide().replace(text, `${text}（変えた）`)};
  });
  assert.deepEqual(staleArtifacts(languageArtifacts(changed)).sort(), full.flatMap((l) => [l.artifacts.schema, l.artifacts.guide]).sort());
});

test('FR-CORE-LANG-003 ガイドは定義から作る節と手で書く節を分け、欄の一覧に定義のすべての欄と許される値が出る', () => {
  const guide = findLanguage(CALL_SHEET_LANGUAGE_ID).guide();
  for (const heading of ['## 書く順番（手で書く節）', '## よくある誤り（手で書く節）', '## 言語に入れないもの（定義の隣の一覧から作る節）', '## 欄の一覧（定義から作る節）', '## 小さな見本']) {
    assert.ok(guide.includes(heading), heading);
  }
  const schema = callSheetJsonSchema();
  const sheet = schema.properties.sheets.items;
  for (const key of [...Object.keys(schema.properties), ...Object.keys(sheet.properties), ...sheet.properties.rows.items.anyOf.flatMap((o) => Object.keys(o.properties))]) {
    assert.ok(guide.includes(`| \`${key}\` |`), key);
  }
  assert.ok(guide.includes('"move"・"meal"・"wrap"・"prep"・"other" のどれか'));
  assert.ok(guide.includes('"日"・"月"・"火"・"水"・"木"・"金"・"土" のどれか'));
  assert.ok(guide.includes('お金（ギャラ・費用'));
  // ガイドの小さな見本は、確かめるに通ると問題0
  assert.deepEqual(checkCallSheetJson(structuredClone(CALL_SHEET_MINI_SAMPLE)), []);
  assert.ok(guide.includes(JSON.stringify(CALL_SHEET_MINI_SAMPLE, null, 2)));
});

test('FR-CORE-LANG-004 日々スケの定義はどのオブジェクトも知らない欄を断り、欄ごとに説明文を持つ', () => {
  const objects = [];
  const walk = (node, where) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'object' && node.properties) {
      objects.push(where);
      assert.equal(node.additionalProperties, false, where);
      for (const [key, child] of Object.entries(node.properties)) assert.ok(child.description, `${where}.${key} の説明文`);
    }
    for (const [key, child] of Object.entries(node)) if (typeof child === 'object') walk(child, `${where}/${key}`);
  };
  walk(callSheetJsonSchema(), '$');
  assert.equal(objects.length, 9);
  assert.equal(callSheetJsonSchema().$id, 'call-sheet/1');
});

test('FR-CORE-LANG-004 FR-CORE-LANG-005 知らない欄は誤りで、場所・何が悪いか・使える欄で返る（どの階層でも）', () => {
  assert.deepEqual(checkCallSheetJson(demo), []);
  const cases = [
    [(d) => { d.fee = 1; }, '$.fee', 'fee', null, null],
    [(d) => { d.work.budget = 1; }, '$.work.budget', 'work.budget', null, null],
    [(d) => { d.characters[1].guarantee = 30000; }, '$.characters[1].guarantee', 'characters[2].guarantee', null, null],
    [(d) => { d.locations[0].floor = '2F'; }, '$.locations[0].floor', 'locations[1].floor', null, null],
    [(d) => { d.sheets[1].lunch = 30; }, '$.sheets[1].lunch', 'lunch', 'day1-final.pdf', null],
    [(d) => { d.sheets[0].rows[1].cast = ['aoi']; }, '$.sheets[0].rows[1].cast', 'cast', 'day1-draft.pdf', '2行目'],
    [(d) => { d.sheets[2].rows[1].dn = 'D'; }, '$.sheets[2].rows[1].dn', 'dn', 'day2-draft.pdf', '2行目'],
    [(d) => { d.sheets[0].calls[0].car = '1号車'; }, '$.sheets[0].calls[0].car', 'car', 'day1-draft.pdf', '入り1'],
  ];
  for (const [change, path, field, sheet, row] of cases) {
    const problems = broken(change);
    assert.equal(problems.length, 1, path);
    const [p] = problems;
    assert.deepEqual({path: p.path, field: p.field, sheet: p.sheet, row: p.row}, {path, field, sheet, row});
    assert.match(p.message, /^知らない欄「[^」]+」がある/);
    assert.match(p.allowed, /^使える欄: /);
  }
  assert.equal(broken((d) => { d.sheets[0].rows[1].cast = ['aoi']; })[0].allowed, '使える欄: slot・label・start・end・s・again');
  assert.equal(broken((d) => { d.sheets[2].rows[1].dn = 'D'; })[0].allowed, '使える欄: s・again・label・start・end・cast・team・slot');
});

test('FR-CORE-LANG-005 いまの決まりの誤りにも path と allowed が付く（役のキー・曜日・行の種類・時刻の前後）', () => {
  const [cast] = broken((d) => { d.sheets[0].rows[0].cast = ['aoi', 'nobody']; });
  assert.deepEqual(cast, {sheet: 'day1-draft.pdf', row: '1行目', field: 'cast', message: '役 nobody が characters・groups にない',
    path: '$.sheets[0].rows[0].cast', allowed: 'characters の key（aoi・ren・kaede・sora・ex_crowd）、または @グループ名（@架空バンド）'});
  const [weekday] = broken((d) => { d.sheets[0].weekday = '火'; });
  assert.deepEqual([weekday.path, weekday.allowed], ['$.sheets[0].weekday', '"月"']);
  const [place] = broken((d) => { d.sheets[2].calls[1].place = 'nowhere'; });
  assert.deepEqual([place.path, place.allowed], ['$.sheets[2].calls[1].place', 'locations の key（park・station）']);
  const [kind] = broken((d) => { d.sheets[0].rows.push({label: '何か'}); });
  assert.equal(kind.path, '$.sheets[0].rows[3]');
  assert.match(kind.allowed, /シーンの行.*帯の行.*2回目の行/);
  const [end] = broken((d) => { d.sheets[1].rows[0].end = '08:30'; });
  assert.deepEqual([end.path, end.allowed], ['$.sheets[1].rows[0].end', '始まり 09:00 より後の時刻']);
  const [group] = broken((d) => { d.groups['架空バンド'].push('nobody'); });
  assert.equal(group.path, '$.groups["架空バンド"]');
  // 形の決まりの許される値は定義から（null を許す欄は「か null」まで）
  const [pages] = broken((d) => { d.sheets[0].rows[0].pages = '1.5'; });
  assert.deepEqual([pages.path, pages.allowed], ['$.sheets[0].rows[0].pages', '0 以上の数か null']);
  const [root] = checkCallSheetJson(null);
  assert.equal(root.path, '$');
  assert.match(root.allowed, /必ず書く欄: work・characters・locations・sheets/);
});

test('FR-CORE-LANG-004 FR-CORE-LANG-005 定義だけが見る誤りは日本語の直せる文で返り、選べる値は並べる（英語の文を返さない）', () => {
  const problems = [
    ...broken((d) => { d.characters[0].extra = 'yes'; }),
    ...broken((d) => { d.locations[1].address = 12; }),
    ...broken((d) => { d.note = ['x']; }),
    ...broken((d) => { d.sheets[0].notes = null; d.sheets[0].calls[0].who = ['@架空バンド', '']; }),
  ];
  assert.deepEqual(problems.map((p) => [p.path, p.message, p.allowed]), [
    ['$.characters[0].extra', '型が違う（いまは文字）', 'true か false か null'],
    ['$.locations[1].address', '型が違う（いまは数）', '文字か null'],
    ['$.note', '型が違う（いまは配列）', '文字か null'],
    ['$.sheets[0].calls[0].who', '役のキーは空でない文字にする', '空でない文字の配列（1個以上）'],
  ]);
  for (const p of problems) assert.doesNotMatch(`${p.message} ${p.allowed}`, /Invalid|expected|received|Unrecognized/);
});

test('FR-CORE-LANG-004 定義と手書きの決まりが同じ場所を指すときは1件だけ出し、いまの決まりの件数を変えない', () => {
  // いまの試験が件数で見ている形（取り込みの先頭の検査の2件）
  assert.equal(broken((d) => { d.sheets[0].weekday = '火'; d.sheets[1].rows[0].cast = ['nobody']; }).length, 2);
  assert.equal(broken((d) => { d.sheets[2].rows[0].s = []; }).length, 1);
  assert.equal(broken((d) => { d.sheets[0].rows[0].start = '9:00'; }).length, 1);
  assert.deepEqual(at(broken((d) => { delete d.characters; }), '$.characters').map((p) => p.message), ['characters（役）の配列がない']);
  assert.equal(checkCallSheetJson(null).length, 1);
  // 定義の誤り（帯の種類の選べる値）が手書きの誤りと同じ場所なら手書きの文が残る
  const [slot] = broken((d) => { d.sheets[0].rows[1].slot = 'lunch'; });
  assert.equal(slot.message, '帯の種類 "lunch" は move・meal・wrap・prep・other のどれかにする');
  assert.equal(slot.allowed, '"move"・"meal"・"wrap"・"prep"・"other" のどれか');
});

test('FR-CORE-LANG-005 検査だけの道具（import-call-sheets.mjs --check-only）は誤りに場所と許される値を添えて出す', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'call-sheet-language-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const bad = structuredClone(demo);
  bad.locations[0].elevator = 'あり';
  await writeFile(join(dir, 'bad.json'), JSON.stringify(bad));
  const err = [];
  const io = {env: {}, fetchImpl: async () => { throw new Error('呼ばない'); }, stdout: () => {}, stderr: (line) => err.push(line)};
  assert.equal((await runWithoutLocalDb(['--check-only', '--source', join(dir, 'bad.json')], io)).code, 1);
  assert.deepEqual(err, ['日々スケの JSON に 1 件の問題があるので取り込まない:',
    '- locations[1].elevator: 知らない欄「elevator」がある。この言語に無い欄は書かない（場所 $.locations[0].elevator。許される値: 使える欄: key・name・address・green_room・parking・note）']);
});

// main の手書きの検査が absent（undefined か null）で許していた欄。どれも main の版（git の origin/main の call-sheet-source-check.mjs）で問題0なのを確かめて写した
const NULL_CASES = {
  '最上位の note・groups': (d) => { d.note = null; d.groups = null; },
  '役の short・actor・group・note・extra': (d) => { Object.assign(d.characters[0], {short: null, actor: null, group: null, note: null, extra: null}); },
  'ロケ地の address・green_room・parking・note': (d) => { Object.assign(d.locations[0], {address: null, green_room: null, parking: null, note: null}); },
  '枚の originPath・state・weather・departure・notes・日の出と日の入り': (d) => { Object.assign(d.sheets[0], {originPath: null, state: null, weather: null, departure: null, notes: null, sunrise: null, sunset: null}); },
  'シーンの行の start・end・cast・pages・dn・dnLabel・head・synopsis・team・note・slot・again': (d) => {
    Object.assign(d.sheets[0].rows[0], {start: null, end: null, cast: null, pages: null, dn: null, dnLabel: null, head: null, synopsis: null, team: null, note: null, slot: null, again: null});
  },
  '帯の行の start・end・s・again': (d) => { Object.assign(d.sheets[0].rows[1], {start: null, end: null, s: null, again: null}); },
  '入りの time・ready・place・label・placeNote・note': (d) => { Object.assign(d.sheets[0].calls[0], {time: null, ready: null, place: null, label: null, placeNote: null, note: null}); },
};

test('FR-CORE-LANG-004 前の検査が null で許していた欄は、いまも null で問題0（行の種類を分ける欄も含む）', () => {
  for (const [name, change] of Object.entries(NULL_CASES)) {
    const doc = structuredClone(CALL_SHEET_MINI_SAMPLE);
    doc.sheets[0].rows.push({s: ['2'], again: true, label: '2回目（架空）', start: '14:00', end: '14:30', cast: ['hana']});
    change(doc);
    assert.deepEqual(checkCallSheetJson(doc), [], name);
  }
  // 2回目の行の start・end・cast・slot
  const again = structuredClone(demo);
  Object.assign(again.sheets[2].rows[1], {start: null, end: null, cast: null, slot: null});
  assert.deepEqual(checkCallSheetJson(again), []);
  // null の種類の欄があっても、書いた種類の行として読む（帯の slot と label を書き、s を null にした行は帯の行）
  const [mixed] = broken((d) => { d.sheets[0].rows[1] = {slot: 'meal', label: '休憩', s: null, cast: ['aoi']}; });
  assert.deepEqual([mixed.path, mixed.allowed], ['$.sheets[0].rows[1].cast', '使える欄: slot・label・start・end・s・again']);
});

test('FR-CORE-LANG-005 深すぎる入れ子の値でも例外を出さず、値は「深すぎて表示できない」で返る', () => {
  let deep = '"x"';
  for (let i = 0; i < 100000; i += 1) deep = `[${deep}]`;
  const nested = JSON.parse(deep);
  for (const [where, change] of [['$.sheets[0].weekday', (d) => { d.sheets[0].weekday = nested; }], ['$.sheets[0].date', (d) => { d.sheets[0].date = nested; }],
    ['$.sheets[0].rows[1].slot', (d) => { d.sheets[0].rows[1].slot = nested; }], ['$.sheets[0].sunrise', (d) => { d.sheets[0].sunrise = nested; }],
    ['$.sheets[0].calls[1].place', (d) => { d.sheets[0].calls[1].place = nested; }], ['$.groups["架空バンド"]', (d) => { d.groups['架空バンド'].push(nested); }]]) {
    const problems = broken(change);
    const here = at(problems, where);
    assert.ok(here.length >= 1, where);
    assert.ok(here.some((p) => p.message.includes('（深すぎて表示できない）')), where);
  }
  // 長い文字は切って載せる
  const [long] = broken((d) => { d.sheets[0].weekday = 'あ'.repeat(5000); });
  assert.ok(long.message.length < 200);
  assert.match(long.message, /…（5002字）/);
});

test('FR-CORE-LANG-005 許される値に正規表現を出さず、定義の持つ人の読める形の名前を出す（ガイドの「形」も同じ）', () => {
  const [start] = broken((d) => { d.sheets[0].calls[0].time = 9; });
  assert.equal(start.allowed, '時刻 HH:MM（00:00〜23:59。例 "09:00"）か null');
  const guide = findLanguage(CALL_SHEET_LANGUAGE_ID).guide();
  assert.doesNotMatch(guide, /\^\(\[01\]|\\d\{4\}|\.pdf\$/);
  assert.ok(guide.includes('| `date` | 必ず | 暦に実在する YYYY-MM-DD（例 "2026-11-02"） |'));
});

test('FR-CORE-LANG-002 台帳に載せただけの言語も、中身が null の配列や JS の実行の誤りで英語の文を返さない', async () => {
  const cases = [
    ['workbench-steps/1', {rows: [null], steps: []}, '$.rows[0]', 'オブジェクトにする'],
    ['sales-report-mapping/1', {mappings: [null]}, '$.mappings[0]', 'オブジェクトにする'],
    ['props-import/1', {items: [null]}, '$.items[0]', 'オブジェクトにする'],
    ['workbench-steps/1', {rows: [{a: 1}]}, '$.steps', 'steps の配列がない'],
    ['workbench-steps/1', [], '$', '一番外はオブジェクトにする'],
  ];
  for (const [id, document, path, message] of cases) {
    const problems = await findLanguage(id).check(document);
    assert.deepEqual(problems.map((p) => [p.path, p.message]), [[path, message]], id);
  }
  // 検査が意図して投げた日本語の文はそのまま、JS の実行の誤り（並べ替えの by が配列でない）は見本を指す固定の文
  assert.deepEqual((await findLanguage('workbench-steps/1').check({rows: [{a: 1}], steps: [{operation: 'select', parameters: {columns: ['b']}}]})).map((p) => p.message), ['列がありません: b']);
  const runtime = await findLanguage('workbench-steps/1').check({rows: [{a: 1}, {a: 2}], steps: [{operation: 'sort', parameters: {by: 5}}]});
  assert.deepEqual(runtime, [{path: null, message: '形が違う。見本（demo-fixtures/languages/workbench-steps-1.json）を見て書き直す', allowed: '見本 demo-fixtures/languages/workbench-steps-1.json と同じ形'}]);
  for (const language of LANGUAGES) {
    for (const document of [null, [], 'x', 1, {}, {rows: [null], steps: [null], items: [null], mappings: [null], lines: [null], scenes: [null], sheets: [null]}]) {
      for (const p of await language.check(document)) assert.doesNotMatch(p.message, /Cannot read|is not|undefined|null \(reading/, `${language.id} ${JSON.stringify(document)}`);
    }
  }
  assert.deepEqual(LANGUAGES.filter((l) => l.firstProblemOnly).map((l) => l.id).sort(), ['sales-report-mapping/1', 'workbench-steps/1']);
});

// ---- 受け口 ----

async function harness(t) {
  const db = await openTestDb({t});
  const local = createApp({db, mode: 'local'});
  const login = async (email) => (await local.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})})).headers.get('set-cookie').split(';')[0];
  const service = createApp({db, mode: 'worker', authenticate: async () => ({...await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now()), via: 'service_token', auth_kind: 'service_token'})});
  const caller = (target, cookie) => async (path, {method = 'GET', body} = {}) => {
    const response = await target.request(`/api${path}`, {method, headers: {...(cookie ? {cookie} : {}), ...(body === undefined ? {} : {'content-type': 'application/json'})}, body});
    const text = await response.text();
    return {status: response.status, type: response.headers.get('content-type'), text, json: (() => { try { return JSON.parse(text); } catch { return null; } })()};
  };
  return {db, admin: caller(local, await login('admin@openingnight.invalid')), production: caller(local, await login('production@openingnight.invalid')),
    ai: caller(service, null), anonymous: caller(local, null)};
}

test('FR-CORE-LANG-006 一覧・ガイド・形は人のログインと AI のサービストークンの両方が、役割を問わずに読める', async (t) => {
  const h = await harness(t);
  for (const who of [h.admin, h.production, h.ai]) {
    const list = await who('/languages');
    assert.equal(list.status, 200);
    assert.deepEqual(list.json.languages.map((l) => l.id), LANGUAGES.map((l) => l.id));
    const row = list.json.languages.find((l) => l.id === 'call-sheet/1');
    assert.deepEqual([row.fit, row.guide, row.schema, row.checkPath], ['full', '/api/languages/call-sheet/1/guide', '/api/languages/call-sheet/1/schema', '/api/languages/call-sheet/1/check']);
    assert.equal(list.json.languages.find((l) => l.id === 'actual-lines/1').guide, null);
    assert.equal(list.json.languages.find((l) => l.id === 'workbench-steps/1').firstProblemOnly, true);
    assert.equal(row.eval, 'eval/languages/call-sheet-1');
    const guide = await who('/languages/call-sheet/1/guide');
    assert.equal(guide.status, 200);
    assert.match(guide.type, /^text\/markdown/);
    assert.equal(guide.text, await readFile(app('docs/languages/call-sheet-1.guide.md'), 'utf8'));
    const schema = await who('/languages/call-sheet/1/schema');
    assert.equal(schema.status, 200);
    assert.match(schema.type, /^application\/schema\+json/);
    assert.deepEqual(schema.json, await readJson('docs/languages/call-sheet-1.schema.json'));
  }
  assert.equal((await h.anonymous('/languages')).status, 401);
});

test('FR-CORE-LANG-006 台帳に載せただけの言語のガイドと形は「まだ無い」404、台帳に無い言語は 404', async (t) => {
  const h = await harness(t);
  for (const what of ['guide', 'schema']) {
    const listed = await h.ai(`/languages/actual-lines/1/${what}`);
    assert.equal(listed.status, 404);
    assert.match(listed.json.error, /^actual-lines\/1 の.+はまだ無い（台帳に載せただけの言語）/);
    assert.equal(listed.json.fit, 'listed');
    const missing = await h.ai(`/languages/call-sheet/9/${what}`);
    assert.equal(missing.status, 404);
    assert.match(missing.json.error, /台帳に無い言語/);
  }
  assert.equal((await h.ai('/languages/nothing/1/check', {method: 'POST', body: '{}'})).status, 404);
});

test('FR-CORE-LANG-007 確かめるだけは見本を通し、壊した見本の誤りを場所・理由・許される値で返し、何も書かず本文をログに出さない', async (t) => {
  const h = await harness(t);
  const logged = [];
  for (const level of ['log', 'error', 'warn', 'info']) t.mock.method(console, level, (...args) => logged.push(args.map(String).join(' ')));
  const before = await writeMark(h.db);
  const pass = await h.ai('/languages/call-sheet/1/check', {method: 'POST', body: JSON.stringify(demo)});
  assert.equal(pass.status, 200);
  assert.deepEqual(pass.json, {ok: true, id: 'call-sheet/1', fit: 'full', valid: true, firstProblemOnly: false, problems: [], needsPerson: []});
  const bad = structuredClone(demo);
  bad.sheets[0].rows[0].secretFee = 50000;
  bad.sheets[0].rows[0].cast = ['aoi', 'ghost-role'];
  bad.sheets[1].weekday = '月曜';
  const fail = await h.production('/languages/call-sheet/1/check', {method: 'POST', body: JSON.stringify(bad)});
  assert.equal(fail.status, 200);
  assert.equal(fail.json.valid, false);
  const byPath = Object.fromEntries(fail.json.problems.map((p) => [p.path, p]));
  assert.deepEqual(Object.keys(byPath).sort(), ['$.sheets[0].rows[0].cast', '$.sheets[0].rows[0].secretFee', '$.sheets[1].weekday']);
  assert.match(byPath['$.sheets[0].rows[0].secretFee'].message, /知らない欄「secretFee」/);
  assert.match(byPath['$.sheets[0].rows[0].secretFee'].allowed, /^使える欄: s・dn・/);
  assert.equal(byPath['$.sheets[0].rows[0].cast'].message, '役 ghost-role が characters・groups にない');
  assert.match(byPath['$.sheets[0].rows[0].cast'].allowed, /aoi・ren・kaede・sora・ex_crowd/);
  assert.match(byPath['$.sheets[1].weekday'].message, /曜日 "月曜"/);
  assert.equal(byPath['$.sheets[1].weekday'].allowed, '"月"');
  // 台帳に載せただけの言語も確かめるだけは使える
  const listed = await h.ai('/languages/actual-lines/1/check', {method: 'POST', body: JSON.stringify({lines: [{spentOn: '2026-12-01'}]})});
  assert.equal(listed.status, 200);
  assert.equal(listed.json.valid, false);
  assert.ok(listed.json.problems.some((p) => p.path === '$.lines[0].categoryCode'));
  assert.deepEqual(await writeMark(h.db), before);
  assert.ok(!logged.some((line) => line.includes('ghost-role') || line.includes('secretFee')), logged.join('\n'));
});

test('FR-CORE-LANG-011 確かめるだけは人が見るもの（needsPerson）を problems と別に返し、valid は形の誤りが無いことだけを表す。人が見るものを持たない言語は []', async (t) => {
  const h = await harness(t);
  // どの言語の台帳の行も、見本では人が見るものが無い
  for (const language of LANGUAGES) assert.deepEqual(await language.needsPerson(await readJson(language.sample)), [], language.id);
  const deal = await readJson('demo-fixtures/languages/royalty-deal-1.json');
  deal.unsupported.push({clause: '第6条4項', page: 5, summary: '売上の累計が1億円を超えた月から料率を上げる（架空）'});
  delete deal.terms.minPayment;
  deal.unread.push({field: 'terms.minPayment', reason: '下限の額が黒塗りで読めない（架空）'});
  const response = await h.ai('/languages/royalty-deal/1/check', {method: 'POST', body: JSON.stringify(deal)});
  assert.equal(response.status, 200);
  assert.deepEqual([response.json.valid, response.json.problems], [true, []]);
  assert.deepEqual(response.json.needsPerson.map((p) => p.path), ['$.unread[0]', '$.unsupported[0]']);
  assert.match(response.json.needsPerson[1].message, /この言語で書けない条件がある/);
  // 形の誤りがあれば valid は false（人が見るものとは別）
  deal.terms.rate.value = '五%';
  const broken = (await h.ai('/languages/royalty-deal/1/check', {method: 'POST', body: JSON.stringify(deal)})).json;
  assert.deepEqual([broken.valid, broken.problems.map((p) => p.path)], [false, ['$.terms.rate.value']]);
  // 人が見るものを持たない言語は空の配列
  const listed = (await h.ai('/languages/actual-lines/1/check', {method: 'POST', body: JSON.stringify(await readJson('demo-fixtures/languages/actual-lines-1.json'))})).json;
  assert.deepEqual([listed.valid, listed.needsPerson], [true, []]);
});

test('FR-CORE-LANG-007 確かめるだけの本文は 256KB まで、JSON でなければ本文を返さずに 400、ログインしていなければ 401', async (t) => {
  const h = await harness(t);
  // ちょうど上限の本文は受ける（中身の誤りとして返る）、1バイト超えると 413
  const fill = (bytes) => JSON.stringify({note: 'x'.repeat(bytes - JSON.stringify({note: ''}).length)});
  assert.equal(new TextEncoder().encode(fill(CHECK_MAX_BYTES)).byteLength, CHECK_MAX_BYTES);
  const edge = await h.ai('/languages/call-sheet/1/check', {method: 'POST', body: fill(CHECK_MAX_BYTES)});
  assert.equal(edge.status, 200);
  assert.equal(edge.json.valid, false);
  const over = await h.ai('/languages/call-sheet/1/check', {method: 'POST', body: fill(CHECK_MAX_BYTES + 1)});
  assert.equal(over.status, 413);
  assert.match(over.json.error, /256KB まで/);
  const notJson = await h.ai('/languages/call-sheet/1/check', {method: 'POST', body: '{"work": secret-text'});
  assert.equal(notJson.status, 400);
  assert.equal(notJson.json.error, '本文が JSON として読めません。書いた JSON をそのまま送ってください');
  assert.doesNotMatch(notJson.text, /secret-text/);
  assert.equal((await h.anonymous('/languages/call-sheet/1/check', {method: 'POST', body: JSON.stringify(demo)})).status, 401);
});

test('FR-CORE-LANG-007 深すぎる入れ子の本文でも 500 にならず、確かめる関数が投げても固定の文の 422 で、本文も例外の文もログに出さない', async (t) => {
  const h = await harness(t);
  const logged = [];
  for (const level of ['log', 'error', 'warn', 'info']) t.mock.method(console, level, (...args) => logged.push(args.map(String).join(' ')));
  let deep = '"secret-deep"';
  for (let i = 0; i < 100000; i += 1) deep = `[${deep}]`;
  for (const body of [`{"sheets":[{"weekday":${deep}}]}`, `{"sheets":[{"date":${deep}}]}`, `{"sheets":[{"rows":[{"slot":${deep}}]}]}`, `{"sheets":[{"sunrise":${deep}}]}`]) {
    assert.ok(body.length < CHECK_MAX_BYTES);
    const response = await h.ai('/languages/call-sheet/1/check', {method: 'POST', body});
    assert.equal(response.status, 200);
    assert.equal(response.json.valid, false);
    assert.doesNotMatch(response.text, /secret-deep/);
  }
  // 確かめる関数が投げたとき（台帳に将来足す言語にも効くよう、受け口の包みで止める）。台帳の行を差し替えた一覧で受け口を作る
  const throwing = LANGUAGES.map((language) => (language.id === 'props-import/1' ? {...language, check: async () => { throw new Error('内部の文 secret-stack'); }} : language));
  const app = new Hono();
  app.use('/api/*', async (c, next) => { c.set('identity', {org_id: 1, user_id: 1, role: 'admin'}); await next(); });
  registerLanguageRoutes(app, {bad: (c, message, status = 400) => c.json({ok: false, error: message}, status), languages: throwing});
  const response = await app.request('/api/languages/props-import/1/check', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({items: []})});
  const thrown = {status: response.status, json: await response.json()};
  assert.equal(thrown.status, 422);
  assert.deepEqual(thrown.json, {ok: false, error: 'props-import/1 の確かめる途中で止まった。本文を見本（demo-fixtures/props/props-demo.json）の形に近づけて送り直す', id: 'props-import/1'});
  assert.ok(!logged.some((line) => line.includes('secret-deep') || line.includes('secret-stack')), logged.join('\n'));
});
