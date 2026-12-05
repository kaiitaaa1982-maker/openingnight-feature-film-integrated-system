// 日々スケの JSON（言語 call-sheet/1）の定義の正本。形（型・必ず書く欄・選べる値・知らない欄）はここに書き、
// JSON Schema とガイドの「欄の一覧」はここから作る（scripts/build-languages.mjs。古いと test/languages.test.mjs が落ちる）。
// 欄の説明（describe）は、AI が PDF から JSON を起こすときに読む文章として書く。
// 形では書けない食い違い（暦に実在する日・曜日・重複・役とロケ地のキーの参照・時刻の前後）は call-sheet-source-check.mjs が見る。
import {z} from '../languages/zod.mjs';

export const CALL_SHEET_LANGUAGE_ID = 'call-sheet/1';
export const SLOT_KINDS = Object.freeze(['move', 'meal', 'wrap', 'prep', 'other']);
export const WEEKDAYS = Object.freeze(['日', '月', '火', '水', '木', '金', '土']);
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

// 言語に入れないもの（AI に書かせない・この JSON に置かない）。ガイドにそのまま載る
export const CALL_SHEET_NOT_IN_LANGUAGE = Object.freeze([
  'お金（ギャラ・費用・弁当代・車両費など）。キャストの費用は AI に渡さない決まりがあるので、日々スケに書いてあっても写さない',
  'DB の番号（作品・シーン・撮影日・役の ID）。取り込みが受け口から引く',
  '取り込みが計算する値（頁数の 1/8 への換算、帯がどのシーンの後ろか、同じ名前の役やロケ地をいまの識別子へ寄せること）',
  'バラし（終わり）の時刻と撮影の結果（撮れた・撮れず）。バラしは人が入れ、撮影の結果は別の言語（撮影の結果の2回の読み）で入れる',
  '原本の PDF の中身。ファイル名だけを書き、PDF は取り込みのときに別に渡す',
  '式・コード・正規表現。この言語はデータだけで、評価される場所は無い',
]);

const text = (description) => z.string().min(1).describe(description);
const optionalText = (description) => z.string().nullable().optional().describe(description);
// title は「許される値」とガイドの「形」に正規表現の代わりに出す、人の読める形の名前
const clock = (description) => z.string().regex(CLOCK).meta({title: '時刻 HH:MM（00:00〜23:59。例 "09:00"）', examples: ['09:00', '17:30']}).nullable().optional().describe(description);
// 行の種類を分ける欄（s・slot・again）は、ほかの種類の行では書かないか null にする（前からの手書きの検査と同じ）
const otherKind = (description) => z.null().optional().describe(description);
const castKeys = (description) => z.array(z.string().min(1)).nullable().optional().describe(description);

const work = z.strictObject({
  projectCode: text('案件のコード。統合システムの案件と同じコードにする（無ければ取り込みが作る）。例 DEMO-CS'),
  projectTitle: text('案件の名前'),
  workCode: text('作品のコード。案件の中で一意。例 DEMO-CS-1'),
  workTitle: text('作品の名前'),
  unit: text('撮影の班の名前（例 本隊）。同じ日付でも班が違えば別の撮影日になる'),
}).describe('どの案件・作品・班の日々スケか');

const character = z.strictObject({
  key: text('役の識別子。英小文字・数字・_ で短く（例 aoi）。cast・who・groups はこの key で役を指す。ほかの役と重ねない'),
  name: text('役名（例 葵）。いまある役と同じ名前なら、取り込みはいまの役に寄せる'),
  short: optionalText('香盤に出す短い呼び名。無ければ null'),
  actor: optionalText('演じる人の名前。日々スケに書いてなければ null（推測で埋めない）'),
  group: optionalText('属するグループの名前（例 架空バンド）。役の備考に入る。@グループで呼ぶには groups にも書く'),
  note: optionalText('役の備考'),
  extra: z.boolean().nullable().optional().describe('エキストラなら true。取り込みでは使わない印'),
}).describe('役1人');

const location = z.strictObject({
  key: text('ロケ地の識別子（例 park）。calls の place とシーンの行の loc はこの key で指す。ほかのロケ地と重ねない'),
  name: text('ロケ地の名前。作品の中で一意。いまあるロケ地と同じ名前なら、取り込みはいまのロケ地に寄せる'),
  address: optionalText('住所'),
  green_room: optionalText('控え室・支度場所'),
  parking: optionalText('駐車場の案内。いまの取り込みは新しいロケ地にこの欄を入れない（入れるなら香盤で人が入れる）'),
  note: optionalText('ロケ地の備考（例 集合場所）'),
}).describe('ロケ地1つ');

const sceneNos = z.array(z.string().min(1)).min(1).describe('この行で撮る S#（シーン番号）を文字で並べる（例 ["2", "3"]）。数ではなく文字');

const sceneRow = z.strictObject({
  s: sceneNos,
  dn: z.enum(['D', 'N', 'DN']).nullable().optional().describe('昼夜。D・N・DN のどれか（シーンの表が受ける値）。紙面の「作りD」は D にして dnLabel に「作りD」、「E?」など D・N・DN に当てられない書き方は null にして dnLabel に紙面のまま書く'),
  dnLabel: optionalText('昼夜の補足。紙面の昼夜の書き方のまま（例 作りD・E?）'),
  pages: z.number().min(0).nullable().optional().describe('頁数（例 1.5）。数で書く。複数の S# の行は合計を書く。分からなければ null'),
  head: optionalText('柱（場所の見出し。例 ステージ/客席）'),
  loc: z.string().min(1).nullable().optional().describe('このシーンを撮るロケ地。locations の key（例 park）。日々スケで撮る場所が分かるときだけ書く。分からなければ書かないか null（取り込みはいまのロケ地か最初のロケ地のままにする。柱の文字から推し量らない）。ロケ地が変わると、撮影の切り替えの確かめが移動の時間を見る'),
  continuous: z.boolean().nullable().optional().describe('前のシーンから続く流れで撮るなら true（シーン替えの時間を取らない）。日々スケに「連続」「つながり」などと書いてあるときだけ書く。分からなければ書かないか null'),
  prep: castKeys('このシーンの前に準備（衣装替え・メイク直しなど）が要る役。characters の key か「@グループ名」で、この行の cast に出る役だけ。日々スケに書いてあるときだけ書く。衣装が変わるだけなら書かなくてよい（衣装の違いは取り込みのあとで香盤が見る）'),
  synopsis: optionalText('内容の要約'),
  start: clock('始まりの時刻 HH:MM（24時間・2桁。例 09:00）。書いてなければ書かない'),
  end: clock('終わりの時刻 HH:MM。始まりより後にする'),
  cast: castKeys('出る役。characters の key か「@グループ名」'),
  team: optionalText('撮る班がこの日の班と違うとき（例 ドローン班）'),
  note: optionalText('行の備考（例 追加S#5）'),
  slot: otherKind('シーンの行では書かない（書くなら null）'),
  again: otherKind('シーンの行では書かない（書くなら null）'),
}).describe('シーンの行（撮影する S#）。s を書く');

const slotRow = z.strictObject({
  slot: z.enum(SLOT_KINDS).describe('帯の種類。move＝移動、meal＝食事・休憩、wrap＝片付け、prep＝準備、other＝そのほか'),
  label: text('帯の名前（例 昼食休憩）'),
  start: clock('始まりの時刻 HH:MM'),
  end: clock('終わりの時刻 HH:MM。始まりより後にする'),
  s: otherKind('帯の行では書かない（書くなら null）'),
  again: otherKind('帯の行では書かない（書くなら null）'),
}).describe('帯の行（移動・食事・準備など、シーンでない時間）。slot と label を書く');

const againRow = z.strictObject({
  s: sceneNos,
  again: z.literal(true).describe('同じ日に同じ S# を2回目に撮る行の印。いつも true'),
  label: text('2回目の帯の名前（例 S#1 再会の入れ込み（本隊））'),
  start: clock('始まりの時刻 HH:MM'),
  end: clock('終わりの時刻 HH:MM。始まりより後にする'),
  cast: castKeys('2回目に出る役。characters の key か「@グループ名」'),
  team: optionalText('撮る班（例 本隊）'),
  slot: otherKind('2回目の行では書かない（書くなら null）'),
}).describe('2回目の行（その日にすでに出た S# をもう一度撮る）。again: true と s と label を書く');

const callEntry = z.strictObject({
  who: z.array(z.string().min(1)).min(1).describe('入る役。characters の key か「@グループ名」を1つ以上'),
  label: optionalText('呼び名（例 架空バンド全員）'),
  time: clock('入りの時刻 HH:MM。書いてなければ null（「開場から」などは note に書く）'),
  ready: z.boolean().nullable().optional().describe('支度を済ませて入るなら true'),
  place: z.string().nullable().optional().describe('入る場所。locations の key'),
  placeNote: optionalText('場所の補足（例 支度テント）'),
  note: optionalText('入りの備考'),
}).describe('入り時間1件');

const sheet = z.strictObject({
  file: z.string().min(1).regex(/\.pdf$/i).meta({title: '.pdf で終わるファイル名'}).describe('原本の PDF のファイル名（.pdf で終える）。ほかの枚と重ねない'),
  originPath: z.string().nullable().optional().describe('原本の元の置き場（例 current/ORG/…/day1.pdf）'),
  stamp: text('版の印（例 仮・決）。同じ日付に同じ印の枚を2つ書かない'),
  state: optionalText('原本の状態のメモ（例 review・fixed）。取り込みでは使わない'),
  date: z.string().regex(/^\d{4}-\d\d-\d\d$/).meta({title: '暦に実在する YYYY-MM-DD（例 "2026-11-02"）', examples: ['2026-11-02']}).describe('撮影日 YYYY-MM-DD（暦に実在する日）'),
  weekday: z.enum(WEEKDAYS).describe('曜日を1字で。date の曜日と合わせる'),
  weather: optionalText('天候'),
  sunrise: clock('日の出 HH:MM。日の入りとそろえて書く（片方だけにしない）'),
  sunset: clock('日の入り HH:MM'),
  crew: text('この枚の班の表示（例 本隊・先発）'),
  departure: optionalText('出発の案内（例 6:30 架空駅前発）'),
  notes: z.array(z.string()).nullable().optional().describe('連絡事項を1つずつ文字で'),
  rows: z.array(z.union([sceneRow, slotRow, againRow])).describe('上から順の行。1行は シーンの行・帯の行・2回目の行 のどれか1つ'),
  calls: z.array(callEntry).describe('入り時間。無ければ []'),
}).describe('日々スケ1枚（PDF 1つ）');

export const callSheetSchema = z.strictObject({
  note: z.string().nullable().optional().describe('この JSON についての覚え書き。取り込みでは使わない'),
  work,
  characters: z.array(character).describe('この日々スケに出る役。cast・who が指す役は全部ここに書く'),
  groups: z.record(z.string(), z.array(z.string().min(1)).min(1)).nullable().optional()
    .describe('グループ名ごとの役の key の並び（例 {"架空バンド": ["kaede", "sora"]}）。cast・who で「@架空バンド」と書ける'),
  locations: z.array(location).min(1).describe('ロケ地。1つ以上。シーンの行に loc が無ければ、最初のロケ地がシーンのロケ地の既定になる'),
  sheets: z.array(sheet).min(1).describe('日々スケの枚。古い版から順に並べる（同じ日の仮のあとに決）'),
}).describe('台本の無い作品の日々スケ（撮影スケジュール）を表に起こした JSON。PDF 1枚が sheets の1つ');

export const callSheetJsonSchema = () => ({$id: CALL_SHEET_LANGUAGE_ID, ...z.toJSONSchema(callSheetSchema)});
