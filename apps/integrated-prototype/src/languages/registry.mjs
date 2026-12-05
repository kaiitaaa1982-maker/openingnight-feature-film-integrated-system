// AI が書く形の台帳（言語の一覧）。AI が書いて受け口へ入れる形は、ここにある言語だけにする（docs/rules/ai-languages.md）。
// 1行は 識別子（名前/版）・日本語の名前・何を書く言語か・書き手・仕様の正本・確かめる関数・見本・AI への教え方・承認する人・型への適合。
// 確かめる関数は、どの言語も「本文 → 問題の一覧 [{path, message, allowed}]（問題が無ければ []）」にそろえる。いまある検査の関数は書き換えず、ここで包む。
// needsPerson（任意）: 形は通るが人が見るもの（読めない欄・言語で書けない条件など）の一覧。問題と同じ形で、問題には入れない。無い言語は []。
// 型への適合: full＝定義からガイドと形（JSON Schema）を作っている。listed＝台帳に載せただけ（ガイドと形はまだ無い）。
// firstProblemOnly: 確かめる関数が最初の誤りで止まる言語（1回に1件ずつ返る）。eval: 評価セット（1回目で通った率を測る問題と正解）の置き場。
// パスはこのアプリのフォルダ（apps/integrated-prototype/）から。スキルは会社ルートの .agents/skills/ の名前。
// 台帳に載せなかった形と、その理由・載せる条件は docs/requirements/core/ai-languages.md の「台帳に載せなかった形」。
import {CALL_SHEET_LANGUAGE_ID, callSheetJsonSchema} from '../production/call-sheet-language.mjs';
import {checkCallSheetJson} from '../production/call-sheet-source-check.mjs';
import {callSheetGuide} from '../production/call-sheet-guide.mjs';
import {checkBudgetReadDefinition} from '../planning/budget/budget-read-model.mjs';
import {normalizeActualLinesBatch} from '../expenses/production-actual/actual-lines-model.mjs';
import {normalizeAiResultsInput} from '../production/shoot-records/ai-results-model.mjs';
import {normalizeTermInput} from '../royalty/royalty-model.mjs';
import {ROYALTY_DEAL_LANGUAGE_ID, royaltyDealJsonSchema} from '../royalty/royalty-deal-language.mjs';
import {checkRoyaltyDeal} from '../royalty/royalty-deal-model.mjs';
import {royaltyDealGuide} from '../royalty/royalty-deal-guide.mjs';
import {executeTransform} from '../transforms/engine.mjs';
import {checkImport} from '../preprod/props/props-model.mjs';
import {pathText} from './language-problems-model.mjs';

export const LANGUAGE_ID = /^[a-z][a-z0-9-]*\/[1-9]\d*$/;
export const WRITERS = Object.freeze(['ai', 'person', 'both']);
export const FITS = Object.freeze(['full', 'listed']);

const problem = (segments, message, allowed = null) => ({path: segments ? pathText(segments) : null, message, allowed});
const fieldSegments = (field) => (field ? String(field).split('.') : []);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// JS の実行の誤り（null の欄を読んだ、など）。検査が意図して投げた日本語の文とは分け、英語の文を返さない
const isRuntimeError = (error) => [TypeError, RangeError, ReferenceError, SyntaxError].some((kind) => error instanceof kind);
const shapeFallback = (sample) => problem(null, `形が違う。見本（${sample}）を見て書き直す`, `見本 ${sample} と同じ形`);
// 投げて止める検査は、止めた理由の1件にする（実行の誤りは包みの外の guarded が固定の文にする）
const thrown = (run) => { try { run(); return []; } catch (error) { if (isRuntimeError(error)) throw error; return [problem(null, error.message)]; } };
// 入口の形（一番外がオブジェクトか、keys の欄が配列なら中身がオブジェクトか）を先に見る。required の欄は配列であること
function entryProblems(document, keys, {required = []} = {}) {
  if (!isObject(document)) return [problem([], '一番外はオブジェクトにする', 'オブジェクト（{ から } まで）')];
  const out = [];
  for (const key of keys) {
    const list = document[key];
    if (list === undefined || list === null) { if (required.includes(key)) out.push(problem([key], `${key} の配列がない`, 'オブジェクトの配列')); continue; }
    if (!Array.isArray(list)) { out.push(problem([key], `${key} は配列にする`, 'オブジェクトの配列')); continue; }
    list.forEach((item, index) => { if (!isObject(item)) out.push(problem([key, index], 'オブジェクトにする', 'オブジェクト（{ から } まで）')); });
  }
  return out;
}
const afterEntry = (problems, run) => (problems.length ? problems : run());

const callSheetPurpose = '台本の無い作品の日々スケ（撮影スケジュールの PDF）を表に起こした JSON。取り込みがシーン・撮影日・役・ロケ地・入り時間を作る';
const royaltyDealName = 'ロイヤリティの条件書（契約書から）';
const royaltyDealPurpose = '契約書から読んだロイヤリティの条件（効く月・計算の方法・基礎・料率・窓口手数料率・定額・前払金・支払の下限・対象の流通・控除する費目）を、'
  + '値ごとの条項とページつきで書く条件書。率と額は契約書の表記のまま書き、機械が読んで条件版の入力へ写し、予行でいまの計算の額を見る';

const ENTRIES = [
  {
    id: CALL_SHEET_LANGUAGE_ID, name: '日々スケの JSON', purpose: callSheetPurpose, writer: 'ai',
    spec: 'src/production/call-sheet-language.mjs', checkRef: 'src/production/call-sheet-source-check.mjs#checkCallSheetJson',
    check: (document) => checkCallSheetJson(document), sample: 'demo-fixtures/call-sheets/call-sheets-demo.json',
    teach: {skill: null, guide: true}, approver: null, fit: 'full',
    jsonSchema: callSheetJsonSchema,
    guide: () => callSheetGuide({name: '日々スケの JSON', purpose: callSheetPurpose}),
    artifacts: {schema: 'docs/languages/call-sheet-1.schema.json', guide: 'docs/languages/call-sheet-1.guide.md'},
    eval: 'eval/languages/call-sheet-1',
  },
  {
    id: ROYALTY_DEAL_LANGUAGE_ID, name: royaltyDealName, purpose: royaltyDealPurpose, writer: 'ai',
    spec: 'src/royalty/royalty-deal-language.mjs', checkRef: 'src/royalty/royalty-deal-model.mjs#checkRoyaltyDeal',
    // unread・unsupported は problems にせず、人が見るもの（needsPerson）で返す。確かめるだけと予行の両方の応答に載る
    check: (document) => checkRoyaltyDeal(document).problems, needsPerson: (document) => checkRoyaltyDeal(document).needsPerson,
    sample: 'demo-fixtures/languages/royalty-deal-1.json',
    // 教えるスキル royalty-deal は会社ルートの .agents/skills/royalty-deal/。評価セットは eval/languages/royalty-deal-1/（計画 plans/2026-11-23-deal-terms-language.md の A4）
    eval: 'eval/languages/royalty-deal-1',
    teach: {skill: 'royalty-deal', guide: true}, approver: '条件の版は人のログインで承認して足す（段 B。段 A では版を足さず、AI のサービストークンに許すのは予行だけ）', fit: 'full',
    jsonSchema: royaltyDealJsonSchema,
    guide: () => royaltyDealGuide({name: royaltyDealName, purpose: royaltyDealPurpose}),
    artifacts: {schema: 'docs/languages/royalty-deal-1.schema.json', guide: 'docs/languages/royalty-deal-1.guide.md'},
  },
  {
    id: 'budget-read/1', name: '予算書の読み取りの定義', purpose: '予算書 xlsx の書式ごとの語（見出し・合計の行・区分の語・確定の印の色）を書く定義。読み取りはこの定義の承認した版だけで読む',
    writer: 'both', spec: 'src/planning/budget/budget-read-model.mjs', checkRef: 'src/planning/budget/budget-read-model.mjs#checkBudgetReadDefinition',
    check: (document) => { const result = checkBudgetReadDefinition(document); return result.ok ? [] : result.errors.map((message) => problem(null, message)); },
    sample: 'demo-fixtures/languages/budget-read-1.json',
    teach: {skill: 'budget-ai-review', guide: false}, approver: '管理者が人のログインで版を承認する（承認するまで読み取りに使わない。AI のサービストークンは承認できない）', fit: 'listed',
  },
  {
    id: 'sales-report-mapping/1', name: '売上報告の列の対応', purpose: '取引先の売上報告の列を、売上の明細の欄（報告番号・期間・税抜・税額・税込など）へどう写すかの版',
    writer: 'both', spec: 'src/app.mjs', checkRef: 'src/app.mjs#normalizeMappingDefinition',
    // app.mjs は受け口の組み立て役なので、確かめるときだけ読み込む（台帳を読むたびに全部の受け口を読み込まない）
    check: async (document) => {
      const entry = entryProblems(document, ['mappings']);
      if (entry.length) return entry;
      const {normalizeMappingDefinition} = await import('../app.mjs');
      return thrown(() => normalizeMappingDefinition(document));
    },
    sample: 'demo-fixtures/languages/sales-report-mapping-1.json', firstProblemOnly: true,
    // 仕様の正本が受け口の組み立て役（app.mjs）にある。次にこの言語を触るときに model へ寄せる（要件の「前提とやらないこと」）
    teach: null, approver: null, fit: 'listed',
  },
  {
    id: 'workbench-steps/1', name: 'ワークベンチの変換の手順', purpose: '業務データ編集で、取り込んだ行に順に当てる変換の手順（列の選択・名前の変更・型・絞り込みなど）。本文は手順と、それを通して確かめる行の組。確かめるのは「渡した行で止まらなかった」ことで、手順の正しさの全部は見ない',
    writer: 'person', spec: 'src/transforms/engine.mjs', checkRef: 'src/transforms/engine.mjs#executeTransform',
    check: (document) => afterEntry(entryProblems(document, ['rows', 'steps'], {required: ['rows', 'steps']}),
      () => thrown(() => executeTransform(document.rows, document.steps, {lookups: document.lookups}))),
    sample: 'demo-fixtures/languages/workbench-steps-1.json', firstProblemOnly: true,
    teach: null, approver: '下書きを人が承認してから DB に反映する（ワークベンチの承認の段）', fit: 'listed',
  },
  {
    id: 'royalty-terms/1', name: 'ロイヤリティの条件', purpose: 'ロイヤリティの契約の条件の版（適用の月・計算の方法・基礎・料率・根拠の条項など）',
    writer: 'person', spec: 'src/royalty/royalty-model.mjs', checkRef: 'src/royalty/royalty-model.mjs#normalizeTermInput',
    check: (document) => normalizeTermInput(document ?? {}).errors.map((error) => problem(fieldSegments(error.field), error.message)),
    sample: 'demo-fixtures/languages/royalty-terms-1.json',
    teach: null, approver: null, fit: 'listed',
  },
  {
    id: 'shoot-ai-results/1', name: '撮影の結果の2回の読み', purpose: '手書きの香盤を別のモデルで2回読んだ、シーンごとの撮影の結果（撮れた・一部・撮れず・読めず）',
    writer: 'ai', spec: 'src/production/shoot-records/ai-results-model.mjs', checkRef: 'src/production/shoot-records/ai-results-model.mjs#normalizeAiResultsInput',
    check: (document) => normalizeAiResultsInput(document).errors.map((error) => problem([...(error.scene === null ? [] : ['scenes', error.scene]), ...fieldSegments(error.field)], error.message)),
    sample: 'demo-fixtures/languages/shoot-ai-results-1.json',
    teach: {skill: 'genba-inbox', guide: false}, approver: '2回の読みが割れたシーンは入れず、人が決める（一致したものだけ機械が確定する）', fit: 'listed',
  },
  {
    id: 'actual-lines/1', name: '実費の行（AI の読みの記録つき）', purpose: '領収書・請求書から起こした制作の実費の行（日付・費目・支払先・税込・税抜・税額と、AI が読んだ欄と読めなかった欄）',
    writer: 'both', spec: 'src/expenses/production-actual/actual-lines-model.mjs', checkRef: 'src/expenses/production-actual/actual-lines-model.mjs#normalizeActualLinesBatch',
    check: (document) => normalizeActualLinesBatch(document).errors.map((error) => problem([...(error.line === null || error.line === undefined ? [] : ['lines', error.line]), ...fieldSegments(error.field)], error.message)),
    sample: 'demo-fixtures/languages/actual-lines-1.json',
    teach: {skill: 'genba-inbox', guide: false}, approver: '未確認の印で入り、管理者がまとめて確認する（AI のサービストークンは確認できない）', fit: 'listed',
  },
  {
    id: 'props-import/1', name: '小道具の品目の JSON', purpose: '台本と打ち合わせから起こした、作品の小道具の品目（シーン・撮影日・場所・名前・数・種類・担当・状態など）',
    writer: 'ai', spec: 'src/preprod/props/props-model.mjs', checkRef: 'src/preprod/props/props-model.mjs#checkImport',
    check: (document) => afterEntry(entryProblems(document, ['items']),
      () => checkImport(document).problems.map((error) => problem(error.index === null ? null : ['items', error.index], error.message))),
    sample: 'demo-fixtures/props/props-demo.json',
    teach: null, approver: '代表が照合の結果を確かめてから取込を流す（道具の外の手順。受け口に承認の段は無い）', fit: 'listed',
  },
];

// 確かめる関数を包む: 実行の誤り（TypeError など）は英語の文を返さず、見本を指す固定の文の1件にする
function guarded(language) {
  return async (document) => {
    try { return await language.check(document); } catch (error) {
      if (isRuntimeError(error)) return [shapeFallback(language.sample)];
      throw error;
    }
  };
}

// 人が見るものを返す関数を包む: 持たない言語は []。実行の誤りは [] にする（そのときは確かめる関数が形の誤りを返す）
function guardedNeeds(language) {
  return async (document) => {
    if (typeof language.needsPerson !== 'function') return [];
    try { return await language.needsPerson(document); } catch (error) {
      if (isRuntimeError(error)) return [];
      throw error;
    }
  };
}

export const LANGUAGES = Object.freeze(ENTRIES.map((language) => Object.freeze({firstProblemOnly: false, eval: null, ...language, check: guarded(language), needsPerson: guardedNeeds(language)})));

export const findLanguage = (id) => LANGUAGES.find((language) => language.id === id) ?? null;

// 一覧の受け口が返す行（関数は返さない）
export const languageRow = (language) => ({
  id: language.id, name: language.name, purpose: language.purpose, writer: language.writer, spec: language.spec, check: language.checkRef,
  sample: language.sample, teach: language.teach, approver: language.approver, fit: language.fit, firstProblemOnly: language.firstProblemOnly, eval: language.eval,
  guide: language.fit === 'full' ? `/api/languages/${language.id}/guide` : null,
  schema: language.fit === 'full' ? `/api/languages/${language.id}/schema` : null,
  checkPath: `/api/languages/${language.id}/check`,
});

// どの言語でも、確かめる関数を呼んで問題の一覧を返す（同期・非同期のどちらの関数でも）
export async function checkDocument(language, document) {
  return language.check(document);
}

// どの言語でも、人が見るものの一覧を返す（持たない言語は []）
export async function needsPersonOf(language, document) {
  return language.needsPerson(document);
}
