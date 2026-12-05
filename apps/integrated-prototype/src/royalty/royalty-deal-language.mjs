// ロイヤリティの条件書（言語 royalty-deal/1）の定義の正本。AI が契約書を読み、ロイヤリティの条件を値ごとの条項とページつきで書く形。
// 形（型・必ず書く欄・選べる値・知らない欄）はここに書き、JSON Schema とガイドの「欄の一覧」はここから作る
// （scripts/build-languages.mjs。古いと test/languages.test.mjs が落ちる）。欄の説明（describe）は、AI が契約書から書く前に読む文章として書く。
// 書けるのは、いまの条件版の表（royalty_term_versions と対象の流通・控除する費目の表）が持てる条件だけ。選べる名前は royalty-model.mjs の一覧から作る
// （表の CHECK と同じことを test/royalty-deal.test.mjs が見る）。率と額は契約書の表記の文字のまま書かせ、読むのは機械（royalty-deal-model.mjs）。
// 計算の方法と基礎の組み合わせ・ページの範囲・unread との食い違い・率と額の読み取りは、形では書けないので royalty-deal-model.mjs が見る。
import {z} from '../languages/zod.mjs';
import {ROYALTY_CATEGORIES, CALC_METHODS, BASE_KINDS, TARGET_CHANNELS} from './royalty-model.mjs';
import {ROYALTY_DEAL_FIELDS} from './royalty-deal-fields.mjs';

export const ROYALTY_DEAL_LANGUAGE_ID = 'royalty-deal/1';

// unread に書ける欄の名前と、その日本語の名前（定義は zod を読まない royalty-deal-fields.mjs。承認の画面も読む）
export {ROYALTY_DEAL_FIELDS};

// 言語に入れないもの（AI に書かせない・この条件書に置かない）。ガイドにそのまま載る
export const ROYALTY_DEAL_NOT_IN_LANGUAGE = Object.freeze([
  '取引先・作品・契約の ID と契約コード。どの契約の条件かは人が台帳から選ぶ（予行の受け口のパスの契約）。AI は契約書にある権利者の名前を holder.partyName に写すだけ',
  '版の番号と承認。条件の版は人のログインで承認して足す。この条件書を予行に送っても版は足されない',
  'bp への変換と計算した額。率と額は契約書の表記のまま文字で書き、機械が読む。AI は数字に直さない',
  '契約書に無い値・推測・近い名前への読み替え。読めない値は unread に、この言語で書けない条件は unsupported に書く',
  '式・条件分岐（売上の額で段階に上がる率など）。この言語はデータだけで、評価される場所は無い',
  '支払のサイクル（締め月・報告と支払の期限）。いまは人が画面で入れる',
  '許諾の範囲（地域・期間・独占）・素材の納品・税と源泉。消費税込みで書かれた額もこの言語では書けない',
  '条件を変える理由（覚書・再契約など）。2版目からは版にするときに人が書く',
]);

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// 値1つと、その値が書いてある条項とページ
const cited = (value, description) => z.strictObject({
  value,
  clause: z.string().min(1).max(60).describe('この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"）'),
  page: z.number().int().min(1).max(2000).describe('この値が書いてある契約書のページ。1から数える。source.pages 以下'),
}).describe(description);

const rateText = (description) => z.string().min(1).max(30)
  .meta({title: '契約書の表記のままの率の文字（数字と小数点と % か ％。例 "5%"・"12.5％"）', examples: ['5%', '12.5％']}).describe(description);
const yenText = (description) => z.string().min(1).max(40)
  .meta({title: '契約書の表記のままの額の文字（数字・カンマ・円。例 "3,000,000円"）', examples: ['3,000,000円']}).describe(description);

const source = z.strictObject({
  document: z.string().min(1).max(120).describe('読んだ契約書（覚書を含む）のファイル名。言い換えずにそのまま'),
  pages: z.number().int().min(1).max(2000).describe('契約書のページ数。値ごとの page はこの数以下にする'),
}).describe('読んだ契約書');

const holder = z.strictObject({
  partyName: z.string().min(1).max(200).describe('契約書にある権利者（受け取る人・会社）の名前。契約書の表記のまま写す。台帳の名前に言い換えない'),
  category: z.enum(ROYALTY_CATEGORIES).describe('種別。director＝監督、screenplay＝脚本、music＝音楽、original＝原作、creator＝そのほかの作り手、other＝そのほか。予行は選んだ契約の種別と比べる'),
}).describe('誰の条件か（契約書の表記のまま）');

const terms = z.strictObject({
  calcMethod: cited(z.enum(CALC_METHODS).describe('rate＝基礎に料率を掛ける、fixed_monthly＝毎月の定額、manual＝分配明細などの額をそのまま計上（額は人が入れる）'),
    '計算の方法。必ず書く。読めなければ省いて unread に書く').optional(),
  baseKind: cited(z.enum(BASE_KINDS).describe('gross_sales＝売上、after_window_fee＝窓口手数料を引いた額、after_window_fee_and_expenses＝窓口手数料と経費を引いた額、committee_income＝本委員会収入、committee_income_after_expenses＝本委員会収入から委員会の経費を引いた額'),
    '料率を掛ける基礎。calcMethod が rate のときだけ書き、そのときは必ず書く').optional(),
  rate: cited(rateText('料率。契約書の表記のまま % を付けて書く。漢数字・割・分で書かれていて数字にできないときは、値を書かずに unread に書く'),
    '料率。calcMethod が rate のときだけ書き、そのときは必ず書く').optional(),
  windowFeeRate: cited(rateText('窓口手数料率。契約書の表記のまま % を付けて書く'),
    '窓口手数料率。baseKind が after_window_fee か after_window_fee_and_expenses のときだけ書き、そのときは必ず書く').optional(),
  fixedAmount: cited(yenText('毎月の定額（税抜）。契約書の表記のまま。「万」や漢数字で書かれていて読めないときは、値を書かずに unread に書く'),
    '毎月の定額。calcMethod が fixed_monthly のときだけ書き、そのときは必ず書く').optional(),
  advance: cited(yenText('前払金（税抜）。契約書の表記のまま'),
    '前払金（あとの発生額から充当する額）。契約書に無ければ省く（0円になる）').optional(),
  minPayment: cited(yenText('支払の下限（税抜）。この額に満たない期は翌期へ繰り越す。契約書の表記のまま'),
    '支払の下限。契約書に無ければ省く（下限なしになる）').optional(),
  channels: cited(z.array(z.enum(TARGET_CHANNELS)).min(1).describe('theatrical＝劇場、rental＝レンタル、sell＝セル、digital＝配信、broadcast＝放送、overseas＝海外、other＝そのほか。区分の決まっていないビデオグラムは rental と sell の両方を選んだときだけ入る'),
    '対象の流通。calcMethod が rate で、契約書が流通を絞っているときだけ書く。絞っていなければ省く（すべての流通になる）').optional(),
  expenseCategories: cited(z.array(z.string().min(1).max(100)).min(1).describe('控除する経費の費目の名前（例 "宣伝費"）。契約書で決めた費目を1つずつ'),
    '控除する経費の費目。baseKind が経費を引くもの（after_window_fee_and_expenses・committee_income_after_expenses）のときだけ書き、そのときは必ず書く').optional(),
}).describe('条件。計算の方法ごとに、書く欄が決まっている（ガイドの「書く順番」）');

const unread = z.strictObject({
  field: z.enum(Object.keys(ROYALTY_DEAL_FIELDS)).describe('読めなかった欄の名前（例 "terms.rate"）'),
  reason: z.string().min(1).max(300).describe('読めなかった理由と、契約書の表記（例 "料率が「五分」と書かれ、数字にできない"）'),
}).describe('契約書に書いてあるのに読めない・決められない欄1つ。その欄は省く');

const unsupported = z.strictObject({
  clause: z.string().min(1).max(60).describe('その条件が書いてある条項（例 "第6条4項"）'),
  page: z.number().int().min(1).max(2000).describe('その条件が書いてある契約書のページ'),
  summary: z.string().min(1).max(500).describe('条件の文面の要約（例 "売上の累計が1億円を超えた月から料率を7%に上げる"）'),
}).describe('契約書にあるが、この言語で書けない条件1つ');

export const royaltyDealSchema = z.strictObject({
  format: z.literal(ROYALTY_DEAL_LANGUAGE_ID).describe('この条件書の言語。いつも "royalty-deal/1"'),
  source,
  holder,
  effectiveFrom: cited(z.string().regex(MONTH).meta({title: '月 YYYY-MM（例 "2027-01"）', examples: ['2027-01']}).describe('条件が効く最初の計上月'),
    '条件が効く最初の計上月。必ず書く。読めなければ省いて unread に書く').optional(),
  terms,
  unread: z.array(unread).describe('契約書に書いてあるのに読めない・決められない欄。無ければ []。1つでもあれば、人が契約書を見て決めるまで版にしない'),
  unsupported: z.array(unsupported).describe('契約書にあるが、この言語で書けない条件。無ければ []。1つでもあれば、人が見るまで版にしない'),
}).describe('契約書から読んだロイヤリティの条件書。契約1つの条件の版1つ分');

export const royaltyDealJsonSchema = () => ({$id: ROYALTY_DEAL_LANGUAGE_ID, ...z.toJSONSchema(royaltyDealSchema)});
