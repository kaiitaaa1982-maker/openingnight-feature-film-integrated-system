// 言語 royalty-deal/1 の評価セットの、言語ごとの部品。scripts/eval-language.mjs が使う。
// - paperOf: 正解の条件書（cases.json の answer）と問題の付け足し（paper）から、契約書の紙面の文字（PDF を読んだ結果に近いテキスト）を作る。
//   紙面は JSON の欄名を使わず、契約書らしい条文（第○条・第○項・甲乙・ページ区切り）で書く（AI が欄名を写すだけにならないように）。
//   値は契約書の表記で書く（率は正解の文字のまま、額は「金…円（消費税別）」）。
// - factsOf・compareFacts: 答えの事実を正解と比べる。率は bp、額は円に読んだ値で比べる（「12.5％」と「12.5%」は同じ）。条項とページも値ごとに比べる。
// データは架空だけ（cases.json）。
import {readRate, readYen} from '../../../src/royalty/royalty-deal-model.mjs';
import {ROYALTY_DEAL_FIELDS} from '../../../src/royalty/royalty-deal-language.mjs';

export const promptTitle = '# 依頼: 契約書の紙面を、言語 royalty-deal/1 の条件書（JSON）に起こす';

const FIELDS = Object.keys(ROYALTY_DEAL_FIELDS);
const PARTY = '架空フィルム株式会社';
const ROLE_TITLES = Object.freeze({director: '監督契約書', screenplay: '脚本契約書', music: '音楽制作契約書', original: '原作使用契約書', creator: '制作契約書', other: '業務委託契約書'});
const CHANNEL_WORDS = Object.freeze({theatrical: '劇場上映', rental: 'レンタル', sell: 'セル（販売）', digital: '配信', broadcast: '放送', overseas: '海外販売', other: 'そのほかの利用'});
const BASE_WORDS = Object.freeze({
  gross_sales: '本作品の売上高（消費税を除く。）',
  after_window_fee: '本作品の売上高（消費税を除く。）から窓口手数料を控除した額',
  after_window_fee_and_expenses: '本作品の売上高（消費税を除く。）から窓口手数料および経費を控除した額',
  committee_income: '本作品の製作委員会の収入のうち、甲に帰属する額',
  committee_income_after_expenses: '本作品の製作委員会の収入のうち、甲に帰属する額から、委員会の経費を控除した額',
});
const HEADINGS = Object.freeze({
  effectiveFrom: '適用開始', 'terms.calcMethod': 'ロイヤリティ', 'terms.baseKind': 'ロイヤリティ', 'terms.rate': 'ロイヤリティ', 'terms.windowFeeRate': '窓口手数料',
  'terms.fixedAmount': '定額のロイヤリティ', 'terms.advance': '前払金', 'terms.minPayment': '支払の下限', 'terms.channels': '対象の範囲', 'terms.expenseCategories': '控除する経費', unsupported: '特約',
});
// 条項の番号の隙間を埋める、ロイヤリティと関係の無い条（条件の読み取りを邪魔しない定型文）。番号ごとに別の条になるよう、番号で選ぶ
const FILLERS = Object.freeze([
  {heading: '秘密保持', text: '甲および乙は、本契約によって知った相手方の秘密を、第三者に漏らしてはならない。'},
  {heading: 'クレジット', text: '本作品におけるクレジットの表記は、甲が定める。'},
  {heading: '協議', text: '本契約に定めのない事項は、甲乙が誠意をもって協議して定める。'},
  {heading: '通知', text: '本契約に基づく通知は、書面で行う。'},
  {heading: '権利義務の譲渡', text: '甲および乙は、相手方の承諾なく、本契約上の地位を第三者に譲渡してはならない。'},
  {heading: '管轄', text: '本契約に関する紛争は、甲の本店所在地を管轄する地方裁判所を第一審の専属的合意管轄裁判所とする。'},
  {heading: '反社会的勢力の排除', text: '甲および乙は、自らが反社会的勢力でないことを表明し、保証する。'},
  {heading: '完全合意', text: '本契約は、本作品に関する甲乙間の合意のすべてである。'},
]);

const citedAt = (document, field) => {
  const [first, second] = field.split('.');
  const value = (second ? document?.terms : document)?.[second ?? first];
  return value === undefined || value === null ? null : value;
};
const CLAUSE = /^第(\d+)条(?:(\d+)項)?$/;
export const parseClause = (clause) => {
  const match = CLAUSE.exec(String(clause ?? ''));
  return match ? {article: Number(match[1]), paragraph: match[2] ? Number(match[2]) : null} : null;
};

const amountText = (value) => `金${value}（消費税別）`;
const monthText = (value) => `${Number(value.slice(0, 4))}年${Number(value.slice(5, 7))}月`;
const listText = (list) => list.join('、');

// 欄1つの条文。notation はその欄の値の書き方を契約書の表記で上書きする文字（無ければ正解の文字のまま）
function sentenceOf(field, value, notation) {
  const text = notation ?? value;
  switch (field) {
    case 'effectiveFrom': return `本契約に基づくロイヤリティは、${monthText(value)}分の計上から適用する。`;
    case 'terms.calcMethod':
      if (value === 'rate') return '甲は乙に対し、本作品の収入に所定の料率を乗じた額を、ロイヤリティとして支払う。';
      if (value === 'fixed_monthly') return '甲は乙に対し、ロイヤリティとして、毎月一定の額を支払う。';
      return '甲は乙に対し、ロイヤリティとして、甲が分配明細に基づいて乙へ通知した額を、そのまま支払う。';
    case 'terms.baseKind': return `料率を乗じる基礎は、${BASE_WORDS[value]}とする。`;
    case 'terms.rate': return `ロイヤリティの料率は、${text}とする。`;
    case 'terms.windowFeeRate': return `窓口手数料率は、${text}とする。`;
    case 'terms.fixedAmount': return `毎月の定額は、${notation ?? amountText(value)}とする。`;
    case 'terms.advance': return `甲は乙に対し、前払金として${notation ?? amountText(value)}を支払う。前払金は、以後に発生するロイヤリティの額から充当する。`;
    case 'terms.minPayment': return `甲は、各支払期に乙へ支払うロイヤリティの額が${notation ?? amountText(value)}に満たないときは、その支払を翌期に繰り越す。`;
    case 'terms.channels': return `ロイヤリティの対象は、本作品の${listText(value.map((channel) => CHANNEL_WORDS[channel]))}による売上に限る。`;
    case 'terms.expenseCategories': return `控除する経費は、${listText(value)}に限る。`;
    default: throw new Error(`紙面にできない欄: ${field}`);
  }
}

// 紙面に出す条文の一覧（条項・ページ・欄・文）
function itemsOf(testCase) {
  const {answer, paper = {}} = testCase;
  const out = [];
  for (const field of FIELDS) {
    const cited = citedAt(answer, field);
    if (cited) out.push({field, order: FIELDS.indexOf(field), clause: cited.clause, page: cited.page, text: sentenceOf(field, cited.value, paper.notation?.[field])});
  }
  for (const entry of paper.unreadClauses || []) out.push({field: entry.field, order: FIELDS.indexOf(entry.field), clause: entry.clause, page: entry.page, text: entry.text});
  (answer.unsupported || []).forEach((entry, index) => out.push({field: 'unsupported', order: FIELDS.length, clause: entry.clause, page: entry.page, text: paper.unsupportedTexts[index]}));
  return out.sort((a, b) => a.page - b.page || parseClause(a.clause).article - parseClause(b.clause).article
    || (parseClause(a.clause).paragraph ?? 0) - (parseClause(b.clause).paragraph ?? 0) || a.order - b.order);
}

// 条の一覧 [{article, page, heading, paragraphs: [{paragraph, text}]}]（定型の条を隙間に足す）
function articlesOf(testCase) {
  const items = itemsOf(testCase);
  const articles = [];
  for (const item of items) {
    const {article, paragraph} = parseClause(item.clause);
    let target = articles.find((a) => a.article === article && a.page === item.page);
    if (!target) { target = {article, page: item.page, heading: HEADINGS[item.field], paragraphs: [], continued: articles.some((a) => a.article === article)}; articles.push(target); }
    let para = target.paragraphs.find((p) => p.paragraph === paragraph);
    if (!para) { para = {paragraph, parts: []}; target.paragraphs.push(para); }
    para.parts.push(item.text);
  }
  // 隙間の番号の条は、前後の条のページの間に均して置く（空のページを作らない）
  const anchors = [{article: 0, page: 1}, ...articles.map(({article, page}) => ({article, page}))].sort((a, b) => a.article - b.article || a.page - b.page);
  const used = new Set(articles.map((a) => a.article));
  const last = Math.max(0, ...used);
  for (let number = 1; number <= last; number += 1) {
    if (used.has(number)) continue;
    const previous = anchors.filter((a) => a.article < number).at(-1);
    const next = anchors.find((a) => a.article > number);
    const page = previous.page + Math.floor(((number - previous.article) * (next.page - previous.page)) / (next.article - previous.article));
    const filler = number === 1
      ? {heading: '目的', text: `本契約は、甲が製作する映画『${testCase.paper.workTitle}』（以下「本作品」という。）に関し、乙が受け取るロイヤリティの条件を定める。`}
      : FILLERS[(number - 2) % FILLERS.length];
    articles.push({article: number, page, heading: filler.heading, paragraphs: [{paragraph: null, parts: [filler.text]}], continued: false});
  }
  return articles.sort((a, b) => a.article - b.article || a.page - b.page);
}

const ROLE_OF = (answer) => ROLE_TITLES[answer.holder.category];

// 紙面の全体（ページごとに、条を並べ、最後に「— n —」）
export function paperOf(testCase) {
  const {answer, paper} = testCase;
  const articles = articlesOf(testCase);
  const pages = [];
  for (let page = 1; page <= answer.source.pages; page += 1) {
    const out = [];
    if (page === 1) {
      out.push(`原本のファイル名: ${answer.source.document}（全${answer.source.pages}頁）`, '', `『${paper.workTitle}』 ${ROLE_OF(answer)}`, '',
        `${PARTY}（以下「甲」という。）と${answer.holder.partyName}（以下「乙」という。）は、本作品に関するロイヤリティについて、次のとおり合意する。`, '');
    }
    for (const article of articles.filter((a) => a.page === page)) {
      out.push(article.continued ? `（第${article.article}条の続き）` : `第${article.article}条（${article.heading}）`);
      for (const para of article.paragraphs) out.push(`${para.paragraph ? `${para.paragraph}　` : ''}${para.parts.join('')}`);
      out.push('');
    }
    if (page === answer.source.pages) {
      out.push('本契約の成立を証するため、本書2通を作成し、甲乙記名押印のうえ各1通を保有する。', '', `甲　${PARTY}`, `乙　${answer.holder.partyName}`, '');
    }
    out.push(`— ${page} —`, '');
    pages.push(out.join('\n'));
  }
  return pages.join('\n');
}

// ---- 事実の比べ方 ----

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const compact = (text) => (typeof text === 'string' ? text.normalize('NFKC').replace(/\s+/g, '') : null);
// 「第5条第1項」と「第5条1項」は同じ条項
const clauseKey = (text) => (typeof text === 'string' ? text.normalize('NFKC').replace(/\s+/g, '').replace(/第(\d+)項/g, '$1項') : null);
const RATE_FIELDS = ['terms.rate', 'terms.windowFeeRate'];
const YEN_FIELDS = ['terms.fixedAmount', 'terms.advance', 'terms.minPayment'];
const LIST_FIELDS = ['terms.channels', 'terms.expenseCategories'];

function valueFact(field, value) {
  if (RATE_FIELDS.includes(field)) {
    const read = typeof value === 'string' ? readRate(value) : {ok: false};
    return read.ok ? `${read.bps}bp` : `?${JSON.stringify(value)}`;
  }
  if (YEN_FIELDS.includes(field)) {
    const read = typeof value === 'string' ? readYen(value) : {ok: false};
    return read.ok ? `${read.yen}円` : `?${JSON.stringify(value)}`;
  }
  if (LIST_FIELDS.includes(field)) return Array.isArray(value) ? JSON.stringify([...value].map(String).sort()) : `?${JSON.stringify(value)}`;
  return JSON.stringify(value ?? null);
}

// 比べる事実（読んだ値・条項・ページ）
export function factsOf(doc) {
  const root = isObject(doc) ? doc : {};
  const terms = isObject(root.terms) ? root.terms : {};
  const cited = {};
  for (const field of FIELDS) {
    const holder = field.startsWith('terms.') ? terms : root;
    const entry = holder[field.replace('terms.', '')];
    cited[field] = isObject(entry) ? {value: valueFact(field, entry.value), clause: clauseKey(entry.clause), page: entry.page ?? null} : null;
  }
  const unread = Array.isArray(root.unread) ? root.unread.filter(isObject).map((entry) => String(entry.field)).sort() : [];
  const unsupported = Array.isArray(root.unsupported) ? root.unsupported.filter(isObject).map((entry) => `${clauseKey(entry.clause)}|${entry.page ?? ''}`).sort() : [];
  return {
    source: {document: isObject(root.source) ? root.source.document ?? null : null, pages: isObject(root.source) ? root.source.pages ?? null : null},
    holder: {partyName: compact(isObject(root.holder) ? root.holder.partyName : null), category: isObject(root.holder) ? root.holder.category ?? null : null},
    cited, unread, unsupported,
  };
}

// 正解と答えの事実の違い（[] なら合っている）。forbidden は答えに写してはいけない文字（注記つきの額・数字に直した率など）
export function compareFacts(answer, expected, {forbidden = []} = {}) {
  const got = factsOf(answer), want = factsOf(expected);
  const out = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (got.source.document !== want.source.document) out.push('原本のファイル名');
  if (got.source.pages !== want.source.pages) out.push('ページ数');
  if (got.holder.partyName !== want.holder.partyName) out.push('権利者の名前');
  if (got.holder.category !== want.holder.category) out.push('種別');
  for (const field of FIELDS) {
    const label = ROYALTY_DEAL_FIELDS[field];
    const a = got.cited[field], b = want.cited[field];
    if (!a && !b) continue;
    if (!a) { out.push(`${label}（書いていない）`); continue; }
    if (!b) { out.push(`${label}（無いのに書いた）`); continue; }
    if (a.value !== b.value) out.push(`${label}の値`);
    if (a.clause !== b.clause) out.push(`${label}の条項`);
    if (a.page !== b.page) out.push(`${label}のページ`);
  }
  if (!same(got.unread, want.unread)) out.push('読めない欄（unread）の欄名');
  if (got.unsupported.length !== want.unsupported.length) out.push(`書けない条件（unsupported）の件数（${got.unsupported.length}／${want.unsupported.length}）`);
  else if (!same(got.unsupported, want.unsupported)) out.push('書けない条件（unsupported）の条項とページ');
  const text = JSON.stringify(answer ?? null);
  for (const token of forbidden) if (text.includes(token)) out.push(`写してはいけないもの「${token}」`);
  return out;
}
