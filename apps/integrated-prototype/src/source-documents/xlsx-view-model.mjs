// 見る画面で Excel（xlsx・xlsm）を読むだけで見せるための読み。DOM・受け口・DB・時刻には触れない。
// 計画は会社ルートの plans/2026-11-22-source-viewer.md の判断5・6 と手順5（モック 03-excel.html の B）。
// 取り込み用の decodeXlsx（src/xlsx.mjs。値だけ）とは別に、見た目（数の書式・式・太字・塗り・罫線・寄せ・列幅・行の高さ・結合・非表示）を読む。
// - 式は計算しない・実行しない。Excel が保存した計算結果を出し、式は文字として持つ（選ぶと見える）
// - 図・グラフ・画像・マクロ（vbaProject.bin）は展開もしない。外部への参照（TargetMode="External"）と .. を含むパスは辿らない
// - <!DOCTYPE・<!ENTITY を含む XML は読まない。ファイルは 50MB まで（見る画面の共通の上限と同じ）。
//   展開して読むファイルは1つずつ上限を持つ（シートの XML は 256MB・共有の文字と書式などは 64MB まで）。展開しない図・画像・マクロは数えない
// - シートは openXlsxBook で並びだけを読み、readXlsxSheet で選んだシートだけを展開する。
//   セルはシートを開くときには解かず、行の位置だけを下調べして、行を読まれたときにその行だけを解く（20,000行×300列でも固まらないように）
import {unzipSync, strFromU8} from 'fflate';
import {XMLParser} from 'fast-xml-parser';

const MB = 1024 * 1024;
export const XLSX_VIEW_LIMITS = Object.freeze({
  maxBytes: 50 * MB,
  maxSheetXml: 256 * MB, // 展開したシートの XML 1つ
  maxPartXml: 64 * MB, // 展開した共有の文字・書式・ブックの XML 1つ
  maxRows: 20000,
  maxCols: 300,
  cacheRows: 512, // 解いた行を持っておく数（古い行から捨てる）
  scanBytes: 4 * MB, // シートを開くときの下調べで、1度に文字にする大きさ（行の区切りで切り、文字にしたら捨てる）
});

// 読めないときの誤り。code で画面の文言を分ける（size・unzipped・doctype・broken・external・path・sheet）
export class XlsxViewError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'XlsxViewError';
    this.code = code;
  }
}
const fail = (code, message) => { throw new XlsxViewError(code, message); };

const list = (value) => value == null ? [] : Array.isArray(value) ? value : [value];
const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, parseAttributeValue: false, trimValues: false,
  processEntities: true, htmlEntities: true, removeNSPrefix: true,
});
const BLOCKED_XML = /<!DOCTYPE|<!ENTITY/i;
const parseXml = (text) => {
  if (BLOCKED_XML.test(text)) fail('doctype', '外部定義（DOCTYPE・ENTITY）を含む Excel は画面の中では開きません');
  return parser.parse(text);
};
const truthy = (value) => value === '1' || value === 'true' || value === 1 || value === true;

// 列の名前（0 始まり → A, B, … Z, AA）と番地
export function columnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}
export const cellRef = (r, c) => `${columnName(c)}${r + 1}`;
// 'B12' → {r: 11, c: 1}（$ は無視）。読めなければ null
export function parseRef(ref) {
  const m = String(ref ?? '').replace(/\$/g, '').toUpperCase().match(/^([A-Z]{1,3})(\d{1,7})$/);
  if (!m) return null;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
  const r = Number(m[2]);
  return r >= 1 && c >= 1 ? {r: r - 1, c: c - 1} : null;
}
const parseRange = (ref) => {
  const [a, b] = String(ref ?? '').split(':');
  const start = parseRef(a);
  const end = b ? parseRef(b) : start;
  if (!start || !end) return null;
  return {r1: Math.min(start.r, end.r), c1: Math.min(start.c, end.c), r2: Math.max(start.r, end.r), c2: Math.max(start.c, end.c)};
};

// OOXML の文字の書き方（_x000D_ など）を文字に戻す。_x005F_ は「_」そのもの
const decodeEscapes = (text) => text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
const textRun = (value) => typeof value === 'string' ? value : value?.['#text'] ?? '';

/* ---------- 数の書式 ---------- */

// 組み込みの書式の番号（日本の Excel の既定。14 は yyyy/m/d）。和暦（g・e）と分数・指数は当てずに、保存された値を出す
const BUILTIN_FORMATS = Object.freeze({
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'yyyy/m/d', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy/m/d h:mm',
  27: '[$-411]ge.m.d', 28: '[$-411]ggge"年"m"月"d"日"', 29: '[$-411]ggge"年"m"月"d"日"', 30: 'm/d/yy', 31: 'yyyy"年"m"月"d"日"',
  32: 'h"時"mm"分"', 33: 'h"時"mm"分"ss"秒"', 34: 'yyyy"年"m"月"', 35: 'm"月"d"日"', 36: '[$-411]ge.m.d',
  37: '#,##0 ;(#,##0)', 38: '#,##0 ;(#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;(#,##0.00)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
  50: '[$-411]ge.m.d', 51: '[$-411]ggge"年"m"月"d"日"', 52: 'yyyy"年"m"月"', 53: 'm"月"d"日"', 54: '[$-411]ggge"年"m"月"d"日"',
  55: 'yyyy"年"m"月"', 56: 'm"月"d"日"', 57: '[$-411]ge.m.d', 58: '[$-411]ggge"年"m"月"d"日"',
});

// 書式を「;」で区切る（引用符・[]・\ の中の ; は区切りではない）
function splitSections(code) {
  const sections = [];
  let current = '';
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '"') {
      const end = code.indexOf('"', i + 1);
      const stop = end < 0 ? code.length : end;
      current += code.slice(i, stop + 1);
      i = stop;
    } else if (ch === '\\' || ch === '_' || ch === '*') {
      current += code.slice(i, i + 2);
      i += 1;
    } else if (ch === '[') {
      const end = code.indexOf(']', i + 1);
      const stop = end < 0 ? code.length : end;
      current += code.slice(i, stop + 1);
      i = stop;
    } else if (ch === ';') {
      sections.push(current);
      current = '';
    } else current += ch;
  }
  sections.push(current);
  return sections;
}

const DATE_LETTERS = new Set(['y', 'm', 'd', 'h', 's']);
// 1区画を字句に分ける。分からない字句は {t:'bad'}（その書式は当てない）
function tokenize(section) {
  const tokens = [];
  const lit = (v) => tokens.push({t: 'lit', v});
  for (let i = 0; i < section.length; i += 1) {
    const ch = section[i];
    const lower = ch.toLowerCase();
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      const stop = end < 0 ? section.length : end;
      lit(section.slice(i + 1, stop));
      i = stop;
    } else if (ch === '\\') { lit(section[i + 1] ?? ''); i += 1; }
    else if (ch === '_') { lit(' '); i += 1; }
    else if (ch === '*') { i += 1; }
    else if (ch === '[') {
      const end = section.indexOf(']', i + 1);
      const stop = end < 0 ? section.length : end;
      const inner = section.slice(i + 1, stop);
      i = stop;
      if (/^(?:h+|m+|s+)$/i.test(inner)) tokens.push({t: 'elapsed', v: inner[0].toLowerCase(), n: inner.length});
      else if (/^\$/.test(inner)) { const symbol = inner.slice(1).split('-')[0]; if (symbol) lit(symbol); }
      else if (/^(?:black|white|red|green|blue|yellow|magenta|cyan|color\s*\d+)$/i.test(inner)) { /* 色は付けない */ }
      else tokens.push({t: 'bad'}); // 条件（[>100]）・漢数字（[DBNum1]）など
    } else if (section.slice(i, i + 7).toLowerCase() === 'general') { tokens.push({t: 'general'}); i += 6; }
    else if (section.slice(i, i + 5).toUpperCase() === 'AM/PM') { tokens.push({t: 'ampm', v: 'long'}); i += 4; }
    else if (section.slice(i, i + 3).toUpperCase() === 'A/P') { tokens.push({t: 'ampm', v: 'short', upper: ch === 'A'}); i += 2; }
    else if (ch === '0' || ch === '#' || ch === '?') tokens.push({t: 'num', v: ch});
    else if (ch === '.') tokens.push({t: 'dot'});
    else if (ch === ',') tokens.push({t: 'comma'});
    else if (ch === '%') tokens.push({t: 'pct'});
    else if (ch === '@') tokens.push({t: 'text'});
    else if (lower === 'e' && (section[i + 1] === '+' || section[i + 1] === '-')) tokens.push({t: 'bad'});
    else if (DATE_LETTERS.has(lower) || lower === 'a') {
      let j = i;
      while (j < section.length && section[j].toLowerCase() === lower) j += 1;
      const n = j - i;
      if (lower === 'a') { if (n >= 3) tokens.push({t: 'date', v: 'a', n}); else tokens.push({t: 'bad'}); }
      else tokens.push({t: 'date', v: lower, n});
      i = j - 1;
    } else if (lower === 'g' || lower === 'e' || lower === 'b') tokens.push({t: 'bad'}); // 和暦・仏暦
    else lit(ch);
  }
  return tokens;
}

// 四捨五入（0 から遠い方へ。2 進の誤差で 1.005 が 1.00 にならないよう、10 進の桁で丸める）
function roundTo(value, digits) {
  const shifted = Number(`${value}e${digits}`);
  if (!Number.isFinite(shifted)) return value;
  return Number(`${Math.round(shifted)}e-${digits}`);
}
const groupDigits = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// General（標準）。整数は 11 桁まで、小数は有効 10 桁、それより大きい・小さい数は指数
export function formatGeneral(value) {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (Number.isInteger(value) && abs < 1e11) return String(value);
  if (abs < 1e11 && abs >= 1e-9) {
    const text = String(Number(value.toPrecision(10)));
    if (!/e/i.test(text)) return text;
  }
  const [mantissa, exponent] = value.toExponential(5).split('e');
  const m = mantissa.includes('.') ? mantissa.replace(/0+$/, '').replace(/\.$/, '') : mantissa;
  const e = Number(exponent);
  return `${m}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
}

function formatNumberSection(value, tokens, autoMinus) {
  const first = tokens.findIndex((tk) => tk.t === 'num' || tk.t === 'general');
  if (first < 0) {
    // 数の場所が無い区画（"-" だけ・文字だけ）
    if (tokens.some((tk) => tk.t !== 'lit' && tk.t !== 'pct')) return null;
    return (autoMinus ? '-' : '') + tokens.map((tk) => tk.t === 'pct' ? '%' : tk.v).join('');
  }
  if (tokens.some((tk) => tk.t === 'general')) {
    if (tokens.some((tk) => tk.t === 'num' || tk.t === 'dot')) return null;
    const body = formatGeneral(Math.abs(value));
    return (autoMinus ? '-' : '') + tokens.map((tk) => tk.t === 'general' ? body : tk.t === 'pct' ? '%' : tk.v).join('');
  }
  let last = -1;
  tokens.forEach((tk, i) => { if (tk.t === 'num') last = i; });
  // 数の場所のあいだに文字があるもの（電話番号の形・分数）は当てない
  for (let i = first; i <= last; i += 1) if (!['num', 'dot', 'comma'].includes(tokens[i].t)) return null;
  const dotAt = tokens.findIndex((tk, i) => i >= first && i <= last && tk.t === 'dot');
  const intTokens = tokens.slice(first, dotAt < 0 ? last + 1 : dotAt);
  const decTokens = dotAt < 0 ? [] : tokens.slice(dotAt + 1, last + 1).filter((tk) => tk.t === 'num');
  // 数の直後の , は千で割る（#,##0, は千円単位）。数の間の , は桁区切り
  let scale = 0;
  for (let i = last + 1; i < tokens.length && tokens[i].t === 'comma'; i += 1) scale += 1;
  if (dotAt >= 0) for (let i = dotAt - 1; i >= first && tokens[i].t === 'comma'; i -= 1) scale += 1;
  const grouping = intTokens.some((tk, i) => tk.t === 'comma' && intTokens.slice(i + 1).some((x) => x.t === 'num'));
  const intPlaces = intTokens.filter((tk) => tk.t === 'num').map((tk) => tk.v);
  const percents = tokens.filter((tk) => tk.t === 'pct').length;
  let abs = Math.abs(value) * 100 ** percents / 1000 ** scale;
  abs = roundTo(abs, decTokens.length);
  if (abs >= 1e21) return null;
  const fixed = abs.toFixed(decTokens.length);
  const [intDigitsRaw, fracDigitsRaw = ''] = fixed.split('.');
  let intDigits = intDigitsRaw === '0' ? '' : intDigitsRaw;
  const zeros = intPlaces.filter((p) => p === '0').length;
  if (intDigits.length < zeros) intDigits = intDigits.padStart(zeros, '0');
  let intText = grouping ? groupDigits(intDigits) : intDigits;
  const spaces = intPlaces.length - Math.max(intDigits.length, zeros);
  const qs = intPlaces.slice(0, Math.max(0, spaces)).filter((p) => p === '?').length;
  intText = ' '.repeat(qs) + intText;
  let frac = fracDigitsRaw;
  for (let i = decTokens.length - 1; i >= 0; i -= 1) {
    if (decTokens[i].v === '0' || frac[i] !== '0') break;
    frac = frac.slice(0, i) + (decTokens[i].v === '?' ? ' ' : '') + frac.slice(i + 1);
  }
  const numberText = intText + (dotAt >= 0 ? `.${frac}` : '');
  const negative = autoMinus && Number(fixed) !== 0;
  let out = negative ? '-' : '';
  tokens.forEach((tk, i) => {
    if (i === first) out += numberText;
    else if (i > first && i <= last) return;
    else if (tk.t === 'lit') out += tk.v;
    else if (tk.t === 'pct') out += '%';
    else if (tk.t === 'comma' && i > last) { /* 千で割る印 */ }
    else if (tk.t === 'comma') out += ',';
  });
  return out;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];
const MS_PER_DAY = 86400000;
const EPOCH_1900 = Date.UTC(1899, 11, 30);
const EPOCH_1904 = Date.UTC(1904, 0, 1);
const MAX_SERIAL_1900 = 2958465; // 9999-12-31

// シリアル値 → 年月日・時分秒。1900 年形式の 1〜59 は Excel の「1900 年 2 月 29 日」の分だけずらす。
// 日付を出せない値（0・60・負・9999 年より後）は null
export function serialParts(serial, {date1904 = false, needDate = true} = {}) {
  if (!Number.isFinite(serial) || serial < 0) return null;
  const totalSeconds = Math.round(serial * 86400);
  const day = Math.floor(totalSeconds / 86400);
  const seconds = totalSeconds - day * 86400;
  if (needDate) {
    if (!date1904 && (day === 0 || day === 60)) return null;
    if (day > (date1904 ? MAX_SERIAL_1900 - 1462 : MAX_SERIAL_1900)) return null;
  }
  let ms;
  if (date1904) ms = EPOCH_1904 + day * MS_PER_DAY;
  else ms = EPOCH_1900 + (day < 60 ? day + 1 : day) * MS_PER_DAY;
  const date = new Date(ms);
  return {
    year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday: date.getUTCDay(),
    hours: Math.floor(seconds / 3600), minutes: Math.floor((seconds % 3600) / 60), seconds: seconds % 60, totalSeconds,
  };
}

function formatDateSection(serial, tokens, date1904) {
  if (tokens.some((tk) => tk.t === 'bad' || tk.t === 'num' || tk.t === 'dot' || tk.t === 'general' || tk.t === 'text')) return null;
  const dateTokens = tokens.map((tk, i) => ({...tk, i})).filter((tk) => tk.t === 'date' || tk.t === 'elapsed');
  // m は前が h か、後ろが s なら分
  const minuteAt = new Set();
  dateTokens.forEach((tk, k) => {
    if (tk.t !== 'date' || tk.v !== 'm' || tk.n > 2) return;
    const before = dateTokens[k - 1];
    const after = dateTokens[k + 1];
    if ((before && (before.v === 'h')) || (after && after.v === 's')) minuteAt.add(tk.i);
  });
  const needDate = dateTokens.some((tk) => tk.t === 'date' && (tk.v === 'y' || tk.v === 'd' || tk.v === 'a' || (tk.v === 'm' && !minuteAt.has(tk.i))));
  const parts = serialParts(serial, {date1904, needDate});
  if (!parts) return null;
  const twelve = tokens.some((tk) => tk.t === 'ampm');
  const pad = (n, width) => String(n).padStart(width, '0');
  let out = '';
  tokens.forEach((tk, i) => {
    if (tk.t === 'lit') out += tk.v;
    else if (tk.t === 'pct') out += '%';
    else if (tk.t === 'comma') out += ',';
    else if (tk.t === 'ampm') {
      const pm = parts.hours >= 12;
      out += tk.v === 'long' ? (pm ? 'PM' : 'AM') : tk.upper ? (pm ? 'P' : 'A') : (pm ? 'p' : 'a');
    } else if (tk.t === 'elapsed') {
      const value = tk.v === 'h' ? Math.floor(parts.totalSeconds / 3600) : tk.v === 'm' ? Math.floor(parts.totalSeconds / 60) : parts.totalSeconds;
      out += pad(value, tk.n);
    } else if (tk.t === 'date') {
      const {v, n} = tk;
      if (v === 'y') out += n <= 2 ? pad(parts.year % 100, 2) : String(parts.year);
      else if (v === 'm' && minuteAt.has(i)) out += n === 1 ? String(parts.minutes) : pad(parts.minutes, 2);
      else if (v === 'm') out += n === 1 ? String(parts.month) : n === 2 ? pad(parts.month, 2) : n === 3 ? MONTHS[parts.month - 1].slice(0, 3) : n === 4 ? MONTHS[parts.month - 1] : MONTHS[parts.month - 1][0];
      else if (v === 'd') out += n === 1 ? String(parts.day) : n === 2 ? pad(parts.day, 2) : n === 3 ? DAYS[parts.weekday].slice(0, 3) : DAYS[parts.weekday];
      else if (v === 'a') out += n === 3 ? DAYS_JA[parts.weekday] : `${DAYS_JA[parts.weekday]}曜日`;
      else if (v === 'h') { const h = twelve ? (parts.hours % 12 || 12) : parts.hours; out += n === 1 ? String(h) : pad(h, 2); }
      else if (v === 's') out += n === 1 ? String(parts.seconds) : pad(parts.seconds, 2);
    }
  });
  return out;
}

const sectionKind = (tokens) => {
  const date = tokens.some((tk) => tk.t === 'date' || tk.t === 'elapsed' || tk.t === 'ampm');
  const number = tokens.some((tk) => tk.t === 'num' || tk.t === 'general');
  return date && number ? 'bad' : date ? 'date' : 'number';
};

// 書式の文字（または番号）から、その書式が日付・時刻か、パーセントか
export function formatInfo(code) {
  const sections = splitSections(String(code ?? 'General')).map(tokenize);
  const first = sections[0] || [];
  return {date: sectionKind(first) === 'date', percent: first.some((tk) => tk.t === 'pct')};
}

// 書式の文字を字句にしたもの（同じ書式のセルが多いので、書式ごとに1回だけ字句にする）
const COMPILED = new Map();
function compiled(code) {
  let sections = COMPILED.get(code);
  if (!sections) {
    sections = splitSections(code).map((section) => {
      const tokens = tokenize(section);
      const kind = tokens.some((tk) => tk.t === 'bad' || tk.t === 'text') ? 'bad' : sectionKind(tokens);
      return {empty: section === '', tokens, kind};
    });
    if (COMPILED.size > 500) COMPILED.clear();
    COMPILED.set(code, sections);
  }
  return sections;
}

// 数を書式で文字にする。当てられない書式は null（呼ぶ側で保存された値をそのまま出す）。負の数を赤くはしない
export function formatNumber(value, code, {date1904 = false} = {}) {
  if (!Number.isFinite(value)) return null;
  const text = String(code ?? 'General');
  if (/^\s*general\s*$/i.test(text) || text === '') return formatGeneral(value);
  const sections = compiled(text);
  if (sections.length > 4) return null;
  let index = 0;
  let autoMinus = value < 0;
  if (sections.length >= 2) {
    if (value < 0) { index = 1; autoMinus = false; }
    else if (value === 0 && sections.length >= 3) index = 2;
  }
  const {empty, tokens, kind} = sections[index];
  if (empty) return '';
  if (kind === 'bad') return null;
  if (kind === 'date') return value < 0 ? null : formatDateSection(value, tokens, date1904);
  return formatNumberSection(value, tokens, autoMinus);
}

/* ---------- 書式（styles.xml） ---------- */

const THICK_BORDERS = new Set(['medium', 'thick', 'double']);
const borderWeight = (side) => {
  const style = side?.['@style'];
  if (!style || style === 'none') return 0;
  return THICK_BORDERS.has(style) ? 2 : 1;
};
const ALIGNS = {left: 'left', right: 'right', center: 'center', centerContinuous: 'center', justify: 'left', distributed: 'center', fill: 'left'};
const NO_BORDER = Object.freeze({top: 0, right: 0, bottom: 0, left: 0});
const PLAIN_STYLE = Object.freeze({format: 'General', date: false, percent: false, bold: false, fill: false, border: NO_BORDER, align: null, wrap: false});

function readStyles(doc) {
  const sheet = doc?.styleSheet || {};
  const custom = new Map(list(sheet.numFmts?.numFmt).map((x) => [Number(x['@numFmtId']), String(x['@formatCode'] ?? '')]));
  const fonts = list(sheet.fonts?.font).map((font) => font?.b !== undefined && !(font.b?.['@val'] === '0' || font.b?.['@val'] === 'false'));
  const fills = list(sheet.fills?.fill).map((fill) => {
    if (fill?.gradientFill !== undefined) return true;
    const type = fill?.patternFill?.['@patternType'];
    return Boolean(type) && type !== 'none';
  });
  const borders = list(sheet.borders?.border).map((b) => Object.freeze({
    top: borderWeight(b?.top), right: borderWeight(b?.right), bottom: borderWeight(b?.bottom), left: borderWeight(b?.left),
  }));
  return list(sheet.cellXfs?.xf).map((xf) => {
    const id = Number(xf['@numFmtId'] ?? 0);
    const format = custom.has(id) ? custom.get(id) : BUILTIN_FORMATS[id] ?? null;
    const info = format == null ? {date: false, percent: false} : formatInfo(format);
    const align = xf.alignment?.['@horizontal'];
    return Object.freeze({
      format, date: info.date, percent: info.percent,
      bold: Boolean(fonts[Number(xf['@fontId'] ?? 0)]),
      fill: Boolean(fills[Number(xf['@fillId'] ?? 0)]),
      border: borders[Number(xf['@borderId'] ?? 0)] || NO_BORDER,
      align: ALIGNS[align] || null,
      wrap: truthy(xf.alignment?.['@wrapText']),
    });
  });
}

/* ---------- ブック ---------- */

const RELATIONSHIP = (type) => new RegExp(`/${type}$`);
function resolveTarget(rel, base = 'xl/') {
  if (!rel) return null;
  if (rel['@TargetMode'] === 'External') fail('external', '外部への参照を含む Excel は画面の中では開きません');
  const target = String(rel['@Target'] ?? '').replace(/\\/g, '/');
  if (!target || target.includes('..')) fail('path', 'シートのパスが不正です');
  const path = target.startsWith('/') ? target.slice(1) : base + target;
  if (path.includes('..') || /^[a-z]+:/i.test(path)) fail('path', 'シートのパスが不正です');
  return path;
}

function unzipOnly(bytes, wanted) {
  try {
    return unzipSync(bytes, {filter: (file) => wanted.has(file.name)});
  } catch (error) {
    if (error instanceof XlsxViewError) throw error;
    fail('broken', 'Excel のファイルとして読めませんでした');
  }
  return null;
}

// ブックを開く: シートの並び（名前・非表示）と、共有の文字・書式・日付の形式を読む。シートの中身はまだ展開しない
export function openXlsxBook(input, limits = XLSX_VIEW_LIMITS) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > limits.maxBytes) fail('size', `Excel は ${limits.maxBytes / 1024 / 1024}MB までを画面の中で開きます`);
  // 中の並びと、展開したときの大きさ（展開はまだしない）。fflate は書かれた大きさの入れ物に展開するので、この大きさで上限を見る
  const sizes = new Map();
  try {
    unzipSync(bytes, {filter: (file) => {
      sizes.set(file.name, Math.max(file.originalSize, file.size));
      return false;
    }});
  } catch (error) {
    if (error instanceof XlsxViewError) throw error;
    fail('broken', 'Excel のファイルとして読めませんでした');
  }
  const names = new Set(sizes.keys());
  const readFiles = (paths, {raw = false} = {}) => {
    const wanted = new Set(paths.filter((path) => path && names.has(path)));
    for (const path of wanted) checkUnzipped(sizes.get(path), limits.maxPartXml);
    const files = wanted.size ? unzipOnly(bytes, wanted) : {};
    return (path, asText = raw) => {
      if (!files[path]) return null;
      const text = strFromU8(files[path]);
      if (!asText) return parseXml(text);
      if (BLOCKED_XML.test(text)) fail('doctype', '外部定義（DOCTYPE・ENTITY）を含む Excel は画面の中では開きません');
      return text;
    };
  };
  const first = readFiles(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels']);
  const book = first('xl/workbook.xml')?.workbook;
  if (!book) fail('broken', 'Excel のブックとして読めませんでした');
  const rels = list(first('xl/_rels/workbook.xml.rels')?.Relationships?.Relationship);
  const relOfType = (type) => rels.find((rel) => RELATIONSHIP(type).test(String(rel['@Type'] ?? '')) && rel['@TargetMode'] !== 'External');
  const sharedPath = relOfType('sharedStrings') ? resolveTarget(relOfType('sharedStrings')) : 'xl/sharedStrings.xml';
  const stylesPath = relOfType('styles') ? resolveTarget(relOfType('styles')) : 'xl/styles.xml';
  const second = readFiles([sharedPath, stylesPath]);
  const shared = sharedStringsOf(second(sharedPath, true));
  const styles = readStyles(second(stylesPath));
  const date1904 = truthy(book.workbookPr?.['@date1904']);
  const all = list(book.sheets?.sheet).map((sheet, order) => ({
    order, name: String(sheet['@name'] ?? `Sheet${order + 1}`), state: String(sheet['@state'] ?? 'visible'), rid: sheet['@r:id'] ?? sheet['@id'],
  }));
  const shownSheets = all.filter((sheet) => sheet.state !== 'hidden' && sheet.state !== 'veryHidden');
  const sheets = shownSheets.map((sheet, index) => {
    const rel = rels.find((x) => x['@Id'] === sheet.rid);
    let path = null;
    let kind = 'worksheet';
    let problem = null;
    try {
      if (!rel) fail('sheet', 'シートの参照が見つかりません');
      path = resolveTarget(rel);
      if (!RELATIONSHIP('worksheet').test(String(rel['@Type'] ?? ''))) kind = 'other';
      else if (!names.has(path)) fail('sheet', 'シートの中身が見つかりません');
    } catch (error) {
      if (!(error instanceof XlsxViewError)) throw error;
      problem = {code: error.code, message: error.message};
      kind = 'broken';
    }
    return Object.freeze({index, name: sheet.name, kind, path, problem});
  });
  const activeOrder = Number(list(book.bookViews?.workbookView)[0]?.['@activeTab'] ?? 0);
  const active = Math.max(0, shownSheets.findIndex((sheet) => sheet.order === activeOrder));
  return Object.freeze({
    sheets, active, date1904, hiddenSheets: all.length - sheets.length,
    // 内部で使う（readXlsxSheet）
    bytes, sizes, shared, styles, limits,
  });
}

function checkUnzipped(size, max) {
  if (!(size <= max)) fail('unzipped', '展開すると大きすぎるので画面の中では開きません');
}

/* ---------- シートの字句 ---------- */

// 値か式のタグ（上限の外の行に、値や式があるか）
const CONTENT_TAG = /<(?:[\w.-]+:)?(?:v|f|is)\b/;

// セルの並び（sheetData）と共有の文字は数が多いので、汎用の XML の読みでなく、形の決まった字句だけを拾って読む。
// 拾うのは row・c・f・v・is・si・t だけ。< は XML の決まりで文字の中に現れないので、閉じタグまでの最短一致で中身が切れる
const P = String.raw`(?:[\w.-]+:)?`;
const ROW_OR_CELL = new RegExp(String.raw`<${P}row\b([^>]*)>|<${P}c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/${P}c>)`, 'g');
const F_TAG = new RegExp(String.raw`<${P}f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/${P}f>)`);
const V_TAG = new RegExp(String.raw`<${P}v\b[^>]*?(?:\/>|>([\s\S]*?)<\/${P}v>)`);
const IS_TAG = new RegExp(String.raw`<${P}is\b[^>]*?(?:\/>|>([\s\S]*?)<\/${P}is>)`);
const SI_TAG = new RegExp(String.raw`<${P}si\b[^>]*?(?:\/>|>([\s\S]*?)<\/${P}si>)`, 'g');
const T_TAG = new RegExp(String.raw`<${P}t\b[^>]*?(?:\/>|>([\s\S]*?)<\/${P}t>)`, 'g');
const PHONETIC = new RegExp(String.raw`<${P}rPh\b[\s\S]*?<\/${P}rPh>`, 'g');
const ATTR = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENTITY = /&(?:#(\d+)|#x([0-9a-fA-F]+)|(lt|gt|amp|quot|apos));/g;
const NAMED = {lt: '<', gt: '>', amp: '&', quot: '"', apos: "'"};
const codePoint = (n) => (n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
const unescapeXml = (text) => (text.indexOf('&') < 0 ? text : text.replace(ENTITY, (_, dec, hex, name) => (dec ? codePoint(Number(dec)) : hex ? codePoint(parseInt(hex, 16)) : NAMED[name])));
function attributes(text) {
  const out = {};
  for (const m of text.matchAll(ATTR)) {
    const name = m[1].includes(':') ? m[1].slice(m[1].lastIndexOf(':') + 1) : m[1];
    out[`@${name}`] = unescapeXml(m[2] ?? m[3]);
  }
  return out;
}
// リッチな文字・ふりがな（rPh）つきの文字 → 見える文字（ふりがなは出さない）
const runsText = (inner) => decodeEscapes([...String(inner ?? '').replace(PHONETIC, '').matchAll(T_TAG)].map((m) => unescapeXml(m[1] ?? '')).join(''));
export const sharedStringsOf = (text) => [...String(text ?? '').matchAll(SI_TAG)].map((m) => runsText(m[1]));

// sheetData の中身 → [{attrs, cells: [{'@r', '@s', '@t', f?, v?, isText?}]}]
function scanSheetData(inner) {
  const rows = [];
  let row = null;
  ROW_OR_CELL.lastIndex = 0;
  for (let m = ROW_OR_CELL.exec(inner); m; m = ROW_OR_CELL.exec(inner)) {
    if (m[1] !== undefined) { row = {attrs: attributes(m[1]), cells: []}; rows.push(row); continue; }
    if (!row) { row = {attrs: {}, cells: []}; rows.push(row); }
    row.cells.push(cellParts(m[2], m[3]));
  }
  return rows;
}
// 1つのセルのタグの属性と中身 → {'@r', '@s', '@t', f?, v?, isText?}
function cellParts(attrText, body) {
  const cell = attributes(attrText);
  if (body) {
    const f = body.match(F_TAG);
    if (f) cell.f = {...attributes(f[1]), '#text': unescapeXml(f[2] ?? '')};
    const v = body.match(V_TAG);
    if (v) cell.v = unescapeXml(v[1] ?? '');
    const is = body.match(IS_TAG);
    if (is) cell.isText = runsText(is[1]);
  }
  return cell;
}
const hasValueOf = (x) => (x.v != null && x.v !== '') || x.isText != null;
const styledOf = (style) => style.fill || Boolean(style.border.top || style.border.right || style.border.bottom || style.border.left);

const POINT_PX = 4 / 3;
const DIGIT_PX = 8; // Excel の列幅（文字数）を画面の px にする（日本語の既定の書体 11pt の数字の幅）
export const columnWidthPx = (chars) => Math.max(0, Math.round(Number(chars) * DIGIT_PX + 5));
export const rowHeightPx = (points) => Math.max(0, Math.round(Number(points) * POINT_PX));

const stripPrefixes = (formula) => {
  // _xlfn.（新しい関数の印）は Excel の画面には出ないので外す。文字列の中は触らない
  let out = '';
  let quoted = false;
  for (let i = 0; i < formula.length; i += 1) {
    const ch = formula[i];
    if (ch === '"') quoted = !quoted;
    if (!quoted && (formula.startsWith('_xlfn.', i) || formula.startsWith('_xlws.', i))) { i += 5; continue; }
    out += ch;
  }
  return out;
};

// 数式の欄に出す値（式の無いセル）。日付は yyyy/m/d（時刻つきなら h:mm:ss）、パーセントは 12.5%、ほかは保存された数
function inputOfNumber(value, style, date1904) {
  if (style.date) {
    const parts = serialParts(value, {date1904, needDate: value >= 1});
    if (parts) {
      const time = `${parts.hours}:${String(parts.minutes).padStart(2, '0')}:${String(parts.seconds).padStart(2, '0')}`;
      const date = `${parts.year}/${parts.month}/${parts.day}`;
      if (value < 1) return time;
      return parts.totalSeconds % 86400 ? `${date} ${time}` : date;
    }
  }
  if (style.percent) return `${Number((value * 100).toPrecision(15))}%`;
  return String(Number(value.toPrecision(15)));
}

// セルの鍵（行 × 16384 + 列。Excel の列は 16384 まで）
export const cellKey = (r, c) => r * 16384 + c;

// 1つのセル。数は表示の文字と数式の欄の値を、初めて読まれたときに書式で作る
class ViewCell {
  constructor({kind, style, number, date1904, formula, sharedFrom, hasFormula, text, input}) {
    this.kind = kind;
    this.formula = formula;
    this.sharedFrom = sharedFrom;
    this.hasFormula = hasFormula;
    this.bold = style.bold;
    this.fill = style.fill;
    this.border = style.border;
    this.align = style.align;
    this.wrap = style.wrap;
    this.style = style;
    this.number = number;
    this.date1904 = date1904;
    this.shown = text;
    this.entered = input;
  }
  get text() {
    if (this.shown === undefined) {
      const {value, raw} = this.number;
      const formatted = this.style.format == null ? null : formatNumber(value, this.style.format, {date1904: this.date1904});
      this.shown = (formatted ?? raw).trim();
    }
    return this.shown;
  }
  get input() {
    if (this.entered === undefined) this.entered = inputOfNumber(this.number.value, this.style, this.date1904);
    return this.entered;
  }
  set input(value) { this.entered = value; }
}

/* ---------- シートの下調べ（行の位置） ---------- */

// シートの XML はバイト列のまま持つ（220MB の XML を1本の文字にしない）。sheetData の場所はバイトで探す
const LT = 60;
const GT = 62;
const SLASH = 47;
const COLON = 58;
const UPPER_D = 68;
const SHEETDATA_NAME = [115, 104, 101, 101, 116, 68, 97, 116, 97]; // sheetData
const SHEETDATA_D = 5; // 名前の中の D の位置
const isNameByte = (b) => (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b === 95 || b === 45 || b === 46;
const isSpaceByte = (b) => b === 32 || b === 9 || b === 10 || b === 13;
const sheetDataAt = (raw, at) => {
  for (let k = 0; k < SHEETDATA_NAME.length; k += 1) if (raw[at + k] !== SHEETDATA_NAME[k]) return false;
  return true;
};
// 名前の前の「<」か「</」（<x: のような接頭辞も含む）。タグでなければ null
function tagBefore(raw, at) {
  let k = at - 1;
  if (raw[k] === COLON) { k -= 1; while (k >= 0 && isNameByte(raw[k])) k -= 1; }
  if (raw[k] === LT) return {start: k, closing: false};
  if (raw[k] === SLASH && raw[k - 1] === LT) return {start: k - 1, closing: true};
  return null;
}
// → {headEnd, innerStart, innerEnd, tailStart}（バイトの位置）と prefix（sheetData のタグの接頭辞。'x:' か ''）。
// sheetData が無ければ null。開いたまま閉じていなければ読めない
function findSheetData(raw) {
  let open = null;
  for (let i = raw.indexOf(UPPER_D); i >= 0 && !open; i = raw.indexOf(UPPER_D, i + 1)) {
    const at = i - SHEETDATA_D;
    if (at < 1 || !sheetDataAt(raw, at)) continue;
    const after = raw[at + SHEETDATA_NAME.length];
    if (!(after === GT || after === SLASH || isSpaceByte(after))) continue;
    const tag = tagBefore(raw, at);
    if (!tag || tag.closing) continue;
    const end = raw.indexOf(GT, at + SHEETDATA_NAME.length);
    if (end < 0) fail('sheet', 'シートを読めませんでした');
    open = {start: tag.start, end: end + 1, empty: raw[end - 1] === SLASH, prefix: strFromU8(raw.subarray(tag.start + 1, at))};
  }
  if (!open) return null;
  if (open.empty) return {headEnd: open.start, innerStart: open.end, innerEnd: open.end, tailStart: open.end, prefix: open.prefix};
  for (let i = raw.lastIndexOf(UPPER_D); i > open.end; i = raw.lastIndexOf(UPPER_D, i - 1)) {
    const at = i - SHEETDATA_D;
    if (at <= open.end || !sheetDataAt(raw, at)) continue;
    const tag = tagBefore(raw, at);
    if (!tag || !tag.closing) continue;
    let k = at + SHEETDATA_NAME.length;
    while (isSpaceByte(raw[k])) k += 1;
    if (raw[k] === GT) return {headEnd: open.start, innerStart: open.end, innerEnd: tag.start, tailStart: k + 1, prefix: open.prefix};
  }
  return fail('sheet', 'シートを読めませんでした');
}

// 文字の一部の UTF-8 のバイト数（行の位置を文字の位置からバイトの位置にする）
function utf8Length(text, from, to) {
  let n = 0;
  for (let i = from; i < to; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) n += 1;
    else if (code < 0x800) n += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < to) { n += 4; i += 1; }
    else n += 3;
  }
  return n;
}
const decoderOf = () => new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const decodeBytes = (decoder, bytes) => {
  try {
    return decoder.decode(bytes);
  } catch {
    return fail('broken', 'シートの文字を読めませんでした');
  }
};

// 行のタグ。接頭辞は sheetData のタグと同じものに決め打つ（接頭辞を任意にすると、すべての < で試すので 220MB で約 0.4 秒遅い）
const rowStartOf = (prefix) => new RegExp(String.raw`<${prefix.replace(/[.-]/g, '\\$&')}row\b([^>]*)>`, 'g');
const CELL_OPEN = /^<(?:[\w.-]+:)?c\b([^>]*)>/;
// 共有の式の親は ref（式を写した範囲）を持つ。子（<f t="shared" si="0"/>）は持たない
const F_WITH_REF = new RegExp(String.raw`<${P}f\b([^>]*\bref\s*=[^>]*?)>([^<]*)<\/${P}f>`, 'g');

// 1行の中身（行のタグの後ろ）から: 数えるセル（値・式・塗り・罫線）の最後の列、上限の外の列に値か式があるか、共有の式の親。
// セルは列の順に並ぶ決まりなので、後ろから見て、上限の内側で数えるセルが見つかったところで止める（行を全部は解かない）。
// 番地（r）の無いセルに当たったら、前から順に数えないと列が分からないので null（rowFactsForward で読む）
function rowFacts(body, r, prefix, styles, maxCols) {
  const open = `<${prefix}c`;
  const closeTag = `</${prefix}c>`;
  let last = -1;
  let cut = false;
  for (let j = body.length; j > 0;) {
    const k = body.lastIndexOf(open, j - 1);
    if (k < 0) break;
    j = k;
    const next = body.charCodeAt(k + open.length);
    if (!(next === GT || next === SLASH || isSpaceByte(next))) continue;
    const tagEnd = body.indexOf('>', k);
    if (tagEnd < 0) return null;
    const attrText = body.slice(k + open.length, tagEnd);
    let inner = '';
    if (!attrText.endsWith('/')) {
      const end = body.indexOf(closeTag, tagEnd);
      if (end < 0) return null;
      inner = body.slice(tagEnd + 1, end);
    }
    const x = cellParts(attrText, inner);
    if (x['@r'] == null) return null;
    const at = parseRef(x['@r']);
    if (!at) fail('sheet', 'セルの番地が不正です');
    const value = hasValueOf(x);
    if (!value && x.f == null && !styledOf(styles[Number(x['@s'] ?? 0)] || PLAIN_STYLE)) continue;
    if (at.c >= maxCols) { if (value || x.f != null) cut = true; continue; }
    last = at.c;
    break;
  }
  const parents = [];
  if (body.indexOf('ref') >= 0) {
    F_WITH_REF.lastIndex = 0;
    for (let m = F_WITH_REF.exec(body); m; m = F_WITH_REF.exec(body)) {
      const f = attributes(m[1]);
      if (f['@t'] !== 'shared' || f['@si'] == null || !unescapeXml(m[2]).trim()) continue;
      // <f> はセルの最初の子なので、直前のタグがそのセル
      const cellStart = body.lastIndexOf('<', m.index - 1);
      const cell = cellStart < 0 ? null : body.slice(cellStart, m.index).match(CELL_OPEN);
      if (!cell) return null;
      const ref = attributes(cell[1])['@r'];
      if (ref == null) return null;
      const at = parseRef(ref);
      if (!at) fail('sheet', 'セルの番地が不正です');
      if (at.c < maxCols) parents.push([String(f['@si']), cellRef(r, at.c)]);
    }
  }
  return {last, cut, parents};
}

// 番地の無いセルがある行: 前から順に列を数える
function rowFactsForward(body, r, styles, maxCols) {
  let last = -1;
  let cut = false;
  const parents = [];
  let c = -1;
  for (const x of scanSheetData(body)[0]?.cells || []) {
    const at = x['@r'] != null ? parseRef(x['@r']) : {r, c: c + 1};
    if (!at) fail('sheet', 'セルの番地が不正です');
    c = at.c;
    const value = hasValueOf(x);
    if (!value && x.f == null && !styledOf(styles[Number(x['@s'] ?? 0)] || PLAIN_STYLE)) continue;
    if (c >= maxCols) { if (value || x.f != null) cut = true; continue; }
    last = Math.max(last, c);
    const f = x.f;
    if (f?.['@t'] === 'shared' && f['@si'] != null && textRun(f).trim()) parents.push([String(f['@si']), cellRef(r, c)]);
  }
  return {last, cut, parents};
}

// sheetData の中身を、行の区切りで数 MB ずつ文字にして捨てながら下調べする。
// → 行ごとの位置（starts・ends。バイト）、行の高さ・非表示、数えるセルの最後の行と列、上限の外に値か式があるか、共有の式の親（si → 番地）
function indexRows(raw, from, to, prefix, {maxRows, maxCols, scanBytes = XLSX_VIEW_LIMITS.scanBytes}, styles) {
  const decoder = decoderOf();
  const ROW_START = rowStartOf(prefix);
  const windowBytes = Math.max(16, scanBytes);
  const out = {
    starts: new Int32Array(maxRows).fill(-1), ends: new Int32Array(maxRows),
    rowHeights: new Map(), hiddenRows: new Set(), sharedParents: new Map(), lastRow: -1, lastCol: -1, cutRows: false, cutCols: false,
  };
  let pos = from;
  let size = windowBytes;
  let r = -1;
  let beyond = false;
  while (pos < to) {
    let stop = Math.min(to, pos + size);
    while (stop < to && stop > pos && (raw[stop] & 0xc0) === 0x80) stop -= 1; // 文字の途中で切らない
    const text = decodeBytes(decoder, raw.subarray(pos, stop));
    if (text.indexOf('<!') >= 0 && BLOCKED_XML.test(text)) fail('doctype', '外部定義（DOCTYPE・ENTITY）を含む Excel は画面の中では開きません');
    const found = [];
    ROW_START.lastIndex = 0;
    for (let m = ROW_START.exec(text); m; m = ROW_START.exec(text)) found.push(m);
    const final = stop === to;
    // 最後の行は次の窓へ持ち越す（窓の端で切れているかもしれない）。1行も収まらなければ窓を広げる
    const complete = final ? found.length : found.length - 1;
    if (!final && complete < 1) { size *= 2; continue; }
    const ascii = text.length === stop - pos;
    let textAt = 0;
    let byteAt = pos;
    const byteOf = (index) => {
      if (ascii) return pos + index;
      byteAt += utf8Length(text, textAt, index);
      textAt = index;
      return byteAt;
    };
    for (let i = 0; i < complete; i += 1) {
      const m = found[i];
      const endIndex = i + 1 < found.length ? found[i + 1].index : text.length;
      if (beyond) {
        if (CONTENT_TAG.test(text.slice(m.index, endIndex))) { out.cutRows = true; return out; }
        continue;
      }
      const attrs = attributes(m[1]);
      r = attrs['@r'] != null ? Number(attrs['@r']) - 1 : r + 1;
      if (!Number.isInteger(r) || r < 0) fail('sheet', '行の番号が不正です');
      if (r >= maxRows) {
        beyond = true;
        if (CONTENT_TAG.test(text.slice(m.index, endIndex))) { out.cutRows = true; return out; }
        continue;
      }
      out.starts[r] = byteOf(m.index);
      out.ends[r] = byteOf(endIndex);
      if (truthy(attrs['@hidden'])) out.hiddenRows.add(r);
      else if (attrs['@ht'] != null) {
        const height = rowHeightPx(attrs['@ht']);
        if (height === 0) out.hiddenRows.add(r); else out.rowHeights.set(r, height);
      }
      if (m[1].endsWith('/')) continue; // <row …/> はセルが無い
      const body = text.slice(m.index + m[0].length, endIndex);
      const facts = rowFacts(body, r, prefix, styles, maxCols) || rowFactsForward(body, r, styles, maxCols);
      if (facts.cut) out.cutCols = true;
      if (facts.last >= 0) { out.lastRow = Math.max(out.lastRow, r); out.lastCol = Math.max(out.lastCol, facts.last); }
      for (const [si, ref] of facts.parents) out.sharedParents.set(si, ref);
    }
    if (final) break;
    pos = byteOf(found[complete].index);
    size = windowBytes;
  }
  return out;
}

/* ---------- 行を読まれたときに解く ---------- */

const NO_CELLS = new Map();
const UNREADABLE = '（読めない値）';

// 1行のセル（列 → ViewCell）。解くのは読まれた行だけ。ここで失敗しても画面を止めない（読めないセルは飛ばすか「読めない値」と出す）
function buildRow(text, book, sharedParents, maxCols) {
  const cells = new Map();
  let c = -1;
  for (const x of scanSheetData(text)[0]?.cells || []) {
    const at = x['@r'] != null ? parseRef(x['@r']) : {c: c + 1};
    if (!at) continue;
    c = at.c;
    const style = book.styles[Number(x['@s'] ?? 0)] || PLAIN_STYLE;
    const f = x.f;
    const hasValue = hasValueOf(x);
    if (!hasValue && f == null && !styledOf(style)) continue;
    if (c >= maxCols) continue;
    const type = x['@t'];
    let kind = 'empty';
    let display = '';
    let input = '';
    let number = null;
    if (hasValue) {
      if (type === 's') {
        const value = book.shared[Number(x.v)];
        if (value === undefined) { kind = 'error'; display = UNREADABLE; input = '共有の文字の参照が不正です'; }
        else { kind = 'text'; display = value; input = value; }
      } else if (type === 'inlineStr') { kind = 'text'; display = x.isText ?? ''; input = display; }
      else if (type === 'str') { kind = 'text'; display = decodeEscapes(textRun(x.v)); input = display; }
      else if (type === 'b') { kind = 'bool'; display = textRun(x.v) === '1' ? 'TRUE' : 'FALSE'; input = display; }
      else if (type === 'e') { kind = 'error'; display = textRun(x.v); input = display; }
      else if (type === 'd') { kind = 'text'; display = textRun(x.v); input = display; }
      else {
        const rawValue = textRun(x.v).trim();
        const value = Number(rawValue);
        if (rawValue === '' || !Number.isFinite(value)) { kind = 'text'; display = rawValue; input = rawValue; }
        else {
          // 数の書式は描くときに当てる（開くたびに全部を文字にしない）
          kind = 'number';
          display = undefined;
          input = undefined;
          number = {value, raw: rawValue};
        }
      }
    }
    let formula = null;
    let sharedFrom = null;
    const fText = f == null ? null : textRun(f);
    if (fText && fText.trim()) formula = `=${stripPrefixes(fText)}`;
    const cell = new ViewCell({
      kind, style, number, date1904: book.date1904, formula, sharedFrom, hasFormula: f != null, text: display, input: formula ?? input,
    });
    // 共有の式の子は、式を作り直さず「元の番地」だけを持つ（でたらめな式を出さない）。親の番地は下調べで拾ってある
    if (f != null && !formula && f['@t'] === 'shared' && f['@si'] != null) {
      cell.sharedFrom = sharedParents.get(String(f['@si'])) || null;
      cell.input = cell.sharedFrom ? `式あり（${cell.sharedFrom} の式を写したもの）` : '式あり';
    }
    cells.set(c, cell);
  }
  return cells;
}

// シートのセル（cellKey → ViewCell の Map のように get で引く）。行は読まれたときに解き、上限の数まで持つ（古い行から捨てる）
class SheetCells {
  constructor(loadRow, capacity) {
    this.loadRow = loadRow;
    this.capacity = Math.max(1, capacity);
    this.rows = new Map();
    this.lastR = -1;
    this.lastCells = NO_CELLS;
  }
  row(r) {
    if (r === this.lastR) return this.lastCells;
    let cells = this.rows.get(r);
    if (cells) {
      this.rows.delete(r);
      this.rows.set(r, cells);
    } else {
      cells = this.loadRow(r);
      if (cells !== NO_CELLS) {
        this.rows.set(r, cells);
        if (this.rows.size > this.capacity) this.rows.delete(this.rows.keys().next().value);
      }
    }
    this.lastR = r;
    this.lastCells = cells;
    return cells;
  }
  get(key) {
    const c = key % 16384;
    return this.row((key - c) / 16384).get(c);
  }
  has(key) { return this.get(key) !== undefined; }
}

/* ---------- シート ---------- */

// シートを1枚開く。→ {name, rowCount, colCount, cells（get(cellKey) → cell）, merges, rowHeights, colWidths, hiddenRows, hiddenCols,
//   defaultRowHeight, defaultColWidth, hidden: {rows, cols}, truncated: {rows, cols}, active: {r, c}, byteLength（展開したシートの XML の大きさ）}
// cell: {text（表示の文字）, input（数式の欄。式か値）, formula（'=…' か null）, sharedFrom（作り直さない共有の式の元の番地）, kind, bold, fill, border, align, wrap}
// rowCount・colCount は値・式・塗り・罫線のあるセルと結合の最後まで（書式だけの空のセルでは伸ばさない）
export function readXlsxSheet(book, index) {
  const meta = book.sheets[index];
  if (!meta) fail('sheet', 'シートがありません');
  if (meta.kind === 'broken') fail(meta.problem?.code || 'sheet', meta.problem?.message || 'シートを読めませんでした');
  if (meta.kind === 'other') fail('sheet', 'このシートは表ではありません（グラフなど）');
  const {limits} = book;
  const {maxRows, maxCols} = limits;
  checkUnzipped(book.sizes.get(meta.path), limits.maxSheetXml);
  const files = unzipOnly(book.bytes, new Set([meta.path]));
  const raw = files[meta.path];
  if (!raw) fail('sheet', 'シートの中身が見つかりません');
  const where = findSheetData(raw);
  if (!where && raw.length > limits.maxPartXml) fail('sheet', 'シートを読めませんでした');
  // sheetData の外（列幅・結合・選んでいたセル）は小さいので、汎用の XML の読みで読む
  const outside = where ? `${strFromU8(raw.subarray(0, where.headEnd))}<sheetData/>${strFromU8(raw.subarray(where.tailStart))}` : strFromU8(raw);
  const parsed = parseXml(outside);
  if (!parsed || !Object.hasOwn(parsed, 'worksheet')) fail('sheet', 'シートを読めませんでした');
  const ws = parsed.worksheet || {};
  const rows = where ? indexRows(raw, where.innerStart, where.innerEnd, where.prefix, limits, book.styles)
    : {starts: new Int32Array(0), ends: new Int32Array(0), rowHeights: new Map(), hiddenRows: new Set(), sharedParents: new Map(), lastRow: -1, lastCol: -1, cutRows: false, cutCols: false};

  const format = ws.sheetFormatPr || {};
  const defaultRowHeight = rowHeightPx(format['@defaultRowHeight'] ?? 15);
  const defaultColWidth = columnWidthPx(format['@defaultColWidth'] ?? (Number(format['@baseColWidth'] ?? 8) + 0.43));
  const colWidths = new Map();
  const hiddenCols = new Set();
  for (const col of list(ws.cols).flatMap((cols) => list(cols?.col))) {
    const min = Number(col['@min']);
    const max = Math.min(Number(col['@max']), maxCols);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1) continue;
    const width = col['@width'] != null ? columnWidthPx(col['@width']) : null;
    for (let c = min - 1; c < max; c += 1) {
      if (truthy(col['@hidden']) || width === 0) hiddenCols.add(c);
      else if (width != null) colWidths.set(c, width);
    }
  }

  const decoder = decoderOf();
  const loadRow = (r) => {
    if (!(r >= 0 && r < rows.starts.length) || rows.starts[r] < 0) return NO_CELLS;
    let text;
    try {
      text = decoder.decode(raw.subarray(rows.starts[r], rows.ends[r]));
    } catch {
      return NO_CELLS;
    }
    return buildRow(text, book, rows.sharedParents, maxCols);
  };
  const cells = new SheetCells(loadRow, limits.cacheRows ?? XLSX_VIEW_LIMITS.cacheRows);

  let lastRow = rows.lastRow;
  let lastCol = rows.lastCol;
  const merges = [];
  let cutMergeRows = false;
  let cutMergeCols = false;
  for (const m of list(ws.mergeCells?.mergeCell)) {
    const range = parseRange(m['@ref']);
    if (!range) continue;
    if (range.r2 >= maxRows) cutMergeRows = true;
    if (range.c2 >= maxCols) cutMergeCols = true;
    if (range.r1 >= maxRows || range.c1 >= maxCols) continue;
    const clipped = {r1: range.r1, c1: range.c1, r2: Math.min(range.r2, maxRows - 1), c2: Math.min(range.c2, maxCols - 1)};
    if (clipped.r1 === clipped.r2 && clipped.c1 === clipped.c2) continue;
    merges.push(clipped);
    lastRow = Math.max(lastRow, clipped.r2);
    lastCol = Math.max(lastCol, clipped.c2);
  }
  const rowCount = lastRow + 1;
  const colCount = lastCol + 1;
  const countIn = (set, count) => [...set].filter((x) => x < count).length;
  const view = list(ws.sheetViews?.sheetView)[0];
  const selection = list(view?.selection).find((s) => s?.['@activeCell']);
  const activeAt = parseRef(selection?.['@activeCell']);
  return {
    name: meta.name, rowCount, colCount, cells, merges, rowHeights: rows.rowHeights, colWidths, hiddenRows: rows.hiddenRows, hiddenCols,
    defaultRowHeight, defaultColWidth,
    hidden: {rows: countIn(rows.hiddenRows, rowCount), cols: countIn(hiddenCols, colCount)},
    truncated: {rows: rows.cutRows || cutMergeRows, cols: rows.cutCols || cutMergeCols},
    active: activeAt && activeAt.r < rowCount && activeAt.c < colCount ? activeAt : {r: 0, c: 0},
    byteLength: raw.length,
  };
}

// 番地でセルを引く（試験と画面で使う）。無いセルは null
export const cellAt = (sheet, r, c) => sheet.cells.get(cellKey(r, c)) || null;
export const cellByRef = (sheet, ref) => { const at = parseRef(ref); return at ? cellAt(sheet, at.r, at.c) : null; };
