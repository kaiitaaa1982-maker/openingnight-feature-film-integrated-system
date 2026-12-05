// 見る画面で Word（docx・docm）を読むだけで見せるための読み。DOM・React・受け口・DB・時刻には触れない。
// 計画は会社ルートの plans/2026-11-22-source-viewer.md の手順6。XlsxView と同じく、開いたときにだけ読み込む束（DocxView.jsx）から使う。
// - 読んだ結果は素の値の木（ブロック・行内の項目）にする。HTML の文字列は作らない。原本の文字はすべて文字のまま持つ
// - 画像は docx の中（word/media/）に埋め込まれた png・jpeg・gif・webp・bmp だけを、頭のバイトで種類を確かめて data: の URL にする。
//   外を指す関連（TargetMode="External"・r:link）・SVG・EMF・WMF・TIFF などは URL を持たない枠だけにする
// - ハイパーリンクの先・altChunk（埋め込みの HTML）・OLE・マクロ（vbaProject.bin）・埋め込みのフォントは読まない（展開もしない）
// - 文字の色は持たない。網かけ・蛍光ペン・セルの塗りは「塗りあり」の印だけにし、画面は灰の面で出す。罫線は太さと線の種類と濃淡（黒か灰）だけ
// - <!DOCTYPE・<!ENTITY を含む XML は読まない。ファイルは 50MB まで。展開して読む XML は1つずつ上限を持つ。
//   本文はブロック（段落と表の行）が上限を超えたら、そこで切って「続きはアプリで」の印を立てる（切る前に XML の入れ子を確かめる）
// - ヘッダー・フッター・脚注・コメント・図形・グラフ・数式・SmartArt・段組み・縦書きは出さず、種類ごとの数を返す
import {unzipSync, strFromU8} from 'fflate';
import {XMLParser} from 'fast-xml-parser';

const MB = 1024 * 1024;
export const DOCX_VIEW_LIMITS = Object.freeze({
  maxBytes: 50 * MB, // 見る画面の共通の上限（VIEWER_MAX_BYTES）と同じ
  maxDocumentXml: 64 * MB, // 展開した本文（word/document.xml）
  maxPartXml: 16 * MB, // 展開したスタイル・番号・設定・テーマ・関連の XML 1つ
  maxParseChars: 8 * MB, // 本文の XML をこの文字数より先は読まない（この先の最初の段落か行で切る）
  maxBlocks: 5000, // 段落と表の行（表やテキストボックスの中も数える）
  maxDepth: 256, // XML の入れ子の深さ
  maxNest: 8, // 表・テキストボックスの入れ子
  maxImages: 300,
  maxImageBytes: 16 * MB, // 画像1枚（展開後）
  maxImagesBytes: 40 * MB, // 画像の合計（展開後）
});

// 読めないときの誤り。code: size・broken・encrypted・missing・xml・doctype・unzipped・deep
export class DocxViewError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DocxViewError';
    this.code = code;
  }
}
const fail = (code, message) => { throw new DocxViewError(code, message); };
const MESSAGES = {
  broken: 'Word のファイルとして読めませんでした',
  encrypted: '暗号つきか古い形式の Word なので画面の中では開きません',
  missing: '本文（word/document.xml）が見つかりません',
  xml: '本文の XML が壊れています',
  doctype: '外部定義（DOCTYPE・ENTITY）を含む Word は画面の中では開きません',
  unzipped: '展開すると大きすぎるので画面の中では開きません',
  deep: '入れ子が深すぎるので画面の中では開きません',
};

// 出していないものの種類（並びは画面の札の並び）
export const DOCX_OMITTED = Object.freeze([
  ['header', 'ヘッダー'], ['footer', 'フッター'], ['footnote', '脚注'], ['endnote', '文末脚注'], ['comment', 'コメント'],
  ['shape', '図形'], ['chart', 'グラフ'], ['math', '数式'], ['smartart', 'SmartArt'], ['image', '画像'], ['object', '埋め込み'],
  ['altChunk', '埋め込み文書'], ['columns', '段組み'], ['vertical', '縦書き'], ['nest', '深い入れ子'], ['broken', '読めない部分'],
]);
// {shape: 2, footnote: 1} → '図形 2・脚注 1'（無ければ空の文字）
export function omittedLine(omitted) {
  return DOCX_OMITTED.filter(([kind]) => omitted?.[kind] > 0).map(([kind, label]) => `${label} ${Number(omitted[kind]).toLocaleString('ja-JP')}`).join('・');
}

/* ---------- XML ---------- */

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '', preserveOrder: true, removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false,
  trimValues: false, processEntities: true, htmlEntities: true, ignoreDeclaration: true, ignorePiTags: true,
});
const BLOCKED_XML = /<!DOCTYPE|<!ENTITY/i;
const ATTRS = ':@';
const TEXT = '#text';
const localName = (name) => { const at = name.indexOf(':'); return at < 0 ? name : name.slice(at + 1); };
const TAG = /<(\/?)([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;

// 入れ子を確かめながら XML を見る（壊れていれば xml）。cut を渡すと、段落か行がその数・文字数を超えた所の前で切り、開いている要素を閉じる。
// 本文の最後の節（body の直下の sectPr。用紙の大きさ）は、切ったあとも閉じる前に足す
function scanXml(text, maxDepth, cut = null) {
  const stack = [];
  let pos = 0;
  let blocks = 0;
  let cutAt = -1;
  let cutStack = null;
  let sectStart = -1;
  let sect = null;
  const broken = () => {
    if (cutAt >= 0) return true; // 切ったあとの壊れは読まない所なので問わない（節だけ無くなる）
    return fail('xml', MESSAGES.xml);
  };
  while (pos < text.length) {
    const lt = text.indexOf('<', pos);
    if (lt < 0) break;
    const next = text.charCodeAt(lt + 1);
    if (next === 33 || next === 63) { // <! と <?
      const [open, close] = text.startsWith('<!--', lt) ? ['<!--', '-->'] : text.startsWith('<![CDATA[', lt) ? ['<![CDATA[', ']]>'] : next === 63 ? ['<?', '?>'] : [null, null];
      const end = open ? text.indexOf(close, lt + open.length) : -1;
      if (end < 0) { if (broken()) break; }
      pos = end + close.length;
      continue;
    }
    TAG.lastIndex = lt;
    const m = TAG.exec(text);
    if (!m) { if (broken()) break; }
    const name = m[2];
    const local = localName(name);
    if (m[1]) {
      if (m[4] || stack.pop() !== name) { if (broken()) break; }
      if (local === 'sectPr' && stack.length === 2 && sectStart >= 0) { sect = text.slice(sectStart, TAG.lastIndex); sectStart = -1; }
    } else {
      if (cut && cutAt < 0 && (local === 'p' || local === 'tr')) {
        blocks += 1;
        if (blocks > cut.maxBlocks || lt > cut.maxChars) { cutAt = lt; cutStack = stack.slice(); }
      }
      if (local === 'sectPr' && stack.length === 2 && localName(stack[1]) === 'body') {
        if (m[4]) sect = m[0]; else sectStart = lt;
      }
      if (!m[4]) {
        stack.push(name);
        if (stack.length > maxDepth) fail('deep', MESSAGES.deep);
      }
    }
    pos = TAG.lastIndex;
  }
  if (cutAt < 0) {
    if (stack.length) fail('xml', MESSAGES.xml);
    return {text, truncated: false};
  }
  let tail = '';
  for (let i = cutStack.length - 1; i >= 0; i -= 1) {
    if (localName(cutStack[i]) === 'body' && i === 1 && sect) tail += sect;
    tail += `</${cutStack[i]}>`;
  }
  return {text: text.slice(0, cutAt) + tail, truncated: true};
}

function parseXml(text, limits, cut = null) {
  if (BLOCKED_XML.test(text)) fail('doctype', MESSAGES.doctype);
  const scanned = scanXml(text, limits.maxDepth, cut);
  let tree;
  try {
    tree = parser.parse(scanned.text);
  } catch {
    fail('xml', MESSAGES.xml);
  }
  return {tree, truncated: scanned.truncated};
}

// 要素の名前・子・属性（preserveOrder の形: {名前: [子], ':@': {属性}}）
const nameOf = (node) => {
  for (const key in node) if (key !== ATTRS) return key;
  return '';
};
const kidsOf = (node) => {
  if (!node) return [];
  const value = node[nameOf(node)];
  return Array.isArray(value) ? value : [];
};
const attr = (node, key) => node?.[ATTRS]?.[key];
const val = (node) => attr(node, 'val');
const el = (node, name) => {
  for (const kid of kidsOf(node)) if (Object.hasOwn(kid, name)) return kid;
  return null;
};
const els = (node, name) => kidsOf(node).filter((kid) => Object.hasOwn(kid, name));
const rootOf = (tree, name) => (Array.isArray(tree) ? tree : []).find((node) => Object.hasOwn(node, name)) || null;
const textIn = (node) => {
  let out = '';
  for (const kid of kidsOf(node)) if (Object.hasOwn(kid, TEXT)) out += String(kid[TEXT]);
  return out;
};
// 入切の属性（<w:b/> は入、w:val="0"・"false"・"off"・"none" は切）。要素が無ければ undefined
const onOffValue = (v) => !(v === '0' || v === 'false' || v === 'off' || v === 'none');
const onOff = (node) => (node ? onOffValue(val(node)) : undefined);
const int = (value, fallback) => {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : fallback;
};

// mc:AlternateContent は Choice か Fallback の片方だけを使う（同じ中身を2回出さない）。Choice は求める名前空間をすべて知っているときだけ
const KNOWN_REQUIRES = new Set(['wps', 'wpg', 'wpc', 'wp14', 'w14', 'w15', 'a14', 'v', 'o', 'w10']);
function branchOf(node) {
  for (const kid of kidsOf(node)) {
    if (!Object.hasOwn(kid, 'Choice')) continue;
    const requires = String(attr(kid, 'Requires') ?? '').split(/\s+/).filter(Boolean);
    if (requires.length && requires.every((ns) => KNOWN_REQUIRES.has(ns))) return kidsOf(kid);
  }
  const fallback = el(node, 'Fallback');
  return fallback ? kidsOf(fallback) : [];
}

/* ---------- 大きさ ---------- */

// 長さ（twip の数か、単位つき）→ twip
function twips(value) {
  const m = String(value ?? '').trim().match(/^(-?\d+(?:\.\d+)?)(mm|cm|in|pt|pc|pi)?$/);
  if (!m) return undefined;
  const n = Number(m[1]);
  if (!m[2]) return n;
  if (m[2] === 'mm') return n * 14400 / 254;
  if (m[2] === 'cm') return n * 144000 / 254;
  return n * {in: 1440, pt: 20, pc: 240, pi: 240}[m[2]];
}
const twipPx = (value) => { const t = twips(value); return t === undefined ? undefined : t / 15; };
// 文字の大きさ（半ポイント）→ px
const halfPointPx = (half) => half * 2 / 3;
function halfPoints(value) {
  const m = String(value ?? '').trim().match(/^(\d+(?:\.\d+)?)(pt)?$/);
  if (!m) return undefined;
  return m[2] ? Number(m[1]) * 2 : Number(m[1]);
}
const emuPx = (value) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n / 9525 : 0; };
// VML の style の長さ（width:120pt など）→ px
function cssLengthPx(value) {
  const m = String(value ?? '').trim().match(/^(\d+(?:\.\d+)?)(pt|in|cm|mm|px)?$/);
  if (!m) return 0;
  const n = Number(m[1]);
  return {pt: n * 4 / 3, in: n * 96, cm: n * 9600 / 254, mm: n * 960 / 254, px: n}[m[2] || 'px'];
}
function vmlSize(node) {
  const style = String(attr(node, 'style') ?? '');
  const pick = (key) => cssLengthPx(style.match(new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*([^;]+)`, 'i'))?.[1]);
  return {width: pick('width'), height: pick('height')};
}

/* ---------- 罫線・塗り ---------- */

// 色の明るさ（0〜255000）。読めない色・auto は null
function lightness(hex) {
  const m = String(hex ?? '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return null;
  return 299 * parseInt(m[1], 16) + 587 * parseInt(m[2], 16) + 114 * parseInt(m[3], 16);
}
const WHITE = 242250; // これより明るい罫線は紙の上で見えないので引かない
const PALE = 153000; // これより明るい罫線は灰
const DOUBLE_STYLES = /^(?:double|triple|thinThick|thickThin|thinThickThin)/;
const DASH_STYLES = /^(?:dash|dotDash|dotDotDash)/;
// 罫線1本 → {w: 1〜3, style: solid・double・dashed・dotted, tone: ink・rule}。引かない指定は {none: true}
function readBorder(node) {
  if (!node) return undefined;
  const kind = String(val(node) ?? 'single');
  if (kind === 'none' || kind === 'nil') return {none: true};
  const light = lightness(attr(node, 'color'));
  if (light !== null && light >= WHITE) return {none: true};
  const eighths = Number(attr(node, 'sz') ?? 4);
  const px = Number.isFinite(eighths) ? eighths / 6 : 1;
  let style = 'solid';
  let w = px <= 1.5 ? 1 : px <= 2.5 ? 2 : 3;
  if (DOUBLE_STYLES.test(kind)) { style = 'double'; w = 3; }
  else if (DASH_STYLES.test(kind)) style = 'dashed';
  else if (kind === 'dotted') style = 'dotted';
  else if (kind === 'thick') w = Math.max(2, w);
  return {w, style, tone: light !== null && light >= PALE ? 'rule' : 'ink'};
}
const SIDES = Object.freeze({top: 'top', bottom: 'bottom', left: 'left', start: 'left', right: 'right', end: 'right', insideH: 'insideH', insideV: 'insideV', between: 'between'});
function readBorders(node) {
  if (!node) return undefined;
  const out = {};
  for (const kid of kidsOf(node)) {
    const side = SIDES[nameOf(kid)];
    if (side) out[side] = readBorder(kid);
  }
  return out;
}
// 塗りがあるか（色は持たない。白・auto・nil は塗りなし）
function shaded(node) {
  if (!node) return undefined;
  const pattern = String(val(node) ?? 'clear');
  if (pattern === 'nil') return false;
  const fill = attr(node, 'fill');
  const themeFill = attr(node, 'themeFill');
  const isWhite = (hex) => hex == null || hex === 'auto' || (lightness(hex) ?? 0) >= WHITE;
  if (themeFill && !/^(?:background1|light1)$/.test(themeFill)) return true;
  if (pattern === 'clear') return !isWhite(fill);
  const color = attr(node, 'color');
  if (pattern === 'solid') return color === 'auto' || color == null ? true : !isWhite(color);
  return !(isWhite(fill) && color != null && color !== 'auto' && isWhite(color));
}

/* ---------- 段落と文字の書式 ---------- */

const ALIGN = Object.freeze({
  left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', both: 'justify', justify: 'justify',
  distribute: 'distribute', thaiDistribute: 'distribute', lowKashida: 'justify', mediumKashida: 'justify', highKashida: 'justify',
});

function readInd(node) {
  const a = (key) => attr(node, key);
  const out = {};
  const set = (key, value) => { if (value !== undefined) out[key] = value; };
  set('left', twips(a('left') ?? a('start')));
  set('right', twips(a('right') ?? a('end')));
  set('firstLine', twips(a('firstLine')));
  set('hanging', twips(a('hanging')));
  set('leftChars', int(a('leftChars') ?? a('startChars'), undefined));
  set('rightChars', int(a('rightChars') ?? a('endChars'), undefined));
  set('firstLineChars', int(a('firstLineChars'), undefined));
  set('hangingChars', int(a('hangingChars'), undefined));
  return out;
}
function readSpacing(node) {
  const a = (key) => attr(node, key);
  const out = {};
  const set = (key, value) => { if (value !== undefined) out[key] = value; };
  set('before', twips(a('before')));
  set('after', twips(a('after')));
  set('beforeLines', int(a('beforeLines'), undefined));
  set('afterLines', int(a('afterLines'), undefined));
  if (a('beforeAutospacing') !== undefined) out.beforeAuto = onOffValue(a('beforeAutospacing'));
  if (a('afterAutospacing') !== undefined) out.afterAuto = onOffValue(a('afterAutospacing'));
  set('line', twips(a('line')));
  if (a('lineRule') !== undefined) out.lineRule = String(a('lineRule'));
  return out;
}

function readPPr(node, theme) {
  if (!node) return null;
  const out = {};
  for (const kid of kidsOf(node)) {
    switch (nameOf(kid)) {
      case 'pStyle': out.style = val(kid); break;
      case 'jc': if (ALIGN[val(kid)]) out.align = ALIGN[val(kid)]; break;
      case 'ind': out.ind = readInd(kid); break;
      case 'spacing': out.spacing = readSpacing(kid); break;
      case 'pBdr': out.borders = readBorders(kid); break;
      case 'shd': out.shade = shaded(kid); break;
      case 'outlineLvl': out.outline = int(val(kid), 9); break;
      case 'numPr': {
        const numPr = {};
        const numId = val(el(kid, 'numId'));
        const ilvl = val(el(kid, 'ilvl'));
        if (numId !== undefined) numPr.numId = String(numId);
        if (ilvl !== undefined) numPr.ilvl = int(ilvl, 0);
        out.numPr = numPr;
        break;
      }
      case 'pageBreakBefore': out.pageBreakBefore = onOff(kid); break;
      case 'contextualSpacing': out.contextual = onOff(kid); break;
      case 'snapToGrid': out.snap = onOff(kid); break;
      case 'rPr': out.mark = readRPr(kid, theme); break;
      case 'sectPr': out.sect = kid; break;
      default: break;
    }
  }
  return out;
}

// 段落の書式を重ねる（後ろが勝つ）。字下げ・間隔・罫線は属性ごと・辺ごとに重ねる
function mergePPr(...layers) {
  const out = {ind: {}, spacing: {}, borders: {}};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, value] of Object.entries(layer)) {
      if (value === undefined) continue;
      if (key === 'ind') {
        const ind = {...out.ind};
        for (const k of ['left', 'right', 'leftChars', 'rightChars']) if (value[k] !== undefined) ind[k] = value[k];
        if (['firstLine', 'hanging', 'firstLineChars', 'hangingChars'].some((k) => value[k] !== undefined)) {
          for (const k of ['firstLine', 'hanging', 'firstLineChars', 'hangingChars']) ind[k] = value[k];
        }
        out.ind = ind;
      } else if (key === 'spacing') {
        const spacing = {...out.spacing, ...value};
        if (value.before !== undefined && value.beforeLines === undefined) delete spacing.beforeLines;
        if (value.after !== undefined && value.afterLines === undefined) delete spacing.afterLines;
        out.spacing = spacing;
      } else if (key === 'borders') out.borders = {...out.borders, ...value};
      else if (key === 'numPr') out.numPr = {...out.numPr, ...value};
      else if (key !== 'style' && key !== 'mark' && key !== 'sect') out[key] = value;
    }
  }
  return out;
}

// フォントの名前（テーマのフォントはテーマの名前に置き換える）
function readFonts(node, theme) {
  const out = {};
  const themed = (key) => {
    const name = attr(node, key);
    if (!name) return undefined;
    const major = /^major/.test(name);
    const east = /EastAsia$/.test(name);
    const fonts = major ? theme.major : theme.minor;
    return east ? fonts.ea : fonts.latin;
  };
  const ascii = themed('asciiTheme') ?? attr(node, 'ascii') ?? themed('hAnsiTheme') ?? attr(node, 'hAnsi');
  const eastAsia = themed('eastAsiaTheme') ?? attr(node, 'eastAsia');
  if (ascii) out.ascii = String(ascii);
  if (eastAsia) out.eastAsia = String(eastAsia);
  return out;
}

function readRPr(node, theme) {
  if (!node) return null;
  const out = {};
  for (const kid of kidsOf(node)) {
    switch (nameOf(kid)) {
      case 'rStyle': out.style = val(kid); break;
      case 'b': out.b = onOff(kid); break;
      case 'i': out.i = onOff(kid); break;
      case 'u': { const v = String(val(kid) ?? 'single'); out.u = v === 'none' ? 0 : v === 'double' ? 2 : 1; break; }
      case 'strike': out.strike = onOff(kid); break;
      case 'dstrike': out.dstrike = onOff(kid); break;
      case 'sz': { const half = halfPoints(val(kid)); if (half > 0) out.size = half; break; }
      case 'vertAlign': { const v = val(kid); out.va = v === 'superscript' ? 'sup' : v === 'subscript' ? 'sub' : ''; break; }
      case 'rFonts': out.fonts = readFonts(kid, theme); break;
      case 'highlight': out.hl = val(kid) !== 'none'; break;
      case 'shd': out.shade = shaded(kid); break;
      case 'caps': out.caps = onOff(kid); break;
      case 'smallCaps': out.smallCaps = onOff(kid); break;
      case 'vanish': out.vanish = onOff(kid); break;
      default: break;
    }
  }
  return out;
}
function mergeRPr(...layers) {
  const out = {fonts: {}};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, value] of Object.entries(layer)) {
      if (value === undefined || key === 'style') continue;
      if (key === 'fonts') out.fonts = {...out.fonts, ...value};
      else out[key] = value;
    }
  }
  return out;
}

const SERIF_NAME = /明朝|mincho|serif/i;
const isSerifName = (name) => Boolean(name) && SERIF_NAME.test(name) && !/sans/i.test(name);
const SYMBOL_FONT = /symbol|wingdings|webdings/i;
const DEFAULT_HALF_POINTS = 20;

// 文字の書式（画面の札の元）。同じ書式は同じ物を返す（隣の文字をつなげるときに比べる）
const formats = new Map();
function formatOf(r, link) {
  const f = {
    b: Boolean(r.b), i: Boolean(r.i), u: link ? Math.max(1, r.u || 0) : (r.u || 0), s: r.dstrike ? 2 : r.strike ? 1 : 0, va: r.va || '',
    size: halfPointPx(r.size || DEFAULT_HALF_POINTS), serif: isSerifName(r.fonts?.eastAsia) || (!r.fonts?.eastAsia && isSerifName(r.fonts?.ascii)),
    shade: Boolean(r.hl || r.shade), caps: Boolean(r.caps), smallCaps: Boolean(r.smallCaps),
  };
  const key = `${+f.b}${+f.i}${f.u}${f.s}${f.va}|${f.size}|${+f.serif}${+f.shade}${+f.caps}${+f.smallCaps}`;
  let shared = formats.get(key);
  if (!shared) {
    shared = Object.freeze(f);
    if (formats.size < 4096) formats.set(key, shared);
  }
  return shared;
}

// 記号のフォント（Symbol・Wingdings）の私用領域の文字を、近い文字に置き換える。知らない文字は「〓」
const SYMBOLS = Object.freeze({
  0x6C: '●', 0x6E: '■', 0x6F: '□', 0x71: '❑', 0x75: '◆', 0x76: '❖', 0x77: '◆', 0x9F: '•', 0xA1: '○', 0xA7: '▪', 0xA8: '◻',
  0xB7: '•', 0xD8: '➢', 0xFB: '✗', 0xFC: '✓', 0xFD: '☒', 0xFE: '☑',
});
function symbolText(text, font) {
  if (!SYMBOL_FONT.test(font || '')) return text;
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0);
    const low = code >= 0xF000 && code <= 0xF0FF ? code - 0xF000 : code;
    out += SYMBOLS[low] ?? (code < 0x80 && code >= 0x20 && !/wingdings|webdings/i.test(font) ? ch : '〓');
  }
  return out;
}

/* ---------- 番号 ---------- */

const KANJI = '〇一二三四五六七八九';
function kanjiCount(n) {
  if (n <= 0 || n >= 100000) return String(n);
  let out = '';
  let rest = n;
  for (const [unit, mark] of [[10000, '万'], [1000, '千'], [100, '百'], [10, '十']]) {
    const q = (rest - (rest % unit)) / unit;
    rest %= unit;
    if (q) out += (q === 1 && unit !== 10000 ? '' : KANJI[q]) + mark;
  }
  return out + (rest ? KANJI[rest] : '');
}
function roman(n) {
  if (n <= 0 || n >= 4000) return String(n);
  let out = '';
  let rest = n;
  for (const [value, mark] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) {
    while (rest >= value) { out += mark; rest -= value; }
  }
  return out;
}
const letters = (n) => {
  if (n <= 0) return String(n);
  const index = (n - 1) % 26;
  return String.fromCharCode(97 + index).repeat((n - 1 - index) / 26 + 1);
};
const fromList = (list) => (n) => n >= 1 && n <= list.length ? list[n - 1] : String(n);
const AIUEO = [...'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン'];
const AIUEO_HALF = [...'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ'];
const IROHA = [...'イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス'];
const IROHA_HALF = [...'ｲﾛﾊﾆﾎﾍﾄﾁﾘﾇﾙｦﾜｶﾖﾀﾚｿﾂﾈﾅﾗﾑｳヰﾉｵｸﾔﾏｹﾌｺｴﾃｱｻｷﾕﾒﾐｼヱﾋﾓｾｽ'];
const fullWidth = (text) => text.replace(/[0-9]/g, (d) => String.fromCharCode(0xFF10 + Number(d)));
function circled(n) {
  if (n >= 1 && n <= 20) return String.fromCharCode(0x2460 + n - 1);
  if (n >= 21 && n <= 35) return String.fromCharCode(0x3251 + n - 21);
  if (n >= 36 && n <= 50) return String.fromCharCode(0x32B1 + n - 36);
  return String(n);
}
const NUMBER_FORMATS = Object.freeze({
  decimal: String,
  decimalZero: (n) => (n >= 0 && n < 10 ? `0${n}` : String(n)),
  decimalFullWidth: (n) => fullWidth(String(n)),
  decimalFullWidth2: (n) => fullWidth(String(n)),
  decimalHalfWidth: String,
  lowerLetter: letters,
  upperLetter: (n) => letters(n).toUpperCase(),
  lowerRoman: (n) => roman(n).toLowerCase(),
  upperRoman: roman,
  decimalEnclosedCircle: circled,
  decimalEnclosedCircleChinese: circled,
  aiueo: fromList(AIUEO_HALF),
  aiueoFullWidth: fromList(AIUEO),
  iroha: fromList(IROHA_HALF),
  irohaFullWidth: fromList(IROHA),
  japaneseCounting: kanjiCount,
  chineseCounting: kanjiCount,
  chineseCountingThousand: kanjiCount,
  japaneseLegal: kanjiCount,
  ideographDigital: (n) => String(n).replace(/[0-9]/g, (d) => KANJI[Number(d)]),
  japaneseDigitalTenThousand: (n) => String(n).replace(/[0-9]/g, (d) => KANJI[Number(d)]),
  ideographTraditional: fromList([...'甲乙丙丁戊己庚辛壬癸']),
  ideographZodiac: fromList([...'子丑寅卯辰巳午未申酉戌亥']),
  none: () => '',
});
// 番号を書式で文字にする（知らない書式は decimal）
export function formatListNumber(n, format) {
  return (NUMBER_FORMATS[format] || String)(n);
}

function readLevel(node, theme) {
  let fmt = val(el(node, 'numFmt'));
  if (fmt === undefined) {
    // Word 2010 からの書式は AlternateContent の中にある。知らない書式（custom）より、Fallback の古い書式を使う
    const alt = el(node, 'AlternateContent');
    const fallback = alt && el(alt, 'Fallback');
    fmt = val(el(fallback, 'numFmt')) ?? val(el(el(alt, 'Choice'), 'numFmt'));
  }
  return {
    start: int(val(el(node, 'start')), 0),
    fmt: String(fmt ?? 'decimal'),
    text: val(el(node, 'lvlText')),
    jc: ALIGN[val(el(node, 'lvlJc'))] || 'left',
    suff: String(val(el(node, 'suff')) ?? 'tab'),
    restart: val(el(node, 'lvlRestart')),
    isLgl: Boolean(onOff(el(node, 'isLgl'))),
    pPr: readPPr(el(node, 'pPr'), theme),
    rPr: readRPr(el(node, 'rPr'), theme),
  };
}
function readNumbering(tree, theme) {
  const root = rootOf(tree, 'numbering');
  const abstract = new Map();
  const nums = new Map();
  for (const kid of kidsOf(root)) {
    if (Object.hasOwn(kid, 'abstractNum')) {
      const levels = new Map();
      for (const lvl of els(kid, 'lvl')) levels.set(int(attr(lvl, 'ilvl'), 0), readLevel(lvl, theme));
      abstract.set(String(attr(kid, 'abstractNumId')), levels);
    } else if (Object.hasOwn(kid, 'num')) {
      const overrides = new Map();
      for (const over of els(kid, 'lvlOverride')) {
        const start = val(el(over, 'startOverride'));
        const lvl = el(over, 'lvl');
        overrides.set(int(attr(over, 'ilvl'), 0), {start: start === undefined ? undefined : int(start, 0), lvl: lvl ? readLevel(lvl, theme) : null});
      }
      nums.set(String(attr(kid, 'numId')), {abstract: String(val(el(kid, 'abstractNumId'))), overrides});
    }
  }
  return {abstract, nums};
}

// 番号を1つ進めて、札の文字と段の定義を返す。番号は numId と段ごとに数え、上の段が進むと下の段は振り直す
function nextMarker(ctx, numId, ilvl) {
  const num = ctx.numbering.nums.get(numId);
  if (!num) return null;
  const levels = ctx.numbering.abstract.get(num.abstract) || new Map();
  const levelOf = (i) => num.overrides.get(i)?.lvl || levels.get(i) || null;
  const lvl = levelOf(ilvl);
  if (!lvl) return null;
  const startOf = (i) => num.overrides.get(i)?.start ?? levelOf(i)?.start ?? 0;
  let counts = ctx.counters.get(numId);
  if (!counts) { counts = []; ctx.counters.set(numId, counts); }
  counts[ilvl] = counts[ilvl] === undefined ? startOf(ilvl) : counts[ilvl] + 1;
  for (let i = ilvl + 1; i < 9; i += 1) if (levelOf(i)?.restart !== '0') counts[i] = undefined;
  let text;
  if (lvl.fmt === 'bullet') text = symbolText(String(lvl.text ?? '•'), lvl.rPr?.fonts?.ascii) || '•';
  else {
    text = String(lvl.text ?? '').replace(/%([1-9])/g, (_, digit) => {
      const i = Number(digit) - 1;
      const level = levelOf(i);
      return formatListNumber(counts[i] ?? startOf(i), lvl.isLgl ? 'decimal' : level?.fmt || 'decimal');
    });
  }
  return {text, lvl};
}

/* ---------- スタイル ---------- */

function readTheme(tree) {
  const fonts = (node) => {
    const latin = attr(el(node, 'latin'), 'typeface');
    const jpan = els(node, 'font').find((font) => attr(font, 'script') === 'Jpan');
    const ea = attr(el(node, 'ea'), 'typeface') || attr(jpan, 'typeface');
    return {latin: latin || undefined, ea: ea || undefined};
  };
  const scheme = el(el(rootOf(tree, 'theme'), 'themeElements'), 'fontScheme');
  return {major: fonts(el(scheme, 'majorFont')), minor: fonts(el(scheme, 'minorFont'))};
}

function readTblPr(node) {
  if (!node) return {};
  const out = {};
  for (const kid of kidsOf(node)) {
    switch (nameOf(kid)) {
      case 'tblStyle': out.style = val(kid); break;
      case 'tblBorders': out.borders = readBorders(kid); break;
      case 'tblCellMar': out.cellMar = readMargins(kid); break;
      case 'tblInd': out.indent = twipPx(attr(kid, 'w')); break;
      case 'jc': out.align = ALIGN[val(kid)]; break;
      case 'tblLayout': out.fixed = attr(kid, 'type') === 'fixed'; break;
      case 'shd': out.shade = shaded(kid); break;
      case 'tblW': if (attr(kid, 'type') === 'dxa') out.width = twipPx(attr(kid, 'w')); break;
      default: break;
    }
  }
  return out;
}
function readMargins(node) {
  const out = {};
  for (const kid of kidsOf(node)) {
    const side = SIDES[nameOf(kid)];
    if (side && side !== 'insideH' && side !== 'insideV') { const px = twipPx(attr(kid, 'w')); if (px !== undefined) out[side] = px; }
  }
  return out;
}
const mergeTbl = (...layers) => {
  const out = {borders: {}, cellMar: {}};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, value] of Object.entries(layer)) {
      if (value === undefined || key === 'style') continue;
      if (key === 'borders') out.borders = {...out.borders, ...value};
      else if (key === 'cellMar') out.cellMar = {...out.cellMar, ...value};
      else out[key] = value;
    }
  }
  return out;
};

function readStyles(tree, theme) {
  const root = rootOf(tree, 'styles');
  const defaults = el(root, 'docDefaults');
  const out = {
    pPr: readPPr(el(el(defaults, 'pPrDefault'), 'pPr'), theme) || {},
    rPr: readRPr(el(el(defaults, 'rPrDefault'), 'rPr'), theme) || {},
    byId: new Map(), defaultPara: null, defaultTable: null, resolved: new Map(),
  };
  for (const node of els(root, 'style')) {
    const id = String(attr(node, 'styleId') ?? '');
    if (!id) continue;
    const type = String(attr(node, 'type') ?? 'paragraph');
    const style = {
      type, name: String(val(el(node, 'name')) ?? ''), basedOn: val(el(node, 'basedOn')),
      pPr: readPPr(el(node, 'pPr'), theme), rPr: readRPr(el(node, 'rPr'), theme), tbl: readTblPr(el(node, 'tblPr')),
      tc: readTcPr(el(node, 'tcPr')),
    };
    out.byId.set(id, style);
    if (onOffValue(attr(node, 'default') ?? '0')) {
      if (type === 'paragraph' && !out.defaultPara) out.defaultPara = id;
      if (type === 'table' && !out.defaultTable) out.defaultTable = id;
    }
  }
  return out;
}

// basedOn を元から順に重ねたスタイル（輪になっていても止まる）
function styleOf(ctx, id, type) {
  const styles = ctx.styles;
  const key = `${type}:${id}`;
  if (styles.resolved.has(key)) return styles.resolved.get(key);
  const chain = [];
  const seen = new Set();
  for (let at = id; at && !seen.has(at) && chain.length < 32; at = styles.byId.get(at)?.basedOn) {
    seen.add(at);
    const style = styles.byId.get(at);
    if (!style || style.type !== type) break;
    chain.unshift(style);
  }
  const own = chain.at(-1);
  const resolved = {
    name: own?.name || '',
    pPr: mergePPr(...chain.map((s) => s.pPr)),
    rPr: mergeRPr(...chain.map((s) => s.rPr)),
    tbl: mergeTbl(...chain.map((s) => s.tbl)),
    tc: Object.assign({}, ...chain.map((s) => s.tc)),
  };
  styles.resolved.set(key, resolved);
  return resolved;
}

/* ---------- 本文 ---------- */

const HEADING_NAME = /^(?:heading|見出し)\s*([1-6])$/i;
const LINE_NATURAL = (sizePx) => sizePx * 6 / 5; // 1行の自然な高さ（Word の「1行」の概算）

function lineOf(spacing, sizePx, grid, snap) {
  const rule = spacing.lineRule || 'auto';
  const line = spacing.line ?? 240;
  if (rule === 'exact') return {px: Math.abs(line) / 15};
  if (rule === 'atLeast') return {px: Math.max(line / 15, LINE_NATURAL(sizePx))};
  if (grid && snap !== false) return {px: Math.ceil(LINE_NATURAL(sizePx) / grid) * grid * line / 240};
  return {mult: line * 6 / 5 / 240};
}

function pushText(items, text, f) {
  if (!text) return;
  const last = items.at(-1);
  if (last && last.t === 'text' && last.f === f) last.text += text;
  else items.push({t: 'text', text, f});
}
const count = (ctx, kind, n = 1) => { ctx.omitted[kind] = (ctx.omitted[kind] || 0) + n; };
const fieldsVisible = (ctx) => ctx.fields.every((field) => field.phase === 'result');

function imageItem(ctx, rid, width, height, alt) {
  const item = {t: 'img', src: null, width, height, alt: alt || '図'};
  ctx.images.push({item, rid: rid ? String(rid) : null});
  return item;
}

// テキストボックスの中身（w:txbxContent）を、枠つきのブロックにして段落のあとへ出す
function textBox(frame, content, width, height, border) {
  const {ctx} = frame;
  if (frame.nest + 1 > ctx.limits.maxNest) { count(ctx, 'nest'); return; }
  frame.boxes.push({type: 'box', width, height, border, blocks: readBlocks(kidsOf(content), ctx, null, frame.nest + 1)});
}

function readDrawing(node, frame) {
  const {ctx} = frame;
  for (const holder of kidsOf(node)) {
    const kind = nameOf(holder);
    if (kind !== 'inline' && kind !== 'anchor') continue;
    const extent = el(holder, 'extent');
    const width = emuPx(attr(extent, 'cx'));
    const height = emuPx(attr(extent, 'cy'));
    const docPr = el(holder, 'docPr');
    const data = el(el(holder, 'graphic'), 'graphicData');
    const inner = kidsOf(data).find((kid) => !Object.hasOwn(kid, TEXT));
    const type = inner ? nameOf(inner) : '';
    if (type === 'pic') {
      const blip = el(el(inner, 'blipFill'), 'blip');
      // r:link（外を指す画像）は読まない。r:embed だけ
      const rid = attr(blip, 'embed');
      frame.items.push(imageItem(ctx, rid, width, height, attr(docPr, 'descr')));
      if (!rid) count(ctx, 'image');
    } else if (type === 'wsp') {
      const content = el(el(inner, 'txbx'), 'txbxContent');
      if (content) {
        const line = el(el(inner, 'spPr'), 'ln');
        textBox(frame, content, width, height, !(line && el(line, 'noFill')));
      } else count(ctx, 'shape');
    } else if (type === 'chart') count(ctx, 'chart');
    else if (type === 'relIds') count(ctx, 'smartart');
    else count(ctx, 'shape');
  }
}

// 古い形（VML）の画像・テキストボックス・図形
function readPict(node, frame) {
  const {ctx} = frame;
  for (const shape of kidsOf(node)) {
    const kind = nameOf(shape);
    if (kind === TEXT || kind === 'shapetype' || kind === '') continue;
    const image = el(shape, 'imagedata');
    const box = el(shape, 'textbox');
    const {width, height} = vmlSize(shape);
    if (image) {
      const rid = attr(image, 'id') ?? attr(image, 'relid');
      frame.items.push(imageItem(ctx, rid, width, height, attr(shape, 'alt')));
      if (!rid) count(ctx, 'image');
    } else if (box && el(box, 'txbxContent')) {
      textBox(frame, el(box, 'txbxContent'), width, height, attr(shape, 'stroked') !== 'f' && attr(shape, 'stroked') !== 'false');
    } else count(ctx, 'shape');
  }
}

function readRuby(node, frame, r) {
  const rt = el(node, 'rt');
  const base = el(node, 'rubyBase');
  let rtText = '';
  for (const run of els(rt, 'r')) for (const t of els(run, 't')) rtText += textIn(t);
  const half = halfPoints(val(el(el(node, 'rubyPr'), 'hps')));
  const items = [];
  inlines(kidsOf(base), {...frame, items}, r);
  if (!items.length && !rtText) return;
  frame.items.push({t: 'ruby', items, rt: rtText, rtSize: half > 0 ? halfPointPx(half) : null});
}

// w:t の文字。xml:space="preserve" の無いものは、前後の空白（全角の空白は除く）を落とし、中の改行は空白にする（Word と同じ）
const wordText = (node) => {
  const text = textIn(node);
  return attr(node, 'space') === 'preserve' ? text : text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').replace(/[\t\r\n]+/g, ' ');
};

function runContent(kids, frame, r, f) {
  const {ctx} = frame;
  for (const kid of kids) {
    const name = nameOf(kid);
    switch (name) {
      case 't': if (!r.vanish && fieldsVisible(ctx)) pushText(frame.items, symbolText(wordText(kid), r.fonts?.ascii), f); break;
      case 'tab': case 'ptab': if (!r.vanish && fieldsVisible(ctx)) pushText(frame.items, '\t', f); break;
      case 'br':
        if (r.vanish || !fieldsVisible(ctx)) break;
        if (attr(kid, 'type') === 'page' && frame.nest === 0) frame.items.push({t: 'pb'});
        else pushText(frame.items, '\n', f);
        break;
      case 'cr': if (!r.vanish && fieldsVisible(ctx)) pushText(frame.items, '\n', f); break;
      case 'noBreakHyphen': if (!r.vanish && fieldsVisible(ctx)) pushText(frame.items, '‑', f); break;
      case 'sym': {
        if (r.vanish || !fieldsVisible(ctx)) break;
        const code = parseInt(String(attr(kid, 'char') ?? ''), 16);
        if (Number.isFinite(code)) pushText(frame.items, symbolText(String.fromCodePoint(code), attr(kid, 'font') || 'Symbol'), f);
        break;
      }
      case 'fldChar': {
        const type = attr(kid, 'fldCharType');
        if (type === 'begin' && ctx.fields.length < 16) ctx.fields.push({phase: 'instr'});
        else if (type === 'separate' && ctx.fields.length) ctx.fields.at(-1).phase = 'result';
        else if (type === 'end') ctx.fields.pop();
        break;
      }
      case 'drawing': if (fieldsVisible(ctx)) readDrawing(kid, frame); break;
      case 'pict': if (fieldsVisible(ctx)) readPict(kid, frame); break;
      case 'object': {
        // OLE の埋め込みは読まない（見本の絵も読まない）。同じ大きさの枠だけ
        const shape = kidsOf(kid).find((x) => Object.hasOwn(x, 'shape'));
        const size = shape ? vmlSize(shape) : {width: 0, height: 0};
        frame.items.push({t: 'img', src: null, width: size.width, height: size.height, alt: '埋め込み'});
        count(ctx, 'object');
        break;
      }
      case 'ruby': if (!r.vanish && fieldsVisible(ctx)) readRuby(kid, frame, r); break;
      case 'footnoteReference': count(ctx, 'footnote'); break;
      case 'endnoteReference': count(ctx, 'endnote'); break;
      case 'commentReference': count(ctx, 'comment'); break;
      case 'contentPart': count(ctx, 'shape'); break;
      case 'AlternateContent': runContent(branchOf(kid), frame, r, f); break;
      default: break; // delText・instrText・rPr・lastRenderedPageBreak などは出さない
    }
  }
}

function readRun(node, frame, base) {
  const {ctx} = frame;
  const kids = kidsOf(node);
  const direct = readRPr(kids.find((kid) => Object.hasOwn(kid, 'rPr')), ctx.theme);
  const charStyle = direct?.style ? styleOf(ctx, direct.style, 'character').rPr : null;
  const r = mergeRPr(base, charStyle, direct);
  const f = formatOf(r, frame.link);
  if (!r.vanish) frame.stat.maxSize = Math.max(frame.stat.maxSize, f.size);
  runContent(kids, frame, r, f);
}

// 段落の中（行内）。ハイパーリンクは押せる先を持たず、下線つきの文字にする。変更履歴の削除は出さない
function inlines(nodes, frame, base = frame.base, depth = 0) {
  if (depth > 32) return;
  for (const node of nodes) {
    switch (nameOf(node)) {
      case 'r': readRun(node, frame, base); break;
      case 'hyperlink': inlines(kidsOf(node), {...frame, link: true}, base, depth + 1); break;
      case 'ins': case 'moveTo': case 'smartTag': case 'customXml': case 'dir': case 'bdo': case 'fldSimple':
        inlines(kidsOf(node), frame, base, depth + 1);
        break;
      case 'sdt': inlines(kidsOf(el(node, 'sdtContent')), frame, base, depth + 1); break;
      case 'AlternateContent': inlines(branchOf(node), frame, base, depth + 1); break;
      case 'oMath': case 'oMathPara': count(frame.ctx, 'math'); break;
      default: break; // del・moveFrom・bookmark・proofErr・pPr など
    }
  }
}

function resolveBorders(borders) {
  const out = {};
  let any = false;
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const b = borders?.[side];
    if (b && !b.none) { out[side] = b; any = true; }
  }
  return any ? out : null;
}

function readSection(node, ctx) {
  const size = el(node, 'pgSz');
  const margin = el(node, 'pgMar');
  const grid = el(node, 'docGrid');
  const cols = int(attr(el(node, 'cols'), 'num'), 1);
  if (cols > 1) count(ctx, 'columns');
  const direction = val(el(node, 'textDirection'));
  if (direction && direction !== 'lrTb' && direction !== 'tb') count(ctx, 'vertical');
  const gridType = attr(grid, 'type');
  return {
    width: twipPx(attr(size, 'w')), height: twipPx(attr(size, 'h')),
    margin: {
      top: Math.abs(twipPx(attr(margin, 'top')) ?? 96), right: twipPx(attr(margin, 'right')) ?? 96,
      bottom: Math.abs(twipPx(attr(margin, 'bottom')) ?? 96), left: twipPx(attr(margin, 'left')) ?? 96,
    },
    grid: gridType && gridType !== 'default' ? twipPx(attr(grid, 'linePitch')) || null : null,
    type: String(val(el(node, 'type')) ?? 'nextPage'),
  };
}

function readParagraph(node, ctx, layer, nest, out) {
  const kids = kidsOf(node);
  const direct = readPPr(kids.find((kid) => Object.hasOwn(kid, 'pPr')), ctx.theme) || {};
  const sid = direct.style ?? ctx.styles.defaultPara;
  const style = sid ? styleOf(ctx, sid, 'paragraph') : {name: '', pPr: {}, rPr: {}};
  const numPr = {...style.pPr.numPr, ...direct.numPr};
  const marker = numPr.numId && numPr.numId !== '0' ? nextMarker(ctx, numPr.numId, numPr.ilvl ?? 0) : null;
  const pPr = mergePPr(ctx.styles.pPr, layer?.pPr, style.pPr, marker?.lvl.pPr, direct);
  const base = mergeRPr(ctx.styles.rPr, layer?.rPr, style.rPr);
  const mark = mergeRPr(base, direct.mark);
  const markFormat = formatOf(mark, false);
  const frame = {ctx, base, items: [], boxes: [], nest, link: false, stat: {maxSize: markFormat.size}};
  inlines(kids, frame);
  // 指示の途中で段落が終わったフィールドは閉じる（結果の無い壊れたフィールドで残りの文字が全部消えないように）
  while (ctx.fields.length && ctx.fields.at(-1).phase === 'instr') ctx.fields.pop();
  const size = markFormat.size;
  const ind = pPr.ind;
  const chars = (n) => n / 100 * size;
  const left = ind.leftChars ? chars(ind.leftChars) : (ind.left ?? 0) / 15;
  const right = ind.rightChars ? chars(ind.rightChars) : (ind.right ?? 0) / 15;
  const hanging = ind.hangingChars ? chars(ind.hangingChars) : (ind.hanging ?? 0) / 15;
  const first = ind.firstLineChars ? chars(ind.firstLineChars) : (ind.firstLine ?? 0) / 15;
  const lineUnit = ctx.grid || LINE_NATURAL(size);
  const sp = pPr.spacing;
  const before = sp.beforeAuto ? 14 * 4 / 3 : sp.beforeLines ? sp.beforeLines / 100 * lineUnit : (sp.before ?? 0) / 15;
  const after = sp.afterAuto ? 14 * 4 / 3 : sp.afterLines ? sp.afterLines / 100 * lineUnit : (sp.after ?? 0) / 15;
  const outline = pPr.outline;
  const level = outline !== undefined && outline >= 0 && outline <= 5 ? outline + 1 : outline === undefined ? int(HEADING_NAME.exec(style.name)?.[1], 0) : 0;
  let markerItem = null;
  if (marker && marker.text !== '') {
    const mf = formatOf(mergeRPr(mark, marker.lvl.rPr), false);
    frame.stat.maxSize = Math.max(frame.stat.maxSize, mf.size);
    markerItem = {text: marker.text, f: mf, suff: marker.lvl.suff, align: marker.lvl.jc, width: marker.lvl.suff === 'tab' && hanging > 0 ? hanging : 0};
  }
  const paragraph = {
    type: 'p', level, align: pPr.align || 'left',
    left, right, indent: hanging > 0 ? -hanging : first,
    before, after, line: lineOf(sp, frame.stat.maxSize, ctx.grid, pPr.snap),
    size, serif: markFormat.serif, borders: resolveBorders(pPr.borders), shade: Boolean(pPr.shade),
    marker: markerItem, items: frame.items,
    sid, contextual: Boolean(pPr.contextual),
  };
  if (pPr.pageBreakBefore && nest === 0 && out.length) out.push({type: 'break'});
  // 改ページ（w:br type="page"）の所で段落を分け、あいだに区切りを置く
  if (paragraph.items.some((item) => item.t === 'pb')) {
    let part = [];
    let firstPart = true;
    const flush = () => {
      if (part.length) out.push({...paragraph, items: part, marker: firstPart ? paragraph.marker : null});
      if (part.length) firstPart = false;
      part = [];
    };
    for (const item of paragraph.items) {
      if (item.t === 'pb') { flush(); out.push({type: 'break'}); } else part.push(item);
    }
    flush();
  } else if (paragraph.items.length || !frame.boxes.length) out.push(paragraph);
  out.push(...frame.boxes);
  if (direct.sect) {
    const section = readSection(direct.sect, ctx);
    if (nest === 0 && section.type !== 'continuous') out.push({type: 'break'});
  }
}

function readTcPr(node) {
  if (!node) return {};
  const out = {};
  for (const kid of kidsOf(node)) {
    switch (nameOf(kid)) {
      case 'gridSpan': out.span = Math.max(1, int(val(kid), 1)); break;
      case 'vMerge': out.vMerge = val(kid) === 'restart' ? 'restart' : 'continue'; break;
      case 'hMerge': out.hMerge = val(kid) === 'restart' ? 'restart' : 'continue'; break;
      case 'tcBorders': out.borders = readBorders(kid); break;
      case 'shd': out.shade = shaded(kid); break;
      case 'vAlign': out.vAlign = {top: 'top', center: 'middle', both: 'middle', bottom: 'bottom'}[val(kid)] || 'top'; break;
      case 'tcMar': out.mar = readMargins(kid); break;
      case 'tcW': if (attr(kid, 'type') === 'dxa' || attr(kid, 'type') === undefined) out.width = twipPx(attr(kid, 'w')); break;
      // セルの縦書き。上から下・行は右から左（tbRl・tbRlV・tbV）だけ縦に描く（'rl'）。ほかの向き（下から上の btLr など）は横のまま出し、出していないものに数える（'other'）
      case 'textDirection': { const v = val(kid); if (v && v !== 'lrTb' && v !== 'tb' && v !== 'lrTbV') out.vertical = v === 'tbRl' || v === 'tbRlV' || v === 'tbV' ? 'rl' : 'other'; break; }
      default: break;
    }
  }
  return out;
}

// 表の中の行・セル（sdt・customXml の中も通す）
function rowsOf(node, depth = 0) {
  const out = [];
  for (const kid of kidsOf(node)) {
    const name = nameOf(kid);
    if (name === 'tr') out.push(kid);
    else if (depth < 8 && (name === 'sdt')) out.push(...rowsOf(el(kid, 'sdtContent'), depth + 1));
    else if (depth < 8 && (name === 'customXml' || name === 'ins' || name === 'moveTo')) out.push(...rowsOf(kid, depth + 1));
  }
  return out;
}
const cellsOf = (node, depth = 0) => {
  const out = [];
  for (const kid of kidsOf(node)) {
    const name = nameOf(kid);
    if (name === 'tc') out.push(kid);
    else if (depth < 8 && name === 'sdt') out.push(...cellsOf(el(kid, 'sdtContent'), depth + 1));
    else if (depth < 8 && name === 'customXml') out.push(...cellsOf(kid, depth + 1));
  }
  return out;
};

const DEFAULT_CELL_MARGIN = Object.freeze({top: 0, right: 108 / 15, bottom: 0, left: 108 / 15});

function readTable(node, ctx, nest) {
  const direct = readTblPr(el(node, 'tblPr'));
  const sid = direct.style ?? ctx.styles.defaultTable;
  const style = sid ? styleOf(ctx, sid, 'table') : {pPr: {}, rPr: {}, tbl: {}, tc: {}};
  const normal = ctx.styles.defaultTable && sid !== ctx.styles.defaultTable ? styleOf(ctx, ctx.styles.defaultTable, 'table').tbl : null;
  const tbl = mergeTbl(normal, style.tbl, direct);
  const layer = {pPr: style.pPr, rPr: style.rPr};
  const grid = els(el(node, 'tblGrid'), 'gridCol').map((col) => twipPx(attr(col, 'w')) ?? 0);
  // 列幅が書かれていない（0 だけの）表は、ブラウザの自動の幅にする
  const cols = grid.some((w) => w > 0) ? grid : [];
  const mar = {...DEFAULT_CELL_MARGIN, ...tbl.cellMar};
  const rows = [];
  for (const tr of rowsOf(node)) {
    if (ctx.full) break;
    if (ctx.blocks >= ctx.limits.maxBlocks) { ctx.full = true; ctx.truncated = true; break; }
    const trPr = el(tr, 'trPr');
    if (trPr && el(trPr, 'del')) continue;
    ctx.blocks += 1;
    const heightNode = el(trPr, 'trHeight');
    const height = twipPx(val(heightNode)) ?? 0;
    const row = {height, exact: attr(heightNode, 'hRule') === 'exact' && height > 0, after: int(val(el(trPr, 'gridAfter')), 0), cells: []};
    let grid = int(val(el(trPr, 'gridBefore')), 0);
    if (grid > 0) row.cells.push({spacer: true, span: grid, grid: 0});
    for (const tc of cellsOf(tr)) {
      const tcPr = {...style.tc, ...readTcPr(el(tc, 'tcPr'))};
      if (tcPr.vertical && tcPr.vertical !== 'rl') count(ctx, 'vertical');
      const span = tcPr.span || 1;
      if (tcPr.hMerge === 'continue' && row.cells.length) {
        row.cells.at(-1).span += span;
        grid += span;
        continue;
      }
      let blocks;
      try {
        blocks = readBlocks(kidsOf(tc), ctx, layer, nest + 1);
      } catch (error) {
        if (error instanceof DocxViewError) throw error;
        count(ctx, 'broken');
        blocks = [{type: 'bad'}];
      }
      row.cells.push({
        span, rowSpan: 1, grid, vMerge: tcPr.vMerge, vAlign: tcPr.vAlign || 'top', shade: Boolean(tcPr.shade), vertical: tcPr.vertical === 'rl',
        own: tcPr.borders || {}, pad: {...mar, ...tcPr.mar}, blocks,
      });
      grid += span;
      if (ctx.full) break;
    }
    rows.push(row);
  }
  // 縦の結合（vMerge）を rowSpan にする。続きのセルは消し、下の罫線は最後の続きのセルのものを使う
  const origins = new Map();
  for (const row of rows) {
    const keep = [];
    const seen = new Set();
    for (const cell of row.cells) {
      if (cell.spacer) { keep.push(cell); continue; }
      const origin = origins.get(cell.grid);
      if (cell.vMerge === 'continue' && origin && origin.span === cell.span) {
        origin.rowSpan += 1;
        if (cell.own.bottom) origin.own = {...origin.own, bottom: cell.own.bottom};
        seen.add(cell.grid);
        continue;
      }
      if (cell.vMerge === 'restart') { origins.set(cell.grid, cell); seen.add(cell.grid); }
      keep.push(cell);
    }
    for (const at of [...origins.keys()]) if (!seen.has(at)) origins.delete(at);
    row.cells = keep;
  }
  // 罫線: セルの指定 → 表の外枠（左右の端の列・上下の端の行）か内側の線
  const tb = tbl.borders;
  const columns = cols.length || Math.max(0, ...rows.map((row) => row.cells.reduce((end, c) => Math.max(end, c.grid + c.span), 0)));
  rows.forEach((row, r) => {
    const real = row.cells.filter((c) => !c.spacer);
    for (const cell of row.cells) {
      if (cell.spacer) continue;
      const lastRow = r + cell.rowSpan - 1 >= rows.length - 1;
      const leftEdge = cell.grid === 0 || (cell === real[0] && row.cells[0]?.spacer);
      const rightEdge = cell.grid + cell.span >= columns || (cell === real.at(-1) && row.after > 0);
      cell.borders = resolveBorders({
        top: cell.own.top ?? (r === 0 ? tb.top : tb.insideH),
        bottom: cell.own.bottom ?? (lastRow ? tb.bottom : tb.insideH),
        left: cell.own.left ?? (leftEdge ? tb.left : tb.insideV),
        right: cell.own.right ?? (rightEdge ? tb.right : tb.insideV),
      });
      delete cell.own;
      delete cell.vMerge;
    }
  });
  for (const row of rows) { for (const cell of row.cells) delete cell.grid; delete row.after; }
  const width = cols.length ? cols.reduce((sum, w) => sum + w, 0) : tbl.width ?? null;
  return {type: 'table', cols, width, fixed: cols.length > 0, align: tbl.align || 'left', indent: tbl.indent ?? 0, shade: Boolean(tbl.shade), rows};
}

// ブロック（段落・表・テキストボックス・区切り）の並び。上限に届いたらそこで止める
function readBlocks(nodes, ctx, layer, nest, depth = 0) {
  const out = [];
  if (depth > 16) { if (nodes.length) count(ctx, 'nest'); return out; }
  for (const node of nodes) {
    if (ctx.full) break;
    const name = nameOf(node);
    try {
      if (name === 'p') {
        if (ctx.blocks >= ctx.limits.maxBlocks) { ctx.full = true; ctx.truncated = true; break; }
        ctx.blocks += 1;
        readParagraph(node, ctx, layer, nest, out);
      } else if (name === 'tbl') {
        if (nest + 1 > ctx.limits.maxNest) { count(ctx, 'nest'); continue; }
        out.push(readTable(node, ctx, nest));
      } else if (name === 'sdt') out.push(...readBlocks(kidsOf(el(node, 'sdtContent')), ctx, layer, nest, depth + 1));
      else if (name === 'customXml' || name === 'ins' || name === 'moveTo') out.push(...readBlocks(kidsOf(node), ctx, layer, nest, depth + 1));
      else if (name === 'AlternateContent') out.push(...readBlocks(branchOf(node), ctx, layer, nest, depth + 1));
      else if (name === 'altChunk') count(ctx, 'altChunk');
      else if (name === 'oMathPara' || name === 'oMath') count(ctx, 'math');
    } catch (error) {
      if (error instanceof DocxViewError) throw error;
      count(ctx, 'broken');
      out.push({type: 'bad'});
    }
  }
  // 同じスタイルの段落が続くとき、contextualSpacing の段落は間隔を足さない
  for (let i = 0; i < out.length; i += 1) {
    const block = out[i];
    if (block.type !== 'p') continue;
    const prev = out[i - 1];
    const next = out[i + 1];
    if (block.contextual && prev?.type === 'p' && prev.sid === block.sid) block.before = 0;
    if (block.contextual && next?.type === 'p' && next.sid === block.sid) block.after = 0;
  }
  // 続く段落のあいだは、前の段落の「後」と次の段落の「前」の大きい方だけを空ける（次の段落の「前」から、前の段落の「後」を引く）
  if (!ctx.sumSpacing) {
    for (let i = 1; i < out.length; i += 1) {
      const prev = out[i - 1];
      const block = out[i];
      if (block.type === 'p' && prev.type === 'p' && block.before > 0 && prev.after > 0) block.before = Math.max(0, block.before - prev.after);
    }
  }
  for (const block of out) { if (block.type === 'p') { delete block.sid; delete block.contextual; } }
  return out;
}

/* ---------- 入れ物 ---------- */

const PACKAGE_RELS = '_rels/.rels';
const REL_TYPE = (type) => new RegExp(`/${type}$`);

// 関連の先（パッケージの中の道）。外を指すもの・.. を含むもの・道でないものは null
function resolvePart(rel, base) {
  if (!rel || rel.external) return null;
  const target = String(rel.target ?? '').replace(/\\/g, '/');
  if (!target || target.includes('..') || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null;
  return target.startsWith('/') ? target.slice(1) : base + target;
}
function readRels(tree) {
  const rels = new Map();
  for (const rel of els(rootOf(tree, 'Relationships'), 'Relationship')) {
    rels.set(String(attr(rel, 'Id')), {type: String(attr(rel, 'Type') ?? ''), target: attr(rel, 'Target'), external: attr(rel, 'TargetMode') === 'External'});
  }
  return rels;
}

// 画像の種類は拡張子でなく頭のバイトで決める（png・jpeg・gif・webp・bmp だけ）
function imageType(bytes) {
  const at = (i, ...values) => values.every((v, k) => bytes[i + k] === v);
  if (at(0, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) return 'image/png';
  if (at(0, 0xFF, 0xD8, 0xFF)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x42, 0x4D)) return 'image/bmp';
  return null;
}
function base64(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(''));
}

// docx を開いて、描くための木を返す。
// → {page: {width, height, margin: {top, right, bottom, left}}, tab, blocks, truncated, omitted: {種類: 数}, stats: {blocks, images, imagesShown}}
// ブロック: {type: 'p', level（0 は本文・1〜6 は見出し）, align, left, right, indent, before, after, line: {px}|{mult}, size, serif, borders, shade, marker, items}
//           {type: 'table', cols, width, fixed, align, indent, rows: [{height, exact, cells: [{span, rowSpan, vAlign, shade, borders, pad, blocks}|{spacer, span}]}]}
//           {type: 'box', width, height, border, blocks}・{type: 'break'}（改ページ）・{type: 'bad'}（読めなかった所）
// 行内: {t: 'text', text, f（書式）}・{t: 'img', src（data: の URL か null）, width, height, alt}・{t: 'ruby', items, rt, rtSize}
export function openDocx(input, limits = DOCX_VIEW_LIMITS) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > limits.maxBytes) fail('size', `Word は ${limits.maxBytes / MB}MB までを画面の中で開きます`);
  // OLE の入れ物（暗号つきの docx・古い doc）
  if (bytes[0] === 0xD0 && bytes[1] === 0xCF && bytes[2] === 0x11 && bytes[3] === 0xE0) fail('encrypted', MESSAGES.encrypted);
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4B)) fail('broken', MESSAGES.broken);
  const sizes = new Map();
  try {
    unzipSync(bytes, {filter: (file) => { sizes.set(file.name, Math.max(file.originalSize, file.size)); return false; }});
  } catch {
    fail('broken', MESSAGES.broken);
  }
  const unzip = (paths) => {
    const wanted = new Set(paths.filter((path) => path && sizes.has(path)));
    if (!wanted.size) return {};
    try {
      return unzipSync(bytes, {filter: (file) => wanted.has(file.name)});
    } catch {
      return fail('broken', MESSAGES.broken);
    }
  };
  const readParts = (paths) => {
    for (const path of paths) if (path && sizes.has(path) && !(sizes.get(path) <= (path === mainPath ? limits.maxDocumentXml : limits.maxPartXml))) fail('unzipped', MESSAGES.unzipped);
    const files = unzip(paths);
    return (path) => (files[path] ? strFromU8(files[path]) : null);
  };
  let mainPath = 'word/document.xml';
  const first = readParts([PACKAGE_RELS]);
  const packageRels = first(PACKAGE_RELS) ? readRels(parseXml(first(PACKAGE_RELS), limits).tree) : new Map();
  const officeRel = [...packageRels.values()].find((rel) => REL_TYPE('officeDocument').test(rel.type));
  const officePath = resolvePart(officeRel, '');
  if (officePath && /\.xml$/i.test(officePath)) mainPath = officePath;
  if (!sizes.has(mainPath)) fail('missing', MESSAGES.missing);
  const dir = mainPath.slice(0, mainPath.lastIndexOf('/') + 1);
  const relsPath = `${dir}_rels/${mainPath.slice(dir.length)}.rels`;
  const second = readParts([relsPath]);
  const rels = second(relsPath) ? readRels(parseXml(second(relsPath), limits).tree) : new Map();
  const partOf = (type, fallback) => {
    const rel = [...rels.values()].find((x) => REL_TYPE(type).test(x.type));
    return rel ? resolvePart(rel, dir) : fallback;
  };
  const paths = {styles: partOf('styles', `${dir}styles.xml`), numbering: partOf('numbering', null), settings: partOf('settings', null), theme: partOf('theme', null)};
  const third = readParts([mainPath, paths.styles, paths.numbering, paths.settings, paths.theme]);
  const optional = (path) => {
    const text = path ? third(path) : null;
    return text ? parseXml(text, limits).tree : [];
  };
  const theme = readTheme(optional(paths.theme));
  const styles = readStyles(optional(paths.styles), theme);
  const numbering = readNumbering(optional(paths.numbering), theme);
  const settings = rootOf(optional(paths.settings), 'settings');
  const tab = twipPx(val(el(settings, 'defaultTabStop'))) || 48;
  // 続く段落の「後の間隔」と「前の間隔」は、Word は大きい方だけを空ける。互換の設定 doNotUseHTMLParagraphAutoSpacing があるときだけ足す
  const sumNode = el(el(settings, 'compat'), 'doNotUseHTMLParagraphAutoSpacing');
  const sumSpacing = Boolean(sumNode) && onOff(sumNode);
  const main = parseXml(third(mainPath) ?? '', limits, {maxBlocks: limits.maxBlocks, maxChars: limits.maxParseChars});
  const body = el(rootOf(main.tree, 'document'), 'body');
  if (!body) fail('xml', MESSAGES.xml);

  const ctx = {
    styles, numbering, theme, limits, counters: new Map(), fields: [], images: [], omitted: {},
    blocks: 0, full: false, truncated: main.truncated, grid: null, sumSpacing,
  };
  for (const rel of rels.values()) {
    if (REL_TYPE('header').test(rel.type)) count(ctx, 'header');
    else if (REL_TYPE('footer').test(rel.type)) count(ctx, 'footer');
  }
  const bodyKids = kidsOf(body);
  const lastSect = [...bodyKids].reverse().find((kid) => Object.hasOwn(kid, 'sectPr'));
  const section = lastSect ? readSection(lastSect, ctx) : {width: undefined, height: undefined, margin: {top: 96, right: 96, bottom: 96, left: 96}, grid: null};
  ctx.grid = section.grid;
  const blocks = readBlocks(bodyKids, ctx, null, 0);

  // 画像: 関連が word/media/ の中を指す埋め込みだけを、枚数と大きさの上限の中で data: の URL にする
  const wanted = new Map();
  let total = 0;
  for (const image of ctx.images) {
    const rel = image.rid ? rels.get(image.rid) : null;
    const path = rel && REL_TYPE('image').test(rel.type) ? resolvePart(rel, dir) : null;
    const size = path ? sizes.get(path) : undefined;
    if (!path || !path.startsWith(`${dir}media/`) || size === undefined) continue;
    if (wanted.has(path)) { wanted.get(path).push(image.item); continue; }
    if (wanted.size >= limits.maxImages || !(size <= limits.maxImageBytes) || total + size > limits.maxImagesBytes) continue;
    total += size;
    wanted.set(path, [image.item]);
  }
  const files = unzip([...wanted.keys()]);
  let shown = 0;
  for (const [path, items] of wanted) {
    const data = files[path];
    const type = data ? imageType(data) : null;
    if (!type) continue;
    const src = `data:${type};base64,${base64(data)}`;
    for (const item of items) { item.src = src; shown += 1; }
  }
  const missing = ctx.images.filter((image) => !image.item.src && image.rid).length;
  if (missing) count(ctx, 'image', missing);

  return {
    page: {
      width: section.width > 0 ? section.width : 11906 / 15, height: section.height > 0 ? section.height : 16838 / 15,
      margin: section.margin,
    },
    tab, blocks, truncated: ctx.truncated, omitted: ctx.omitted,
    stats: {blocks: ctx.blocks, images: ctx.images.length, imagesShown: shown},
  };
}
