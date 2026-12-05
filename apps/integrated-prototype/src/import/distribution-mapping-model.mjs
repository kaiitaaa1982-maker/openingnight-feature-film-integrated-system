// 売上報告の取込の列対応で決める「流通区分」（売上の明細の販売方式。売上管理表の行を決める sale_distribution_versions の distribution_code）。
// 列対応の1行は2つの形のどちらか:
//   固定: {target:'distribution_code', mode:'literal', value:'tvod'}            報告1通を同じ区分にする
//   読み替え: {target:'distribution_code', mode:'lookup', source:'販売種別', map:[{from:'TVOD', to:'tvod'}, …]}
//             列の値（前後の空白を除いた文字）を区分に読み替える。読み替えに無い値は空（区分を書かない＝報告の種類の「区分未確認」のまま）
// 画面（wizard-model・SalesImportWizard）とサーバー（app.mjs の列対応の確かめ・変換・プレビュー）が同じ関数を使う。DB に触れない。
// 区分の一覧は src/reporting.sql の distribution_types と同じ。サーバーは登録の前に表で有無も確かめる。

export const DISTRIBUTION_CHOICES = Object.freeze([
  {code: 'theatrical', family: 'theatrical', label: '劇場配給'},
  {code: 'package_rental', family: 'package', label: 'ビデオグラム・レンタル'},
  {code: 'package_sell', family: 'package', label: 'ビデオグラム・セル'},
  {code: 'est', family: 'digital', label: '配信・EST'},
  {code: 'tvod', family: 'digital', label: '配信・TVOD'},
  {code: 'svod', family: 'digital', label: '配信・SVOD'},
  {code: 'avod', family: 'digital', label: '配信・AVOD'},
  {code: 'broadcast_free', family: 'broadcast', label: '放送・地上波'},
  {code: 'broadcast_bs', family: 'broadcast', label: '放送・BS'},
  {code: 'broadcast_cs', family: 'broadcast', label: '放送・CS'},
  {code: 'broadcast_cable', family: 'broadcast', label: '放送・CATV'},
].map(Object.freeze));

export const DISTRIBUTION_REASON = '取込の列対応から';
const MAX_ENTRIES = 200;
const MAX_FROM = 200;

// 報告の種類（取込の kind）で選べる区分
export function choicesForKind(kind) {
  return DISTRIBUTION_CHOICES.filter((choice) => choice.family === kind);
}

export function distributionLabel(code) {
  return DISTRIBUTION_CHOICES.find((choice) => choice.code === code)?.label || null;
}

// 区分がこの報告の種類で使えるか。使えなければ利用者向けの文、使えれば null
export function distributionProblem(code, kind) {
  const choice = DISTRIBUTION_CHOICES.find((item) => item.code === code);
  if (!choice) return `流通区分「${String(code).slice(0, 40)}」は選べません`;
  if (choice.family !== kind) return `流通区分「${choice.label}」はこの報告の種類では使えません`;
  return null;
}

// 列対応の読み替えの1行を確かめて正規化する。誤りは Error で投げる（列対応の確かめと同じ扱い）
export function normalizeLookupRule(raw) {
  const source = String(raw?.source || '').trim();
  if (!source) throw new Error('流通区分の読み替えに使う元の列が空です');
  const entries = Array.isArray(raw?.map) ? raw.map : [];
  if (!entries.length || entries.length > MAX_ENTRIES) throw new Error(`流通区分の読み替えは1〜${MAX_ENTRIES}件です`);
  const seen = new Set();
  const map = entries.map((entry) => {
    const from = String(entry?.from ?? '').trim();
    const to = String(entry?.to ?? '').trim();
    if (!from || from.length > MAX_FROM) throw new Error(`流通区分の読み替えの元の値は1〜${MAX_FROM}文字です`);
    if (seen.has(lookupKey(from))) throw new Error(`流通区分の読み替えの元の値が重なっています: ${from}`);
    seen.add(lookupKey(from));
    if (!DISTRIBUTION_CHOICES.some((choice) => choice.code === to)) throw new Error(`流通区分「${to}」は選べません`);
    return {from, to};
  });
  return {target: 'distribution_code', mode: 'lookup', source, map};
}

// 読み替えの比べ方: 前後の空白を除き、全角・半角（NFKC）と大文字・小文字をそろえる（ＴＶＯＤ・tvod・TVOD を同じ値とみる）
export function lookupKey(value) {
  return String(value ?? '').normalize('NFKC').trim().toUpperCase();
}

// 読み替えの1行を1行の値に当てる。読み替えに無い値は ''（区分を書かない）
export function lookupValue(rule, values) {
  const text = lookupKey(values?.[rule.source]);
  if (!text) return '';
  return rule.map.find((entry) => lookupKey(entry.from) === text)?.to || '';
}

// 列対応の区分の行が、報告の種類で使えるか。使えなければ利用者向けの文、使える（または区分の行が無い）なら null
export function distributionRuleProblem(rule, kind) {
  if (!rule) return null;
  if (!choicesForKind(kind).length) return 'この報告の種類では流通区分を使えません。流通区分の行を外してください';
  const codes = rule.mode === 'lookup' ? rule.map.map((entry) => entry.to) : rule.mode === 'literal' ? [rule.value] : [];
  for (const code of codes) {
    const problem = distributionProblem(code, kind);
    if (problem) return problem;
  }
  return null;
}

// 確かめ（プレビュー）の売上の行のうち、区分が決まらなかった行の数（列対応に区分の行があるときだけ数える。無ければ 0）
export function unclassifiedCount(mappings, previewRows) {
  if (!(mappings || []).some((rule) => rule.target === 'distribution_code')) return 0;
  return (previewRows || []).filter((row) => row.destination === 'sale_lines' && !row.distributionCode).length;
}

// 列の値の一覧（画面の読み替えの表に出す）。空の値は除き、出た順
export function distinctValues(rows, column) {
  const out = [];
  for (const row of rows || []) {
    const text = String(row?.[column] ?? '').trim();
    if (text && !out.some((value) => lookupKey(value) === lookupKey(text))) out.push(text);
  }
  return out;
}

// 列の値から区分の候補（値の文字に区分の語がそのまま入っているときだけ。推し量らず、無ければ ''）
const HINTS = Object.freeze([['TVOD', 'tvod'], ['TOD', 'tvod'], ['EST', 'est'], ['SVOD', 'svod'], ['SOD', 'svod'], ['AVOD', 'avod']]);
export function suggestedCode(value, kind) {
  if (kind !== 'digital') return '';
  const text = String(value || '').toUpperCase();
  if (/^[A-Z]+$/.test(text)) return HINTS.find(([word]) => word === text)?.[1] || '';
  return '';
}
