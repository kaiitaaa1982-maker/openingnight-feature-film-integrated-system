# ロイヤリティの条件書（契約書から）（royalty-deal/1）

契約書から読んだロイヤリティの条件（効く月・計算の方法・基礎・料率・窓口手数料率・定額・前払金・支払の下限・対象の流通・控除する費目）を、値ごとの条項とページつきで書く条件書。率と額は契約書の表記のまま書き、機械が読んで条件版の入力へ写し、予行でいまの計算の額を見る

この文書は src/royalty/royalty-deal-language.mjs の定義と手で書いた節から scripts/build-languages.mjs が作る。手で直さない。
「書く順番」「よくある誤り」は手で書いた節、「言語に入れないもの」「欄の一覧」「小さな見本」は定義から機械で作った節。

## 確かめ方

1. このガイドを読む（GET /api/languages/royalty-deal/1/guide）
2. 形を取る（GET /api/languages/royalty-deal/1/schema。JSON Schema）
3. 書いた JSON を確かめる（POST /api/languages/royalty-deal/1/check。本文は書いた JSON そのもの。受け口は何も書かない）
4. 返ってきた problems を、path（場所）・message（何が悪いか）・allowed（何が許されるか）を読んで直し、problems が [] になるまで 3 に戻る
5. problems が [] にならないものは入れない。直し方が分からなければ、推測で埋めずに人に聞く

この言語の確かめ方の注意（手で書く節）:

- 確かめる（check）は、形・組み合わせ・ページ・率と額の読み取り・条件版の入力の検査を見る。unread と unsupported は誤りにならず、problems は [] のまま（valid も true のまま）。そのかわり、確かめるの応答の needsPerson と、予行の status "needs_person"（人が見る）に出る。needsPerson が1件でもあれば、人が契約書を見るまで版にしない。unread・unsupported を消して通そうとしない
- 1回では全部の誤りが出ないことがある。形の誤りを直すと、次の回に組み合わせと読み取りの誤りが出る。problems が [] になるまで繰り返す
- 予行は、選んだ契約に照らして、効く月が前の版より後の月か・種別が同じかも見る（check には出ない）。2版目からは、版にするときに人が理由を書く（order.reasonRequired）

## 書く順番（手で書く節）

1. format に "royalty-deal/1" と書き、source に読んだ契約書のファイル名とページ数を書く
2. holder に、契約書にある権利者の名前をそのまま写し（partyName）、種別（category）を選ぶ。どの契約の条件かは人が選ぶので、契約の ID やコードは書かない
3. effectiveFrom に、条件が効く最初の計上月を YYYY-MM で書く（契約書の「〇年〇月分から」など）
4. terms.calcMethod を選ぶ。基礎に料率を掛けるなら rate、毎月決まった額なら fixed_monthly、分配明細などの額をそのまま計上するなら manual
5. rate なら baseKind（料率を掛ける基礎）と rate（料率）を書く。基礎が窓口手数料を引くもの（after_window_fee・after_window_fee_and_expenses）なら windowFeeRate、経費を引くもの（after_window_fee_and_expenses・committee_income_after_expenses）なら expenseCategories（契約で決めた費目）も書く。契約書が流通を絞っていれば channels に書き、絞っていなければ省く（すべての流通）
6. fixed_monthly なら fixedAmount に毎月の額を書く。manual なら額の欄は書かない（額は人が分配明細から入れる）
7. 前払金（advance）・支払の下限（minPayment）は、契約書にあれば書く。無ければ省く（前払0円・下限なし）
8. 値ごとに、その値が書いてある条項（clause。例 "第5条1項"）とページ（page）を書く。率と額は契約書の表記のまま文字で書き、数字への直しや計算をしない
9. 契約書に書いてあるのに読めない・決められない値は、その欄を省いて unread に {"field": "terms.rate", "reason": "…"} の形で書く。この言語で書けない条件（売上で段階に上がる率・税込の額・制作費を引く控除など）は unsupported に {"clause": "第6条4項", "page": 5, "summary": "…"} の形で書く。近い名前に寄せて書かない
10. 確かめる（POST /api/languages/royalty-deal/1/check）に通し、problems が [] になるまで直す
11. 人が選んだ契約に予行（POST /api/royalty/agreements/:id/terms/preview）で送り、status・problems・needsPerson と月ごとの額を見る。予行は何も書かない。版を足すのは人

## よくある誤り（手で書く節）

- 率を数で書く（"value": 5）。いつも契約書の表記のままの文字で、% を付けて書く（"5%"・"12.5％"）
- 率を % の無い小数で書く（"0.05"）。% の無い率は読まない
- 率・額を漢数字・割・分・万で書かれたまま値にする（"五パーセント"・"5割"・"300万円"）。機械が読めないので、値を書かずに unread に書き、理由に契約書の表記を書く。AI が数字に直さない
- 率を "5パーセント"・"5分"・"5割" のように % 以外で書く。% 以外の表記は値を書かずに unread に書く（"5%" に書き換えない）
- 額に「金」や（税抜）などの注記を付ける。額だけを書く（"3,000,000円"）。契約書の額が税込みなら、この言語では書けないので unsupported に書く
- 計算の方法に合わない欄を書く（fixed_monthly で rate を書く、manual で channels を書く）。使わない欄は書かない
- 窓口手数料を引かない基礎（gross_sales・committee_income など）で windowFeeRate を書く
- 経費を引く基礎なのに expenseCategories を省く。費目は契約で決めたものを書く。契約書が費目を決めていなければ unread に書く
- 契約書に無い前払金・支払の下限・対象の流通を unread に書く。無いものは省く。unread は、書いてあるのに読めない値だけ
- 値を書いた欄を unread にも書く。どちらか1つにする
- 権利者の名前を、台帳や略した名前に言い換える。契約書の表記のまま写す
- 段階で上がる率の、最初の率だけを書いて済ませる。最初の率を書いたうえで、段階の条件を unsupported に書く
- page に契約書のページ数より大きい数を書く。1から数えたページを書く

## 言語に入れないもの（定義の隣の一覧から作る節）

- 取引先・作品・契約の ID と契約コード。どの契約の条件かは人が台帳から選ぶ（予行の受け口のパスの契約）。AI は契約書にある権利者の名前を holder.partyName に写すだけ
- 版の番号と承認。条件の版は人のログインで承認して足す。この条件書を予行に送っても版は足されない
- bp への変換と計算した額。率と額は契約書の表記のまま文字で書き、機械が読む。AI は数字に直さない
- 契約書に無い値・推測・近い名前への読み替え。読めない値は unread に、この言語で書けない条件は unsupported に書く
- 式・条件分岐（売上の額で段階に上がる率など）。この言語はデータだけで、評価される場所は無い
- 支払のサイクル（締め月・報告と支払の期限）。いまは人が画面で入れる
- 許諾の範囲（地域・期間・独占）・素材の納品・税と源泉。消費税込みで書かれた額もこの言語では書けない
- 条件を変える理由（覚書・再契約など）。2版目からは版にするときに人が書く

## 欄の一覧（定義から作る節）

「形」の欄の正規表現・選べる値は、定義の形（JSON Schema）と同じ。知らない欄は誤りになる。

### $

契約書から読んだロイヤリティの条件書。契約1つの条件の版1つ分

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `format` | 必ず | "royalty-deal/1" | この条件書の言語。いつも "royalty-deal/1" |
| `source` | 必ず | オブジェクト（下の表） | 読んだ契約書 |
| `holder` | 必ず | オブジェクト（下の表） | 誰の条件か（契約書の表記のまま） |
| `effectiveFrom` | 省ける | オブジェクト（下の表） | 条件が効く最初の計上月。必ず書く。読めなければ省いて unread に書く |
| `terms` | 必ず | オブジェクト（下の表） | 条件。計算の方法ごとに、書く欄が決まっている（ガイドの「書く順番」） |
| `unread` | 必ず | オブジェクトの配列（下の表） | 契約書に書いてあるのに読めない・決められない欄。無ければ []。1つでもあれば、人が契約書を見て決めるまで版にしない |
| `unsupported` | 必ず | オブジェクトの配列（下の表） | 契約書にあるが、この言語で書けない条件。無ければ []。1つでもあれば、人が見るまで版にしない |

### $.source

読んだ契約書

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `document` | 必ず | 空でない文字 | 読んだ契約書（覚書を含む）のファイル名。言い換えずにそのまま |
| `pages` | 必ず | 1 以上の整数 | 契約書のページ数。値ごとの page はこの数以下にする |

### $.holder

誰の条件か（契約書の表記のまま）

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `partyName` | 必ず | 空でない文字 | 契約書にある権利者（受け取る人・会社）の名前。契約書の表記のまま写す。台帳の名前に言い換えない |
| `category` | 必ず | "director"・"screenplay"・"music"・"original"・"creator"・"other" のどれか | 種別。director＝監督、screenplay＝脚本、music＝音楽、original＝原作、creator＝そのほかの作り手、other＝そのほか。予行は選んだ契約の種別と比べる |

### $.effectiveFrom

条件が効く最初の計上月。必ず書く。読めなければ省いて unread に書く

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | 月 YYYY-MM（例 "2027-01"） | 条件が効く最初の計上月 |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.terms

条件。計算の方法ごとに、書く欄が決まっている（ガイドの「書く順番」）

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `calcMethod` | 省ける | オブジェクト（下の表） | 計算の方法。必ず書く。読めなければ省いて unread に書く |
| `baseKind` | 省ける | オブジェクト（下の表） | 料率を掛ける基礎。calcMethod が rate のときだけ書き、そのときは必ず書く |
| `rate` | 省ける | オブジェクト（下の表） | 料率。calcMethod が rate のときだけ書き、そのときは必ず書く |
| `windowFeeRate` | 省ける | オブジェクト（下の表） | 窓口手数料率。baseKind が after_window_fee か after_window_fee_and_expenses のときだけ書き、そのときは必ず書く |
| `fixedAmount` | 省ける | オブジェクト（下の表） | 毎月の定額。calcMethod が fixed_monthly のときだけ書き、そのときは必ず書く |
| `advance` | 省ける | オブジェクト（下の表） | 前払金（あとの発生額から充当する額）。契約書に無ければ省く（0円になる） |
| `minPayment` | 省ける | オブジェクト（下の表） | 支払の下限。契約書に無ければ省く（下限なしになる） |
| `channels` | 省ける | オブジェクト（下の表） | 対象の流通。calcMethod が rate で、契約書が流通を絞っているときだけ書く。絞っていなければ省く（すべての流通になる） |
| `expenseCategories` | 省ける | オブジェクト（下の表） | 控除する経費の費目。baseKind が経費を引くもの（after_window_fee_and_expenses・committee_income_after_expenses）のときだけ書き、そのときは必ず書く |

### $.terms.calcMethod

計算の方法。必ず書く。読めなければ省いて unread に書く

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | "rate"・"fixed_monthly"・"manual" のどれか | rate＝基礎に料率を掛ける、fixed_monthly＝毎月の定額、manual＝分配明細などの額をそのまま計上（額は人が入れる） |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.terms.baseKind

料率を掛ける基礎。calcMethod が rate のときだけ書き、そのときは必ず書く

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | "gross_sales"・"after_window_fee"・"after_window_fee_and_expenses"・"committee_income"・"committee_income_after_expenses" のどれか | gross_sales＝売上、after_window_fee＝窓口手数料を引いた額、after_window_fee_and_expenses＝窓口手数料と経費を引いた額、committee_income＝本委員会収入、committee_income_after_expenses＝本委員会収入から委員会の経費を引いた額 |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.terms.rate

料率。calcMethod が rate のときだけ書き、そのときは必ず書く

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | 契約書の表記のままの率の文字（数字と小数点と % か ％。例 "5%"・"12.5％"） | 料率。契約書の表記のまま % を付けて書く。漢数字・割・分で書かれていて数字にできないときは、値を書かずに unread に書く |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.terms.windowFeeRate

窓口手数料率。baseKind が after_window_fee か after_window_fee_and_expenses のときだけ書き、そのときは必ず書く

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | 契約書の表記のままの率の文字（数字と小数点と % か ％。例 "5%"・"12.5％"） | 窓口手数料率。契約書の表記のまま % を付けて書く |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.terms.fixedAmount

毎月の定額。calcMethod が fixed_monthly のときだけ書き、そのときは必ず書く

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | 契約書の表記のままの額の文字（数字・カンマ・円。例 "3,000,000円"） | 毎月の定額（税抜）。契約書の表記のまま。「万」や漢数字で書かれていて読めないときは、値を書かずに unread に書く |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.terms.advance

前払金（あとの発生額から充当する額）。契約書に無ければ省く（0円になる）

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | 契約書の表記のままの額の文字（数字・カンマ・円。例 "3,000,000円"） | 前払金（税抜）。契約書の表記のまま |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.terms.minPayment

支払の下限。契約書に無ければ省く（下限なしになる）

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | 契約書の表記のままの額の文字（数字・カンマ・円。例 "3,000,000円"） | 支払の下限（税抜）。この額に満たない期は翌期へ繰り越す。契約書の表記のまま |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.terms.channels

対象の流通。calcMethod が rate で、契約書が流通を絞っているときだけ書く。絞っていなければ省く（すべての流通になる）

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | "theatrical"・"rental"・"sell"・"digital"・"broadcast"・"overseas"・"other" のどれかの配列（1個以上） | theatrical＝劇場、rental＝レンタル、sell＝セル、digital＝配信、broadcast＝放送、overseas＝海外、other＝そのほか。区分の決まっていないビデオグラムは rental と sell の両方を選んだときだけ入る |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.terms.expenseCategories

控除する経費の費目。baseKind が経費を引くもの（after_window_fee_and_expenses・committee_income_after_expenses）のときだけ書き、そのときは必ず書く

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `value` | 必ず | 空でない文字の配列（1個以上） | 控除する経費の費目の名前（例 "宣伝費"）。契約書で決めた費目を1つずつ |
| `clause` | 必ず | 空でない文字 | この値が書いてある条項。契約書の書き方のまま短く（例 "第5条1項"） |
| `page` | 必ず | 1 以上の整数 | この値が書いてある契約書のページ。1から数える。source.pages 以下 |

### $.unread[]

契約書に書いてあるのに読めない・決められない欄1つ。その欄は省く

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `field` | 必ず | "effectiveFrom"・"terms.calcMethod"・"terms.baseKind"・"terms.rate"・"terms.windowFeeRate"・"terms.fixedAmount"・"terms.advance"・"terms.minPayment"・"terms.channels"・"terms.expenseCategories" のどれか | 読めなかった欄の名前（例 "terms.rate"） |
| `reason` | 必ず | 空でない文字 | 読めなかった理由と、契約書の表記（例 "料率が「五分」と書かれ、数字にできない"） |

### $.unsupported[]

契約書にあるが、この言語で書けない条件1つ

| 欄 | 必ず書く | 形 | 意味 |
|---|---|---|---|
| `clause` | 必ず | 空でない文字 | その条件が書いてある条項（例 "第6条4項"） |
| `page` | 必ず | 1 以上の整数 | その条件が書いてある契約書のページ |
| `summary` | 必ず | 空でない文字 | 条件の文面の要約（例 "売上の累計が1億円を超えた月から料率を7%に上げる"） |

## 小さな見本（架空。確かめるに通ると problems は []）

```json
{
  "format": "royalty-deal/1",
  "source": {
    "document": "架空の監督契約書.pdf",
    "pages": 6
  },
  "holder": {
    "partyName": "架空 太郎",
    "category": "director"
  },
  "effectiveFrom": {
    "value": "2027-01",
    "clause": "第8条1項",
    "page": 4
  },
  "terms": {
    "calcMethod": {
      "value": "rate",
      "clause": "第5条1項",
      "page": 3
    },
    "baseKind": {
      "value": "after_window_fee",
      "clause": "第5条1項",
      "page": 3
    },
    "rate": {
      "value": "5%",
      "clause": "第5条1項",
      "page": 3
    },
    "windowFeeRate": {
      "value": "20%",
      "clause": "第5条2項",
      "page": 3
    },
    "channels": {
      "value": [
        "digital",
        "broadcast"
      ],
      "clause": "第2条",
      "page": 2
    }
  },
  "unread": [],
  "unsupported": []
}
```

版 royalty-deal/1 の識別子は royalty-deal の版 1。任意の欄を足しても版は変えない。必ず書く欄を足す・欄の意味を変えるときは版を上げる。
