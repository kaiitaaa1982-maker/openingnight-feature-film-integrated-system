// 日々スケの JSON（言語 call-sheet/1）のガイドの、手で書く節（書く順番・よくある誤り）と小さな見本。
// 欄の一覧と言語に入れないものは call-sheet-language.mjs の定義から作る。ガイドの全体は callSheetGuide() が組み立てる。
import {CALL_SHEET_LANGUAGE_ID, CALL_SHEET_NOT_IN_LANGUAGE, callSheetJsonSchema} from './call-sheet-language.mjs';
import {buildGuide} from '../languages/language-guide-model.mjs';

export const CALL_SHEET_GUIDE_STEPS = Object.freeze([
  'work を書く。案件・作品のコードは統合システムにあるものと同じにする（分からなければ人に聞く）。unit は撮影の班',
  'characters に、どの枚かに出る役を全部書く（枚が何枚あっても、役とロケ地は JSON の先頭に1回だけまとめて書く）。key は短い英小文字。役名・演じる人の名前は日々スケのとおりに写し、書いてなければ null',
  'グループで呼ぶ役（バンド・家族など）があれば groups に書く。cast・who では「@グループ名」と書ける',
  'locations にロケ地を書く。最初のロケ地が、シーンのロケ地の既定になる',
  'sheets に PDF 1枚ずつを、古い版から順に書く（同じ日は仮のあとに決）。date と weekday は PDF の日付と曜日のまま。合わなければ PDF を読み直す',
  'rows に、PDF の上から順に行を書く。シーンなら s、移動・食事・準備などの帯なら slot と label、その日すでに出た S# をもう一度撮るなら again: true。紙面の「場所」の列は head に、紙面の文字のまま書く（ロケ地の key ではない）',
  '紙面に無い値は、欄を省くか null にする（どちらでも同じ）。空の文字 "" や推測の値を入れない',
  'calls に入り時間を書く。who は役の key か @グループ名、place はロケ地の key。時刻の無い入りは time: null にして note に書く',
  '紙面の情報は、できる限り詳しく写す（代表 2026-11-29「できる限り詳細に」）。欄の無い情報は捨てずに、行の note か、帯・2回目の行の label の後ろの括弧に書く。帯と2回目の行は cast・team・note を持てないので、label の後ろに（2回目・柱・昼夜・日替・頁・EX・班・備考）のうち紙面にあるものを「・」で並べる（例 "S#20 客席にゾンビが乱入（2回目・ステージ・D・日替①・0.5頁・EX：仕込みゾンビ3人）"、"映画用楽曲撮影 …（ライブ班・1部終了後）"）',
  '時刻の欄が2行以上にまたがる（1つの枠の時刻が帯とシーンの両方にかかる）ときは、かかる行のどれにも同じ時刻を書く',
  '確かめる（POST …/check）に通し、problems が [] になるまで直す',
]);

export const CALL_SHEET_GUIDE_MISTAKES = Object.freeze([
  '時刻を 9:00 と書く。いつも2桁の 09:00 にする（00:00〜23:59）',
  '24時を越える時刻（24:30・25:00 など）を start・end・time に書く。書けないので、その行は rows に書かず、枚の notes に紙面のまま1行で書く（例 "撤収 24:30〜25:30"）。label に時刻を混ぜない',
  'S# を数で書く（"s": [1]）。いつも文字の配列にする（"s": ["1"]）',
  '同じ日に同じ S# をシーンの行で2回書く。2回目は again: true の行にする',
  '帯の行（slot）に cast や note を書く。帯の行に書けるのは slot・label・start・end だけ',
  '2回目の行（again）に dn・pages・synopsis を書く。それらは1回目のシーンの行に書く',
  'cast・who に役名（葵）を書く。characters の key（aoi）か @グループ名を書く',
  '同じ枚で同じ役の入りを2件書く（@グループで広げた役を含む）。入りは1日に1役1件。紙面に2つの時刻があれば、2つ目は1件目の note に書く',
  '日の出だけ・日の入りだけを書く。両方書くか、両方とも書かない',
  'PDF に無い欄を足す（ギャラ・車両・弁当の数など）。知らない欄は誤りになる。必要なら人に言語へ足すよう頼む',
  'お金（出演料・謝礼・弁当代など）を notes に写す。お金は notes にも書かない。お金でない連絡事項（集合の注意・車両の台数など）は notes に書いてよい',
  '原本のファイル名を言い換える。file は紙面にあるファイル名のまま書く',
  '昼夜の欄の「作りD」「作りN」を dn にそのまま書く、または dn を空にする。dn は D・N・DN のどれかにし、「作りD」は dnLabel に書く（"dn": "D", "dnLabel": "作りD"。代表 2026-11-29）。「E?」のように D・N・DN に当てられない書き方は dn を null にして dnLabel に紙面のまま書く（シーンの表は D・N・DN しか受けない）',
  'EX の欄に役名と人数（例 本物ゾンビ5人）があるのに、cast にその役か EX の役の片方しか書かない。その役（本物ゾンビ）と EX の役（本物ゾンビEX）の両方を cast に書き、人数は note に書く。EX の役は characters に extra: true で書く（役の細かな設定として両方を残す。代表 2026-11-29）',
  '役の欄に〇・略字のほかの書き込み（年齢などの数字・×）があるのを捨てる。数字はその役が出るとして cast に入れ、書き込みを note に写す（例 "三竹真由美の欄に32"）。× のように出るか分からない印は cast に入れず note に写し、人に聞く',
  '役の欄の「声」を捨てる、または出演に入れない。「声」は声の芝居なので、その役を cast に入れ、note に写す（例 "葵の欄に「声」"）。見出しの無い役の欄の「声」は、誰の声か分かる役（その作品で決めた役）を cast に入れ、note に見出しの無い欄だったことを書く（代表 2026-12-01・12-04）',
  '役の欄の「UP」をその役が出る印として cast に入れる。「UP」はその役者がその行で撮影を終える（クランクアップ）印で、出演の印ではない。cast に入れず、行の note に「UP（この行で撮影終了）：役名」と書く。S# の無い行に UP だけがあれば、すぐ上のシーンの行の note に書く（代表 2026-12-04）',
  '役の欄の「？」を出演として cast に入れる。「？」は出るか分からない印なので cast に入れず、note に「〇〇の欄に？」と写して人に聞く。結果が分かったら note に足す（例 "葵の欄に？（結果、出なかった）"。代表 2026-12-04）',
]);

export const CALL_SHEET_CHECK_NOTES = Object.freeze([
  '1回では全部の誤りが出ないことがある。手書きの決まり（曜日・役のキーなど）の誤りが同じ場所かその上を指していると、その下の形の誤りは直したあとの次の回に出る。problems が [] になるまで繰り返す',
]);

// 小さな見本（架空。人物・場所・作品は実在しない）。test/languages.test.mjs が確かめるに通して problems が [] であることを見る
export const CALL_SHEET_MINI_SAMPLE = Object.freeze({
  work: {projectCode: 'DEMO-MINI', projectTitle: '架空の短編（架空）', workCode: 'DEMO-MINI-1', workTitle: '朝の坂道（架空）', unit: '本隊'},
  characters: [{key: 'hana', name: '花', short: '花', actor: null}],
  locations: [{key: 'hill', name: '架空坂'}],
  sheets: [{
    file: 'mini-day1.pdf', stamp: '仮', date: '2026-12-01', weekday: '火', crew: '本隊',
    rows: [
      {s: ['1'], dn: 'D', pages: 0.5, head: '坂道', synopsis: '花が坂を上る', start: '09:00', end: '10:00', cast: ['hana']},
      {slot: 'meal', label: '昼食休憩', start: '12:00', end: '13:00'},
    ],
    calls: [{who: ['hana'], time: '08:00', place: 'hill'}],
  }],
});

export function callSheetGuide({name, purpose}) {
  return buildGuide({id: CALL_SHEET_LANGUAGE_ID, name, purpose, jsonSchema: callSheetJsonSchema(), guide: {
    definitionPath: 'src/production/call-sheet-language.mjs',
    steps: CALL_SHEET_GUIDE_STEPS, mistakes: CALL_SHEET_GUIDE_MISTAKES, checkNotes: CALL_SHEET_CHECK_NOTES, notInLanguage: CALL_SHEET_NOT_IN_LANGUAGE, sample: CALL_SHEET_MINI_SAMPLE,
  }});
}
