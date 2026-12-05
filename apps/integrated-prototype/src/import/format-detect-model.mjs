// 売上報告の書式の自動判定（純関数）。取引先ごとの書式を、過去に登録した取込（シート名・見出しの行の列名・ファイル名の形）から覚え、
// 新しいファイルがどの取引先×報告の種類×列対応の書式かを、根拠つきで推す。書式を別の表に書き足さず、登録した取込そのものを手本にする
// （同じ取引先の書式が変わっても、次に登録した取込から新しい書式を覚える）。
// 点のつけ方（旧の取込の Signature と同じ3つの手がかり。満点 10）:
// - 見出しの列名: 手本の列名のうち、新しいファイルの見出しにある割合 × 6（全部あれば 6。列の並びは見ない）
// - シート名: 手本のシートと同じ名前のシートがある 2、手本のシートの組み（名前の集合）が同じ +1
// - ファイル名の形: 数字の並びを # にした形が同じ 1
// 見出しの列名が半分に満たない手本は候補にしない（シート名やファイル名だけでは決めない）。
import {detectHeaderRow} from './header-detect.mjs';
import {normalizeHeader} from './column-synonyms.mjs';

export const DETECT_MIN_SCORE = 6;
const HEADER_WEIGHT = 6;
const cellText = (value) => (value === null || value === undefined ? '' : String(value)).trim();
const unique = (list) => [...new Set(list)];

// ファイル名の形。拡張子と数字の並び・日付の形・前後の空白をならす（例「架空配信U_済12_hol3_2027-03.xlsx」→「架空配信u_済#_hol#_#-#」）
export function fileNamePattern(name) {
  const base = cellText(name).replace(/\.[A-Za-z0-9]{1,5}$/, '').normalize('NFKC').toLowerCase();
  return base.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

export const headerKey = (text) => normalizeHeader(cellText(text));

// 抽出した原本（sheets: [{name, rows}]）から、シートごとの見出しの行と列名を取り出す
export function fileFeatures({fileName, sheets}) {
  const list = (Array.isArray(sheets) ? sheets : []).map((sheet) => {
    const rows = Array.isArray(sheet?.rows) ? sheet.rows : [];
    const detection = detectHeaderRow(rows);
    const headers = detection.row ? (rows[detection.row - 1] || []).map(cellText).filter(Boolean) : [];
    return {name: cellText(sheet?.name), headerRow: detection.row, headers};
  });
  return {fileName: cellText(fileName), pattern: fileNamePattern(fileName), sheetNames: list.map((sheet) => sheet.name), sheets: list};
}

function sameSet(a, b) {
  const x = unique(a), y = new Set(b);
  return x.length === y.size && x.every((value) => y.has(value));
}

// 手本1つ（過去の取込）と新しいファイルの点。手本: {sheetName, sheetNames, headers, pattern}
export function scoreAgainst(features, sample) {
  const wanted = unique((sample.headers || []).map(headerKey).filter(Boolean));
  if (!wanted.length) return null;
  let best = null;
  for (const sheet of features.sheets) {
    const have = new Set(sheet.headers.map(headerKey));
    const hits = wanted.filter((key) => have.has(key)).length;
    const ratio = hits / wanted.length;
    const sheetHit = Boolean(sample.sheetName) && sheet.name === sample.sheetName;
    const candidate = {sheet, hits, ratio, sheetHit};
    if (!best || ratio > best.ratio || (ratio === best.ratio && sheetHit && !best.sheetHit)) best = candidate;
  }
  if (!best || best.ratio < 0.5) return null;
  const reasons = [];
  let score = best.ratio * HEADER_WEIGHT;
  reasons.push(best.ratio === 1 ? `見出しの列名 ${wanted.length}列がすべて同じ（シート「${best.sheet.name}」の${best.sheet.headerRow}行目）`
    : `見出しの列名 ${wanted.length}列のうち ${best.hits}列が同じ（シート「${best.sheet.name}」の${best.sheet.headerRow}行目）`);
  if (best.sheetHit) { score += 2; reasons.push(`シート名「${sample.sheetName}」が同じ`); }
  if (Array.isArray(sample.sheetNames) && sample.sheetNames.length > 1 && sameSet(features.sheetNames, sample.sheetNames)) {
    score += 1;
    reasons.push(`シートの組み（${sample.sheetNames.join('・')}）が同じ`);
  }
  if (sample.pattern && sample.pattern === features.pattern) { score += 1; reasons.push('ファイル名の形が同じ'); }
  return {score, reasons, sheetName: best.sheet.name, headerRow: best.sheet.headerRow};
}

// 手本の一覧と照らして、取引先×報告の種類×列対応ごとに一番よい点の候補を返す。
// 手本: {partnerId, partnerName, kind, profileId, profileName, mappingVersionId, fileName, sheetName, sheetNames, headers}
// 返り値: {status: 'matched'|'ambiguous'|'none', best, candidates}
export function detectFormat(features, samples) {
  const byKey = new Map();
  for (const sample of samples || []) {
    const result = scoreAgainst(features, {...sample, pattern: sample.pattern ?? fileNamePattern(sample.fileName)});
    if (!result) continue;
    const key = `${sample.partnerId}|${sample.kind}|${sample.profileId}`;
    const prev = byKey.get(key);
    if (!prev || result.score > prev.score) {
      byKey.set(key, {partnerId: sample.partnerId, partnerName: sample.partnerName, kind: sample.kind, profileId: sample.profileId, profileName: sample.profileName,
        mappingVersionId: sample.mappingVersionId, sampleFileName: sample.fileName, ...result});
    }
  }
  const candidates = [...byKey.values()].sort((a, b) => b.score - a.score || String(a.partnerName).localeCompare(String(b.partnerName), 'ja')).slice(0, 5);
  const best = candidates[0] || null;
  if (!best || best.score < DETECT_MIN_SCORE) return {status: 'none', best: null, candidates};
  const second = candidates[1];
  // 2位との差が1点未満で、取引先か種類が違えば決めない（人に選んでもらう）
  if (second && best.score - second.score < 1 && (second.partnerId !== best.partnerId || second.kind !== best.kind)) return {status: 'ambiguous', best, candidates};
  return {status: 'matched', best, candidates};
}

// 保存した表の選択の canonical_csv の1行目（見出し）を読む。値に , や " を含む列名は CSV の引用で書かれている
export function csvHeaderLine(text) {
  const source = String(text || '');
  const out = [];
  let cell = '', quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const ch = source[index];
    if (quoted) {
      if (ch === '"' && source[index + 1] === '"') { cell += '"'; index += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { out.push(cell); return out.map(cellText); } else cell += ch;
  }
  out.push(cell);
  return out.map(cellText);
}
