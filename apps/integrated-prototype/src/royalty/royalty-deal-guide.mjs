// ロイヤリティの条件書（言語 royalty-deal/1）のガイドの、手で書く節（書く順番・よくある誤り・確かめ方の注意）と小さな見本。
// 欄の一覧と言語に入れないものは royalty-deal-language.mjs の定義から作る。ガイドの全体は royaltyDealGuide() が組み立てる。
import {ROYALTY_DEAL_LANGUAGE_ID, ROYALTY_DEAL_NOT_IN_LANGUAGE, royaltyDealJsonSchema} from './royalty-deal-language.mjs';
import {buildGuide} from '../languages/language-guide-model.mjs';

export const ROYALTY_DEAL_GUIDE_STEPS = Object.freeze([
  'format に "royalty-deal/1" と書き、source に読んだ契約書のファイル名とページ数を書く',
  'holder に、契約書にある権利者の名前をそのまま写し（partyName）、種別（category）を選ぶ。どの契約の条件かは人が選ぶので、契約の ID やコードは書かない',
  'effectiveFrom に、条件が効く最初の計上月を YYYY-MM で書く（契約書の「〇年〇月分から」など）',
  'terms.calcMethod を選ぶ。基礎に料率を掛けるなら rate、毎月決まった額なら fixed_monthly、分配明細などの額をそのまま計上するなら manual',
  'rate なら baseKind（料率を掛ける基礎）と rate（料率）を書く。基礎が窓口手数料を引くもの（after_window_fee・after_window_fee_and_expenses）なら windowFeeRate、'
    + '経費を引くもの（after_window_fee_and_expenses・committee_income_after_expenses）なら expenseCategories（契約で決めた費目）も書く。契約書が流通を絞っていれば channels に書き、絞っていなければ省く（すべての流通）',
  'fixed_monthly なら fixedAmount に毎月の額を書く。manual なら額の欄は書かない（額は人が分配明細から入れる）',
  '前払金（advance）・支払の下限（minPayment）は、契約書にあれば書く。無ければ省く（前払0円・下限なし）',
  '値ごとに、その値が書いてある条項（clause。例 "第5条1項"）とページ（page）を書く。率と額は契約書の表記のまま文字で書き、数字への直しや計算をしない',
  '契約書に書いてあるのに読めない・決められない値は、その欄を省いて unread に {"field": "terms.rate", "reason": "…"} の形で書く。'
    + 'この言語で書けない条件（売上で段階に上がる率・税込の額・制作費を引く控除など）は unsupported に {"clause": "第6条4項", "page": 5, "summary": "…"} の形で書く。近い名前に寄せて書かない',
  '確かめる（POST /api/languages/royalty-deal/1/check）に通し、problems が [] になるまで直す',
  '人が選んだ契約に予行（POST /api/royalty/agreements/:id/terms/preview）で送り、status・problems・needsPerson と月ごとの額を見る。予行は何も書かない。版を足すのは人',
]);

export const ROYALTY_DEAL_GUIDE_MISTAKES = Object.freeze([
  '率を数で書く（"value": 5）。いつも契約書の表記のままの文字で、% を付けて書く（"5%"・"12.5％"）',
  '率を % の無い小数で書く（"0.05"）。% の無い率は読まない',
  '率・額を漢数字・割・分・万で書かれたまま値にする（"五パーセント"・"5割"・"300万円"）。機械が読めないので、値を書かずに unread に書き、理由に契約書の表記を書く。AI が数字に直さない',
  '率を "5パーセント"・"5分"・"5割" のように % 以外で書く。% 以外の表記は値を書かずに unread に書く（"5%" に書き換えない）',
  '額に「金」や（税抜）などの注記を付ける。額だけを書く（"3,000,000円"）。契約書の額が税込みなら、この言語では書けないので unsupported に書く',
  '計算の方法に合わない欄を書く（fixed_monthly で rate を書く、manual で channels を書く）。使わない欄は書かない',
  '窓口手数料を引かない基礎（gross_sales・committee_income など）で windowFeeRate を書く',
  '経費を引く基礎なのに expenseCategories を省く。費目は契約で決めたものを書く。契約書が費目を決めていなければ unread に書く',
  '契約書に無い前払金・支払の下限・対象の流通を unread に書く。無いものは省く。unread は、書いてあるのに読めない値だけ',
  '値を書いた欄を unread にも書く。どちらか1つにする',
  '権利者の名前を、台帳や略した名前に言い換える。契約書の表記のまま写す',
  '段階で上がる率の、最初の率だけを書いて済ませる。最初の率を書いたうえで、段階の条件を unsupported に書く',
  'page に契約書のページ数より大きい数を書く。1から数えたページを書く',
]);

export const ROYALTY_DEAL_CHECK_NOTES = Object.freeze([
  '確かめる（check）は、形・組み合わせ・ページ・率と額の読み取り・条件版の入力の検査を見る。unread と unsupported は誤りにならず、problems は [] のまま（valid も true のまま）。'
    + 'そのかわり、確かめるの応答の needsPerson と、予行の status "needs_person"（人が見る）に出る。needsPerson が1件でもあれば、人が契約書を見るまで版にしない。unread・unsupported を消して通そうとしない',
  '1回では全部の誤りが出ないことがある。形の誤りを直すと、次の回に組み合わせと読み取りの誤りが出る。problems が [] になるまで繰り返す',
  '予行は、選んだ契約に照らして、効く月が前の版より後の月か・種別が同じかも見る（check には出ない）。2版目からは、版にするときに人が理由を書く（order.reasonRequired）',
]);

// 小さな見本（架空。人物・契約書は実在しない）。test/royalty-deal.test.mjs が確かめるに通して problems が [] であることを見る
export const ROYALTY_DEAL_MINI_SAMPLE = Object.freeze({
  format: ROYALTY_DEAL_LANGUAGE_ID,
  source: {document: '架空の監督契約書.pdf', pages: 6},
  holder: {partyName: '架空 太郎', category: 'director'},
  effectiveFrom: {value: '2027-01', clause: '第8条1項', page: 4},
  terms: {
    calcMethod: {value: 'rate', clause: '第5条1項', page: 3},
    baseKind: {value: 'after_window_fee', clause: '第5条1項', page: 3},
    rate: {value: '5%', clause: '第5条1項', page: 3},
    windowFeeRate: {value: '20%', clause: '第5条2項', page: 3},
    channels: {value: ['digital', 'broadcast'], clause: '第2条', page: 2},
  },
  unread: [],
  unsupported: [],
});

export function royaltyDealGuide({name, purpose}) {
  return buildGuide({id: ROYALTY_DEAL_LANGUAGE_ID, name, purpose, jsonSchema: royaltyDealJsonSchema(), guide: {
    definitionPath: 'src/royalty/royalty-deal-language.mjs',
    steps: ROYALTY_DEAL_GUIDE_STEPS, mistakes: ROYALTY_DEAL_GUIDE_MISTAKES, checkNotes: ROYALTY_DEAL_CHECK_NOTES, notInLanguage: ROYALTY_DEAL_NOT_IN_LANGUAGE, sample: ROYALTY_DEAL_MINI_SAMPLE,
  }});
}
