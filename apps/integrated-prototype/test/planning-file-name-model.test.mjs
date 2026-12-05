// 企画書・売上試算のファイル名の決まり（純関数）。すべて架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanNamePart, namedPlanningDocuments, namedRevisions, nextPlanningVersion, parsePlanningFileName, planningFileName, planningKindForLocation}
  from '../src/planning/kikaku/planning-file-name-model.mjs';

test('FR-PLAN-KIKAKU-058 決まりの名前を読み、題名・宛先に _ や「企画書」が入っても位置を取り違えない', () => {
  assert.deepEqual(parsePlanningFileName('ORG-K9-SAMPLE_題名A(仮)_企画書_v13_20261204.pptx'),
    {code: 'ORG-K9-SAMPLE', title: '題名A(仮)', kind: 'deck', version: 13, date: '2026-12-04', to: null, ext: 'pptx'});
  assert.deepEqual(parsePlanningFileName('KK-2026-99_題名_企画書_の続き_企画書_v02_20261130_宛先A.PDF'),
    {code: 'KK-2026-99', title: '題名_企画書_の続き', kind: 'deck', version: 2, date: '2026-11-30', to: '宛先A', ext: 'pdf'});
  assert.equal(parsePlanningFileName('ORG-K9-SAMPLE_題名_売上試算_v100_20261201.xlsx').version, 100);
  assert.equal(parsePlanningFileName('ORG-K9-SAMPLE_題名_売上試算_v01_20261201.xlsx').kind, 'trial');
  // NFD で来ても NFC で読む
  assert.equal(parsePlanningFileName('ORG-K9-SAMPLE_ガ_企画書_v01_20261201.pptx'.normalize('NFD')).title, 'ガ');
});

test('FR-PLAN-KIKAKU-058 決まりから外れた名前は読まない（いまのドライブにある形の架空の例）', () => {
  for (const name of [
    '題名A(仮)_企画書_v12_20261202.pptx', // 案件コードが無い
    '題名A(仮)_企画書_20261204_v13.pptx', // 版と日付の順が逆・コードが無い
    'ORG-K9-SAMPLE_題名A_企画書_20261204_v13.pptx', // 順が逆
    'ORG-K9-SAMPLE_題名A_企画書_v9_20261204.pptx', // 版が1桁
    'ORG-K9-SAMPLE_題名A_企画書_v00_20261204.pptx', // 版0
    'ORG-K9-SAMPLE_題名A_企画書_v01_20261332.pptx', // 実在しない日
    'ORG-K9-SAMPLE__企画書_v01_20261201.pptx', // 題名が空
    'ORG-K9-SAMPLE_題名A_企画書_v01_20261201_.pptx', // 宛先が空
    'ORG-K9-SAMPLE_題名A_企画書_v01_20261201', // 拡張子が無い
    'org-k9-sample_題名A_企画書_v01_20261201.pptx', // 小文字のコード
    'ORG_題名A_企画書_v01_20261201.pptx', // ハイフンの無いコード
    'ORG-K9-SAMPLE_題名A_台本_v01_20261201.pdf', // 種類が違う
    null,
  ]) assert.equal(parsePlanningFileName(name), null, String(name));
});

test('FR-PLAN-KIKAKU-058 名前を作ると読み戻せ、置き場に使えない文字を除き、部品が足りなければ止める', () => {
  const name = planningFileName({code: 'ORG-K9-SAMPLE', title: ' 題名#A?(仮) ', kind: 'deck', version: 3, date: '2026-12-04', to: '宛先_A 御中', ext: '.PPTX'});
  assert.equal(name, 'ORG-K9-SAMPLE_題名A(仮)_企画書_v03_20261204_宛先 A 御中.pptx');
  assert.deepEqual(parsePlanningFileName(name), {code: 'ORG-K9-SAMPLE', title: '題名A(仮)', kind: 'deck', version: 3, date: '2026-12-04', to: '宛先 A 御中', ext: 'pptx'});
  assert.equal(planningFileName({code: 'ORG-K9-SAMPLE', title: '題名', kind: 'trial', version: 12, date: '20261204', ext: 'xlsx'}), 'ORG-K9-SAMPLE_題名_売上試算_v12_20261204.xlsx');
  assert.equal(cleanNamePart('a/b\\c:d*e"f<g>h|i%j'), 'abcdefghij');
  const base = {code: 'ORG-K9-SAMPLE', title: '題名', kind: 'deck', version: 1, date: '2026-12-04', ext: 'pptx'};
  for (const bad of [{code: 'org'}, {kind: 'script'}, {version: 0}, {version: 1.5}, {date: '2026-02-30'}, {title: '#?'}, {ext: ''}])
    assert.throws(() => planningFileName({...base, ...bad}), Error, JSON.stringify(bad));
});

test('FR-PLAN-KIKAKU-058 置き場の種類は F01-01_企画書・F01-02_売上試算 の直下と past/ だけ', () => {
  assert.equal(planningKindForLocation('current/ORG/F01_企画/未公開_題名/F01-01_企画書/a.pptx'), 'deck');
  assert.equal(planningKindForLocation('current/ORG/F01_企画/未公開_題名/F01-01_企画書/past/a.pptx'), 'deck');
  assert.equal(planningKindForLocation('G:\\マイドライブ\\openingnight\\ORG\\F01_企画\\未公開_題名\\F01-02_売上試算\\a.xlsx'), 'trial');
  assert.equal(planningKindForLocation('current/ORG/F01_企画/未公開_題名/F01-01_企画書/01_古い版/a.pptx'), null);
  assert.equal(planningKindForLocation('versions/ORG/F01_企画/未公開_題名/F01-01_企画書/a.pptx/20261204-100000_0123456789ab.pptx'), null);
  assert.equal(planningKindForLocation('current/ORG/F01_企画/未公開_題名/F01-03_予算書作成/a.xlsx'), null);
  assert.equal(planningKindForLocation(null), null);
  // 企画の置き場（F01_企画/<企画>/）の外にある同じ名前のフォルダは見ない
  assert.equal(planningKindForLocation('current/HR/架空/F01-01_企画書/a.pptx'), null);
  assert.equal(planningKindForLocation('current/ORG/F01_企画/F01-01_企画書/a.pptx'), null);
});

test('FR-PLAN-KIKAKU-059 名前で案件の原本を選び、名前を変えた原本はいまの場所の名前で読み、版の番号で最新に印を付ける', () => {
  const at = (folder, name) => `current/ORG/F01_企画/未公開_題名/${folder}/${name}`;
  const docs = [
    {documentId: 1, fileName: '古い名前.pptx', externalLocation: at('F01-01_企画書/past', 'ORG-K9-SAMPLE_題名_企画書_v01_20261201.pptx')},
    {documentId: 2, fileName: 'ORG-K9-SAMPLE_新題名_企画書_v02_20261202.pptx', externalLocation: at('F01-01_企画書', 'ORG-K9-SAMPLE_新題名_企画書_v02_20261202.pptx')},
    {documentId: 3, fileName: 'x.pdf', externalLocation: at('F01-01_企画書', 'ORG-K9-SAMPLE_新題名_企画書_v02_20261202.pdf')},
    {documentId: 4, fileName: 'x.xlsx', externalLocation: at('F01-02_売上試算', 'ORG-K9-SAMPLE_題名_売上試算_v01_20261201.xlsx')},
    {documentId: 5, fileName: 'x.xlsx', externalLocation: at('F01-01_企画書', 'ORG-K9-SAMPLE_題名_売上試算_v05_20261201.xlsx')}, // 企画書のフォルダの試算
    {documentId: 6, fileName: 'x.pptx', externalLocation: at('F01-01_企画書', 'ORG-K9-OTHER_題名_企画書_v09_20261201.pptx')}, // ほかの案件
    {documentId: 7, fileName: 'x.pptx', externalLocation: at('F01-01_企画書', '題名_企画書_v09_20261201.pptx')}, // 決まりの外
  ];
  const named = namedPlanningDocuments(docs, 'ORG-K9-SAMPLE');
  assert.deepEqual(named.map((d) => [d.documentId, d.kind, d.named.version]), [[1, 'deck', 1], [2, 'deck', 2], [3, 'deck', 2], [4, 'trial', 1]]);
  assert.deepEqual(namedRevisions(named).map((d) => [d.documentId, d.revision, d.revisionCount, d.latest]),
    [[2, 2, 2, true], [3, 2, 2, true], [1, 1, 2, false], [4, 1, 1, true]]);
  assert.deepEqual(namedPlanningDocuments(docs, 'bad'), []);
});

test('FR-PLAN-KIKAKU-058 次の版は、同じ案件・同じ種類の読める名前の最大の次', () => {
  const names = ['ORG-K9-SAMPLE_題名_企画書_v03_20261201.pptx', 'ORG-K9-SAMPLE_新題名_企画書_v07_20261202.pptx', 'ORG-K9-SAMPLE_題名_売上試算_v20_20261202.xlsx',
    'ORG-K9-OTHER_題名_企画書_v30_20261202.pptx', '題名_企画書_v50.pptx'];
  assert.equal(nextPlanningVersion(names, 'ORG-K9-SAMPLE', 'deck'), 8);
  assert.equal(nextPlanningVersion(names, 'ORG-K9-SAMPLE', 'trial'), 21);
  assert.equal(nextPlanningVersion([], 'ORG-K9-SAMPLE', 'deck'), 1);
});
