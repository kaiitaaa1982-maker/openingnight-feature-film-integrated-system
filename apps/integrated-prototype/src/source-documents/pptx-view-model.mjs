// 見る画面で PowerPoint（pptx・pptm）を読むだけで見せるための読み。DOM・React・受け口・DB・時刻には触れない。
// 計画は会社ルートの plans/2026-11-22-source-viewer.md の手順6b。Word・Excel と同じく、開いたときにだけ読み込む束（PptxView.jsx）から使う。
// - 読んだ結果は素の値の木（スライド・図形・段落・文字）にする。HTML の文字列は作らない。原本の文字はすべて文字のまま持つ
// - 位置と大きさは px（EMU ÷ 9525）。グループの中の図形は座標を変換して、スライドの上の絶対位置にする
// - プレースホルダーは、スライド → レイアウト → マスターの順に同じ idx か種類の物を探し、位置・大きさ・文字の書式・余白を引く
// - 画像は pptx の中（ppt/media/）に埋め込まれた png・jpeg・gif・webp・bmp だけを、頭のバイトで種類を確かめて data: の URL にする。
//   外を指す関連（TargetMode="External"・r:link）・SVG・EMF・WMF・TIFF・動画・音声は URL を持たない枠だけにする
// - ハイパーリンクの先・OLE・マクロ（vbaProject.bin）・埋め込みのフォント・ノート・コメントは読まない（展開もしない）
// - 文字の色は持たない。図形の塗りは「塗りあり」の印だけ（画面は灰の面）、線は太さ・線の種類・濃淡（黒か灰）と矢印だけ。スライドの背景は持たない（白）
// - <!DOCTYPE・<!ENTITY を含む XML は読まない。ファイル・展開した XML・スライド数・図形の数・画像・入れ子に上限があり、
//   超えた所で切って「続きはアプリで」の印を立てる（壊れた入力と、展開すると大きすぎる部品は決まった code で断る）
// - グラフ・SmartArt・数式・動画・音声・埋め込み・ノート・コメント・アニメーション・3D・複雑な図形は出さず（同じ大きさの枠か近い形）、種類ごとの数を返す
import {unzipSync, strFromU8} from 'fflate';
import {XMLParser} from 'fast-xml-parser';

const MB = 1024 * 1024;
// 数は測って決めた（PR 本文と test/pptx-view-model.test.mjs に測り方を書く）
export const PPTX_VIEW_LIMITS = Object.freeze({
  maxBytes: 50 * MB, // 見る画面の共通の上限（VIEWER_MAX_BYTES）と同じ
  maxPartXml: 16 * MB, // 展開したスライド・レイアウト・マスター・テーマ・関連の XML 1つ
  maxTotalXml: 20 * MB, // 展開して読む XML の合計（超えたスライドから先は読まない）
  maxSlides: 500,
  maxSlideShapes: 2000, // 1枚のスライドに描く図形（マスター・レイアウトから受け継ぐ物と、表のセルも数える）
  maxShapes: 20000, // 全部のスライドの図形の合計（超えたスライドから先は読まない）
  maxDepth: 256, // XML の入れ子の深さ
  maxGroupNest: 16, // グループの入れ子
  maxImages: 300,
  maxImageBytes: 16 * MB, // 画像1枚（展開後）
  maxImagesBytes: 40 * MB, // 画像の合計（展開後）
});

// 読めないときの誤り。code: size・broken・encrypted・missing・xml・doctype・unzipped・deep
export class PptxViewError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PptxViewError';
    this.code = code;
  }
}
const fail = (code, message) => { throw new PptxViewError(code, message); };
const MESSAGES = {
  broken: 'PowerPoint のファイルとして読めませんでした',
  encrypted: '暗号つきか古い形式の PowerPoint なので画面の中では開きません',
  missing: 'スライドの元（ppt/presentation.xml）が見つかりません',
  xml: 'スライドの XML が壊れています',
  doctype: '外部定義（DOCTYPE・ENTITY）を含む PowerPoint は画面の中では開きません',
  unzipped: '展開すると大きすぎるので画面の中では開きません',
  deep: '入れ子が深すぎるので画面の中では開きません',
};

// 出していないものの種類（並びは画面の札の並び）
export const PPTX_OMITTED = Object.freeze([
  ['chart', 'グラフ'], ['smartart', 'SmartArt'], ['math', '数式'], ['video', '動画'], ['audio', '音声'], ['object', '埋め込み'],
  ['image', '画像'], ['custom', '複雑な図形'], ['threeD', '3D'], ['ink', '手書き'], ['notes', 'ノート'], ['comment', 'コメント'],
  ['animation', 'アニメーション'], ['nest', '深い入れ子'], ['broken', '読めない部分'],
]);
// {chart: 2, notes: 1} → 'グラフ 2・ノート 1'（無ければ空の文字）
export function omittedLine(omitted) {
  return PPTX_OMITTED.filter(([kind]) => omitted?.[kind] > 0).map(([kind, label]) => `${label} ${Number(omitted[kind]).toLocaleString('ja-JP')}`).join('・');
}

/* ---------- XML ---------- */

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '', preserveOrder: true, removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false,
  trimValues: false, processEntities: true, htmlEntities: true, ignoreDeclaration: true, ignorePiTags: true,
});
const BLOCKED_XML = /<!DOCTYPE|<!ENTITY/i;
const ATTRS = ':@';
const TEXT = '#text';
const TAG = /<(\/?)([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;

// 入れ子を確かめながら XML を見る（閉じ忘れ・食い違いは xml、深すぎれば deep）
function scanXml(text, maxDepth) {
  const stack = [];
  let pos = 0;
  while (pos < text.length) {
    const lt = text.indexOf('<', pos);
    if (lt < 0) break;
    const next = text.charCodeAt(lt + 1);
    if (next === 33 || next === 63) { // <! と <?
      const [open, close] = text.startsWith('<!--', lt) ? ['<!--', '-->'] : text.startsWith('<![CDATA[', lt) ? ['<![CDATA[', ']]>'] : next === 63 ? ['<?', '?>'] : [null, null];
      const end = open ? text.indexOf(close, lt + open.length) : -1;
      if (end < 0) fail('xml', MESSAGES.xml);
      pos = end + close.length;
      continue;
    }
    TAG.lastIndex = lt;
    const m = TAG.exec(text);
    if (!m) fail('xml', MESSAGES.xml);
    if (m[1]) {
      if (m[4] || stack.pop() !== m[2]) fail('xml', MESSAGES.xml);
    } else if (!m[4]) {
      stack.push(m[2]);
      if (stack.length > maxDepth) fail('deep', MESSAGES.deep);
    }
    pos = TAG.lastIndex;
  }
  if (stack.length) fail('xml', MESSAGES.xml);
}

function parseXml(text, limits) {
  if (BLOCKED_XML.test(text)) fail('doctype', MESSAGES.doctype);
  scanXml(text, limits.maxDepth);
  try {
    return parser.parse(text);
  } catch {
    return fail('xml', MESSAGES.xml);
  }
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
const int = (value, fallback) => {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : fallback;
};
const isOn = (value) => value === '1' || value === 'true' || value === 'on';
const isOff = (value) => value === '0' || value === 'false' || value === 'off';
// 名前の要素が中にあるか（浅く探す。数式の印などに使う）
function contains(node, names, depth = 0) {
  if (depth > 12) return false;
  for (const kid of kidsOf(node)) {
    if (names.has(nameOf(kid))) return true;
    if (contains(kid, names, depth + 1)) return true;
  }
  return false;
}

/* ---------- 大きさ ---------- */

const EMU = 9525; // 1px
const emu = (value) => { const n = Number(value); return Number.isFinite(n) ? n / EMU : undefined; };
const emuSize = (value) => { const n = emu(value); return n !== undefined && n > 0 ? n : 0; };
const round = (n) => Math.round(n * 100) / 100;
const ptPx = (pt) => pt * 4 / 3;
const LINE_NATURAL = 1.2; // PowerPoint の「1行」は文字の大きさのおよそ 1.2 倍

function readXfrm(node) {
  if (!node) return null;
  const off = el(node, 'off');
  const ext = el(node, 'ext');
  if (!off && !ext) return null;
  const chOff = el(node, 'chOff');
  const chExt = el(node, 'chExt');
  return {
    x: emu(attr(off, 'x')) ?? 0, y: emu(attr(off, 'y')) ?? 0, w: emuSize(attr(ext, 'cx')), h: emuSize(attr(ext, 'cy')),
    rot: (int(attr(node, 'rot'), 0) / 60000) % 360, flipH: isOn(attr(node, 'flipH')), flipV: isOn(attr(node, 'flipV')),
    chX: emu(attr(chOff, 'x')) ?? 0, chY: emu(attr(chOff, 'y')) ?? 0, chW: emuSize(attr(chExt, 'cx')), chH: emuSize(attr(chExt, 'cy')),
  };
}

// グループの子の座標（子の座標系）を、グループの外の座標にする。回転と反転はグループの中心で
function groupMap(g, outer) {
  const sx = g.chW > 0 ? g.w / g.chW : 1;
  const sy = g.chH > 0 ? g.h / g.chH : 1;
  const gcx = g.x + g.w / 2;
  const gcy = g.y + g.h / 2;
  const rad = g.rot * Math.PI / 180;
  return (r) => {
    const w = r.w * sx;
    const h = r.h * sy;
    let cx = g.x + (r.x - g.chX) * sx + w / 2;
    let cy = g.y + (r.y - g.chY) * sy + h / 2;
    let {rot, flipH, flipV} = r;
    if (g.flipH) { cx = 2 * gcx - cx; flipH = !flipH; rot = -rot; }
    if (g.flipV) { cy = 2 * gcy - cy; flipV = !flipV; rot = -rot; }
    if (g.rot) {
      const dx = cx - gcx;
      const dy = cy - gcy;
      cx = gcx + dx * Math.cos(rad) - dy * Math.sin(rad);
      cy = gcy + dx * Math.sin(rad) + dy * Math.cos(rad);
      rot += g.rot;
    }
    return outer({x: cx - w / 2, y: cy - h / 2, w, h, rot: ((rot % 360) + 360) % 360, flipH, flipV});
  };
}
const identity = (r) => r;
const placed = (r) => ({x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h), rot: round(r.rot), flipH: r.flipH, flipV: r.flipV});

/* ---------- 色（濃淡だけ） ---------- */

function lightness(hex) {
  const m = String(hex ?? '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return null;
  return 299 * parseInt(m[1], 16) + 587 * parseInt(m[2], 16) + 114 * parseInt(m[3], 16);
}
const FULL = 255000;
const WHITE = 242250; // これより明るい塗り・線は白い紙の上で見えないので描かない
const PALE = 153000; // これより明るい線は灰
const SCHEME_ALIAS = Object.freeze({bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2'});

// 色の要素（solidFill・fillRef・lnRef など）の明るさ（0〜255000）。分からない色は null
function colorLight(holder, theme) {
  for (const kid of kidsOf(holder)) {
    const name = nameOf(kid);
    let light = null;
    if (name === 'srgbClr') light = lightness(val(kid));
    else if (name === 'schemeClr') { const key = SCHEME_ALIAS[val(kid)] || val(kid); light = key === 'phClr' ? null : lightness(theme.colors[key]); }
    else if (name === 'sysClr') light = lightness(attr(kid, 'lastClr')) ?? (val(kid) === 'window' ? FULL : 0);
    else if (name === 'prstClr') light = val(kid) === 'white' ? FULL : val(kid) === 'black' ? 0 : null;
    else if (name === 'scrgbClr') {
      const c = (key) => Math.max(0, Math.min(255, int(attr(kid, key), 0) / 100000 * 255));
      light = 299 * c('r') + 587 * c('g') + 114 * c('b');
    } else continue;
    if (light === null) return null;
    for (const mod of kidsOf(kid)) {
      const v = int(val(mod), 100000) / 100000;
      switch (nameOf(mod)) {
        case 'lumMod': light *= v; break;
        case 'lumOff': light += v * FULL; break;
        case 'shade': light *= v; break;
        case 'tint': light += (FULL - light) * (1 - v); break;
        default: break;
      }
    }
    return Math.max(0, Math.min(FULL, light));
  }
  return null;
}
const visibleFill = (light) => light === null || light < WHITE;

// 塗り（true・false）。spPr に指定が無ければ undefined（プレースホルダーの元か p:style を見る）
function ownFill(spPr, theme, groupFill) {
  for (const kid of kidsOf(spPr)) {
    switch (nameOf(kid)) {
      case 'noFill': return false;
      case 'solidFill': return visibleFill(colorLight(kid, theme));
      case 'gradFill': case 'pattFill': case 'blipFill': return true;
      case 'grpFill': return Boolean(groupFill);
      default: break;
    }
  }
  return undefined;
}
const refFill = (style, theme) => {
  const ref = el(style, 'fillRef');
  return ref && int(attr(ref, 'idx'), 0) > 0 ? visibleFill(colorLight(ref, theme)) : false;
};

const DASH = Object.freeze({dash: 'dash', lgDash: 'dash', sysDash: 'dash', dashDot: 'dash', lgDashDot: 'dash', lgDashDotDot: 'dash', sysDashDot: 'dash', sysDashDotDot: 'dash', dot: 'dot', sysDot: 'dot'});
// 線（{w, tone, dash, head, tail}）。描かない線は null。spPr に指定が無ければ undefined
function ownLine(spPr, theme) {
  const ln = el(spPr, 'ln');
  if (!ln) return undefined;
  let present;
  let light = null;
  for (const kid of kidsOf(ln)) {
    const name = nameOf(kid);
    if (name === 'noFill') return null;
    if (name === 'solidFill') { present = true; light = colorLight(kid, theme); }
    else if (name === 'gradFill' || name === 'pattFill') present = true;
  }
  return {present, light, ln};
}
function lineOf(layers, style, theme) {
  let found;
  let ln = null;
  for (const spPr of layers) {
    const own = ownLine(spPr, theme);
    if (own === null) return null;
    if (own && !ln) ln = own.ln;
    if (own?.present) { found = own; break; }
  }
  let light = found?.light ?? null;
  if (!found) {
    const ref = el(style, 'lnRef');
    if (!(ref && int(attr(ref, 'idx'), 0) > 0)) return null;
    light = colorLight(ref, theme);
  }
  if (light !== null && light >= WHITE) return null;
  const width = emu(attr(ln, 'w'));
  const end = (name) => { const type = attr(el(ln, name), 'type'); return type && type !== 'none' ? 'arrow' : null; };
  return {
    w: width > 0 ? Math.max(0.5, round(width)) : 1, tone: light !== null && light >= PALE ? 'rule' : 'ink',
    dash: DASH[val(el(ln, 'prstDash'))] || 'solid', head: end('headEnd'), tail: end('tailEnd'),
  };
}

/* ---------- 図形の形 ---------- */

// 描ける形（prstGeom の名前 → 描き方）。ほかの形は外枠の四角で近似し、「複雑な図形」に数える
const GEOM_ALIAS = Object.freeze({
  flowChartProcess: 'rect', flowChartAlternateProcess: 'roundRect', flowChartDecision: 'diamond', flowChartConnector: 'ellipse',
  flowChartTerminator: 'stadium', straightConnector1: 'line', rect: 'rect', roundRect: 'roundRect', ellipse: 'ellipse', line: 'line',
  triangle: 'triangle', rtTriangle: 'rtTriangle', diamond: 'diamond', parallelogram: 'parallelogram', trapezoid: 'trapezoid',
  pentagon: 'pentagon', hexagon: 'hexagon', octagon: 'octagon', homePlate: 'homePlate', chevron: 'chevron',
  rightArrow: 'rightArrow', leftArrow: 'leftArrow', upArrow: 'upArrow', downArrow: 'downArrow', leftRightArrow: 'leftRightArrow', upDownArrow: 'upDownArrow',
  bentConnector2: 'bentConnector2', bentConnector3: 'bentConnector3', curvedConnector3: 'curvedConnector3',
});
const LINE_GEOMS = new Set(['line', 'bentConnector2', 'bentConnector3', 'curvedConnector3']);
const ADJ_DEFAULT = Object.freeze({
  roundRect: [16667], triangle: [50000], parallelogram: [25000], trapezoid: [25000], hexagon: [25000], octagon: [29289], homePlate: [50000],
  chevron: [50000], rightArrow: [50000, 50000], leftArrow: [50000, 50000], upArrow: [50000, 50000], downArrow: [50000, 50000],
  leftRightArrow: [50000, 50000], upDownArrow: [50000, 50000], bentConnector3: [50000], curvedConnector3: [50000],
});
function readAdj(prstGeom) {
  const out = [];
  for (const gd of els(el(prstGeom, 'avLst'), 'gd')) {
    const m = String(attr(gd, 'fmla') ?? '').match(/^val\s+(-?\d+)$/);
    const at = int(String(attr(gd, 'name') ?? '').replace(/^adj/, '') || '1', 1) - 1;
    if (m && at >= 0 && at < 8) out[at] = Number(m[1]);
  }
  return out;
}

const f2 = (n) => String(round(n));
const pts = (list) => `M${list.map(([x, y]) => `${f2(x)},${f2(y)}`).join(' L')} Z`;
// 矢印（右向きの形を作って、向きに合わせて座標を入れ替える）
function arrowPath(w, h, adj, dir) {
  const vertical = dir === 'up' || dir === 'down' || dir === 'upDown';
  const len = vertical ? h : w;
  const thick = vertical ? w : h;
  const shaft = thick * Math.min(100000, Math.max(0, adj[0])) / 100000;
  const head = Math.min(len / (dir === 'leftRight' || dir === 'upDown' ? 2 : 1), Math.min(w, h) * Math.max(0, adj[1]) / 100000);
  const y1 = (thick - shaft) / 2;
  const y2 = y1 + shaft;
  let list;
  if (dir === 'leftRight' || dir === 'upDown') {
    list = [[0, thick / 2], [head, 0], [head, y1], [len - head, y1], [len - head, 0], [len, thick / 2], [len - head, thick], [len - head, y2], [head, y2], [head, thick]];
  } else {
    list = [[0, y1], [len - head, y1], [len - head, 0], [len, thick / 2], [len - head, thick], [len - head, y2], [0, y2]];
    if (dir === 'left' || dir === 'up') list = list.map(([x, y]) => [len - x, y]);
  }
  return pts(vertical ? list.map(([x, y]) => [y, x]) : list);
}

// 形の線の道（SVG の path の d）。線の形は端の位置と向き（矢印の先を描くため）も返す。w・h はスライドの px
export function geometryPath(name, w, h, adjIn = []) {
  const adj = (ADJ_DEFAULT[name] || []).map((d, i) => adjIn[i] ?? d);
  const m = Math.min(w, h);
  switch (name) {
    case 'roundRect': case 'stadium': {
      const r = name === 'stadium' ? m / 2 : Math.min(m / 2, m * Math.max(0, adj[0]) / 100000);
      if (!(r > 0)) return {d: pts([[0, 0], [w, 0], [w, h], [0, h]])};
      return {d: `M${f2(r)},0 H${f2(w - r)} A${f2(r)},${f2(r)} 0 0 1 ${f2(w)},${f2(r)} V${f2(h - r)} A${f2(r)},${f2(r)} 0 0 1 ${f2(w - r)},${f2(h)} H${f2(r)} A${f2(r)},${f2(r)} 0 0 1 0,${f2(h - r)} V${f2(r)} A${f2(r)},${f2(r)} 0 0 1 ${f2(r)},0 Z`};
    }
    case 'ellipse': return {d: `M0,${f2(h / 2)} A${f2(w / 2)},${f2(h / 2)} 0 1 0 ${f2(w)},${f2(h / 2)} A${f2(w / 2)},${f2(h / 2)} 0 1 0 0,${f2(h / 2)} Z`};
    case 'triangle': return {d: pts([[w * adj[0] / 100000, 0], [w, h], [0, h]])};
    case 'rtTriangle': return {d: pts([[0, 0], [w, h], [0, h]])};
    case 'diamond': return {d: pts([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]])};
    case 'parallelogram': { const o = m * adj[0] / 100000; return {d: pts([[o, 0], [w, 0], [w - o, h], [0, h]])}; }
    case 'trapezoid': { const o = m * adj[0] / 100000; return {d: pts([[0, h], [o, 0], [w - o, 0], [w, h]])}; }
    case 'pentagon': return {d: pts([[w / 2, 0], [w, h * 0.382], [w * 0.809, h], [w * 0.191, h], [0, h * 0.382]])};
    case 'hexagon': { const o = m * adj[0] / 100000; return {d: pts([[o, 0], [w - o, 0], [w, h / 2], [w - o, h], [o, h], [0, h / 2]])}; }
    case 'octagon': { const o = m * adj[0] / 100000; return {d: pts([[o, 0], [w - o, 0], [w, o], [w, h - o], [w - o, h], [o, h], [0, h - o], [0, o]])}; }
    case 'homePlate': { const x = w - m * adj[0] / 100000; return {d: pts([[0, 0], [x, 0], [w, h / 2], [x, h], [0, h]])}; }
    case 'chevron': { const o = m * adj[0] / 100000; return {d: pts([[0, 0], [w - o, 0], [w, h / 2], [w - o, h], [0, h], [o, h / 2]])}; }
    case 'rightArrow': return {d: arrowPath(w, h, adj, 'right')};
    case 'leftArrow': return {d: arrowPath(w, h, adj, 'left')};
    case 'upArrow': return {d: arrowPath(w, h, adj, 'up')};
    case 'downArrow': return {d: arrowPath(w, h, adj, 'down')};
    case 'leftRightArrow': return {d: arrowPath(w, h, adj, 'leftRight')};
    case 'upDownArrow': return {d: arrowPath(w, h, adj, 'upDown')};
    case 'line': {
      const len = Math.hypot(w, h) || 1;
      return {d: `M0,0 L${f2(w)},${f2(h)}`, open: true, start: [0, 0, -w / len, -h / len], end: [w, h, w / len, h / len]};
    }
    case 'bentConnector2': return {d: `M0,0 L${f2(w)},0 L${f2(w)},${f2(h)}`, open: true, start: [0, 0, -1, 0], end: [w, h, 0, 1]};
    case 'bentConnector3': {
      const x = w * adj[0] / 100000;
      return {d: `M0,0 L${f2(x)},0 L${f2(x)},${f2(h)} L${f2(w)},${f2(h)}`, open: true, start: [0, 0, -1, 0], end: [w, h, 1, 0]};
    }
    case 'curvedConnector3': {
      const x = w * adj[0] / 100000;
      return {d: `M0,0 C${f2(x)},0 ${f2(x)},${f2(h)} ${f2(w)},${f2(h)}`, open: true, start: [0, 0, -1, 0], end: [w, h, 1, 0]};
    }
    default: return {d: pts([[0, 0], [w, 0], [w, h], [0, h]])};
  }
}

// 矢印の先（三角）の道。端の位置と外向きの向き
export function arrowHeadPath([x, y, dx, dy], lineWidth) {
  const size = Math.max(6, lineWidth * 3);
  const bx = x - dx * size;
  const by = y - dy * size;
  const nx = -dy * size / 2;
  const ny = dx * size / 2;
  return pts([[x, y], [bx + nx, by + ny], [bx - nx, by - ny]]);
}

/* ---------- 文字の書式 ---------- */

const SERIF_NAME = /明朝|mincho|serif/i;
const isSerifName = (name) => Boolean(name) && SERIF_NAME.test(name) && !/sans/i.test(name);
const SYMBOL_FONT = /symbol|wingdings|webdings/i;
// 記号のフォント（Symbol・Wingdings）の私用領域の文字を、近い文字に置き換える。知らない文字は「•」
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
    out += SYMBOLS[low] ?? (code < 0x80 && code >= 0x20 && !/wingdings|webdings/i.test(font) ? ch : '•');
  }
  return out;
}

// テーマのフォント（+mj-lt・+mn-ea など）をテーマの名前に置き換える
function fontName(name, theme) {
  const m = String(name ?? '').match(/^\+(mj|mn)-(lt|ea|cs)$/);
  if (!m) return name || undefined;
  const fonts = m[1] === 'mj' ? theme.major : theme.minor;
  return m[2] === 'lt' ? fonts.latin : m[2] === 'ea' ? fonts.ea : undefined;
}

function readRPr(node) {
  if (!node) return null;
  const out = {};
  const a = (key) => attr(node, key);
  const sz = int(a('sz'), 0);
  if (sz > 0) out.sz = sz;
  if (a('b') !== undefined) out.b = isOn(a('b'));
  if (a('i') !== undefined) out.i = isOn(a('i'));
  if (a('u') !== undefined) out.u = a('u') === 'none' ? 0 : /^dbl/.test(a('u')) ? 2 : 1;
  if (a('strike') !== undefined) out.strike = a('strike') === 'dblStrike' ? 2 : a('strike') === 'sngStrike' ? 1 : 0;
  if (a('baseline') !== undefined) { const b = int(a('baseline'), 0); out.va = b > 0 ? 'sup' : b < 0 ? 'sub' : ''; }
  if (a('cap') !== undefined) out.caps = a('cap') === 'all' ? 'all' : a('cap') === 'small' ? 'small' : '';
  for (const kid of kidsOf(node)) {
    const name = nameOf(kid);
    if (name === 'latin' || name === 'ea' || name === 'sym') { const face = attr(kid, 'typeface'); if (face) out[name] = String(face); }
  }
  return out;
}
const mergeRPr = (...layers) => Object.assign({}, ...layers.filter(Boolean).map((l) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined))));

// 文字の書式（画面の札の元）。同じ書式は同じ物を返す（隣の文字をつなげるときに比べる）
const formats = new Map();
function formatOf(r, theme, scale) {
  const ea = fontName(r.ea, theme);
  const latin = fontName(r.latin, theme);
  const f = {
    size: round(ptPx((r.sz || 1800) / 100) * scale), b: Boolean(r.b), i: Boolean(r.i), u: r.u || 0, s: r.strike || 0, va: r.va || '',
    serif: isSerifName(ea) || (!ea && isSerifName(latin)), caps: r.caps || '',
  };
  const key = `${f.size}|${+f.b}${+f.i}${f.u}${f.s}${f.va}|${+f.serif}${f.caps}`;
  let shared = formats.get(key);
  if (!shared) {
    shared = Object.freeze(f);
    if (formats.size < 4096) formats.set(key, shared);
  }
  return shared;
}

/* ---------- 段落の書式（段ごと） ---------- */

const ALIGN = Object.freeze({l: 'left', ctr: 'center', r: 'right', just: 'justify', justLow: 'justify', dist: 'distribute', thaiDist: 'distribute'});

function readSpacing(node) {
  const pct = el(node, 'spcPct');
  if (pct) return {pct: int(val(pct), 100000) / 100000};
  const points = el(node, 'spcPts');
  if (points) return {px: ptPx(int(val(points), 0) / 100)};
  return undefined;
}

function readPPr(node) {
  if (!node) return null;
  const out = {};
  const a = (key) => attr(node, key);
  if (ALIGN[a('algn')]) out.align = ALIGN[a('algn')];
  if (a('marL') !== undefined) out.marL = emu(a('marL'));
  if (a('indent') !== undefined) out.indent = emu(a('indent'));
  for (const kid of kidsOf(node)) {
    switch (nameOf(kid)) {
      case 'lnSpc': out.line = readSpacing(kid); break;
      case 'spcBef': out.before = readSpacing(kid); break;
      case 'spcAft': out.after = readSpacing(kid); break;
      case 'buNone': out.bullet = {none: true}; break;
      case 'buChar': out.bullet = {char: String(attr(kid, 'char') ?? '•')}; break;
      case 'buAutoNum': out.bullet = {auto: String(attr(kid, 'type') ?? 'arabicPeriod'), start: int(attr(kid, 'startAt'), 1)}; break;
      case 'buBlip': out.bullet = {char: '•'}; break;
      case 'buFont': out.buFont = attr(kid, 'typeface'); break;
      case 'buSzPct': out.buSize = int(val(kid), 100000) / 100000; break;
      case 'defRPr': out.rPr = readRPr(kid); break;
      default: break;
    }
  }
  return out;
}
function mergePPr(...layers) {
  const out = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, value] of Object.entries(layer)) {
      if (value === undefined) continue;
      out[key] = key === 'rPr' ? mergeRPr(out.rPr, value) : value;
    }
  }
  return out;
}
// 段の書式の並び（lvl1pPr〜lvl9pPr）。defPPr は全部の段の下に敷く
function readList(node) {
  if (!node) return null;
  const base = readPPr(el(node, 'defPPr'));
  const out = [];
  for (let i = 0; i < 9; i += 1) out.push(mergePPr(base, readPPr(el(node, `lvl${i + 1}pPr`))));
  return out;
}

/* ---------- 番号 ---------- */

const roman = (n) => {
  if (n <= 0 || n >= 4000) return String(n);
  let out = '';
  let rest = n;
  for (const [value, mark] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) {
    while (rest >= value) { out += mark; rest -= value; }
  }
  return out;
};
const letters = (n) => {
  if (n <= 0) return String(n);
  const index = (n - 1) % 26;
  return String.fromCharCode(97 + index).repeat((n - 1 - index) / 26 + 1);
};
const circled = (n) => (n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : String(n));
const fullWidth = (text) => text.replace(/[0-9]/g, (d) => String.fromCharCode(0xFF10 + Number(d)));
const KANJI = '〇一二三四五六七八九';
// 自動の番号（buAutoNum の type）を文字にする。知らない種類は 1. の形
export function autoNumberText(n, type) {
  const t = String(type ?? '');
  let core = String(n);
  if (/^romanUc/.test(t)) core = roman(n);
  else if (/^romanLc/.test(t)) core = roman(n).toLowerCase();
  else if (/^alphaUc/.test(t)) core = letters(n).toUpperCase();
  else if (/^alphaLc/.test(t)) core = letters(n);
  else if (/^circleNum/.test(t)) return circled(n);
  else if (/^ea1Jpn|^ea1Chs|^ea1Cht/.test(t)) core = fullWidth(String(n));
  else if (/^ea1JpnKor|Kanji|^ea1ChsPlain/.test(t)) core = String(n).replace(/[0-9]/g, (d) => KANJI[Number(d)]);
  if (/DbPeriod$/.test(t)) return `${core}．`;
  if (/Period$/.test(t)) return `${core}.`;
  if (/ParenBoth$/.test(t)) return `(${core})`;
  if (/ParenR$/.test(t)) return `${core})`;
  if (/Minus$/.test(t)) return `- ${core} -`;
  if (/Plain$|DbPlain$/.test(t)) return core;
  return `${core}.`;
}

/* ---------- 文字の枠 ---------- */

const ANCHOR = Object.freeze({t: 'top', ctr: 'middle', b: 'bottom', just: 'middle', dist: 'middle'});
const VERT = Object.freeze({eaVert: 'ea', mongolianVert: 'ea', vert: 'rot', vert270: 'rot270', wordArtVert: 'stack', wordArtVertRtl: 'stack'});
const INSET = Object.freeze({lIns: 91440, tIns: 45720, rIns: 91440, bIns: 45720});

// bodyPr を重ねる（後ろが勝つ）。自動縮小は最後に指定のあった物
function readBodyPr(layers) {
  const out = {};
  let fit = null;
  for (const node of layers) {
    if (!node) continue;
    for (const key of ['anchor', 'vert', 'wrap', 'lIns', 'tIns', 'rIns', 'bIns']) if (attr(node, key) !== undefined) out[key] = attr(node, key);
    for (const kid of kidsOf(node)) {
      const name = nameOf(kid);
      if (name === 'normAutofit') fit = {scale: int(attr(kid, 'fontScale'), 100000) / 100000, reduce: int(attr(kid, 'lnSpcReduction'), 0) / 100000};
      else if (name === 'noAutofit' || name === 'spAutoFit') fit = null;
    }
  }
  const inset = (key) => { const n = emu(out[key] ?? INSET[key]); return n >= 0 ? round(n) : round(INSET[key] / EMU); };
  return {
    anchor: ANCHOR[out.anchor] || 'top', vert: VERT[out.vert] || null, wrap: out.wrap !== 'none',
    pad: {top: inset('tIns'), right: inset('rIns'), bottom: inset('bIns'), left: inset('lIns')},
    scale: fit ? Math.min(1, Math.max(0.1, fit.scale)) : 1, reduce: fit ? Math.min(0.9, Math.max(0, fit.reduce)) : 0,
  };
}

function pushText(runs, text, f) {
  if (!text) return;
  const last = runs.at(-1);
  if (last && last.f === f) last.text += text;
  else runs.push({text, f});
}

// 文字の枠（txBody）。lists は受け継ぐ段の書式（下から順）、bodies は受け継ぐ bodyPr（下から順）。extra は表の見出しの太字など
function readTextBody(txBody, scope, lists, bodies, extra = null) {
  if (!txBody) return null;
  const theme = scope.theme;
  const body = readBodyPr([...bodies, el(txBody, 'bodyPr')]);
  const all = [...lists, readList(el(txBody, 'lstStyle'))];
  const counts = [];
  const paragraphs = [];
  let any = false;
  for (const p of els(txBody, 'p')) {
    const pPrNode = el(p, 'pPr');
    const level = Math.min(8, Math.max(0, int(attr(pPrNode, 'lvl'), 0)));
    const pPr = mergePPr(...all.map((list) => list?.[level]), readPPr(pPrNode));
    const base = mergeRPr(pPr.rPr, extra);
    const runs = [];
    let maxSize = 0;
    for (const kid of kidsOf(p)) {
      const name = nameOf(kid);
      if (name !== 'r' && name !== 'fld' && name !== 'br') continue;
      const r = mergeRPr(base, readRPr(el(kid, 'rPr')));
      const f = formatOf(r, theme, body.scale);
      if (name === 'br') { pushText(runs, '\n', f); continue; }
      const text = symbolText(textIn(el(kid, 't')), r.sym || r.latin);
      if (!text) continue;
      pushText(runs, text, f);
      maxSize = Math.max(maxSize, f.size);
    }
    const endFormat = formatOf(mergeRPr(base, readRPr(el(p, 'endParaRPr'))), theme, body.scale);
    const size = maxSize || endFormat.size;
    const hasText = runs.some((run) => run.text.trim() !== '');
    if (hasText) any = true;
    // 番号は段ごとに数える。番号の無い段落が来たら、その段と下の段は振り直す
    let bullet = null;
    const bu = pPr.bullet;
    if (bu?.auto && hasText) {
      counts[level] = counts[level] === undefined ? bu.start : counts[level] + 1;
      bullet = autoNumberText(counts[level], bu.auto);
    } else {
      counts[level] = undefined;
      if (bu?.char && hasText) bullet = symbolText(bu.char, pPr.buFont) || '•';
    }
    counts.length = level + 1;
    const spacing = (s) => (!s ? 0 : s.px !== undefined ? round(s.px * body.scale) : round(s.pct * size * LINE_NATURAL));
    const line = pPr.line?.px !== undefined ? {px: round(pPr.line.px * body.scale)} : {mult: round(LINE_NATURAL * (pPr.line?.pct ?? 1) * (1 - body.reduce))};
    // 箇条書きの札は最初の文字の書式（buSzPct があれば大きさだけ掛ける。太字・斜体・下線は付けない）
    const first = runs[0]?.f || endFormat;
    const buSize = pPr.buSize > 0 ? Math.min(4, pPr.buSize) : 1;
    const bulletFormat = bullet ? formatOf({sz: Math.round(first.size / body.scale * 0.75 * 100 * buSize), latin: first.serif ? 'serif' : undefined}, theme, body.scale) : null;
    paragraphs.push({
      align: pPr.align || 'left', level, marL: round(pPr.marL ?? 0), indent: round(pPr.indent ?? 0),
      before: spacing(pPr.before), after: spacing(pPr.after), line, size,
      bullet: bullet ? {text: bullet, f: bulletFormat} : null,
      runs,
    });
  }
  if (!any) return null;
  return {...body, paragraphs};
}

/* ---------- 入れ物 ---------- */

// 関連の先（パッケージの中の道）。外を指すもの・パッケージの外へ出るもの・道でないものは null
function resolvePart(rel, baseDir) {
  if (!rel || rel.external) return null;
  const target = String(rel.target ?? '').replace(/\\/g, '/');
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) return null;
  const parts = (target.startsWith('/') ? target.slice(1) : baseDir + target).split('/');
  const out = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') { if (!out.length) return null; out.pop(); } else out.push(part);
  }
  return out.join('/') || null;
}
const dirOf = (path) => path.slice(0, path.lastIndexOf('/') + 1);
const relsPathOf = (path) => `${dirOf(path)}_rels/${path.slice(dirOf(path).length)}.rels`;
function readRels(tree) {
  const rels = new Map();
  for (const rel of els(rootOf(tree, 'Relationships'), 'Relationship')) {
    rels.set(String(attr(rel, 'Id')), {type: String(attr(rel, 'Type') ?? ''), target: attr(rel, 'Target'), external: attr(rel, 'TargetMode') === 'External'});
  }
  return rels;
}
const REL_TYPE = (type) => new RegExp(`/${type}$`);
const relOf = (rels, type) => [...(rels?.values() || [])].find((rel) => REL_TYPE(type).test(rel.type)) || null;

// スライドの並び（presentation.xml の sldIdLst の r:id）。id と r:id は名前空間を外すと同じ名前になるので、元の文字から前置きつきの方を取る
function slideIds(text) {
  const list = text.match(/<(?:[\w.-]+:)?sldIdLst\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?sldIdLst>/);
  if (!list) return [];
  const out = [];
  for (const m of list[1].matchAll(/<(?:[\w.-]+:)?sldId\b([^>]*)>/g)) {
    const rid = m[1].match(/\s[\w.-]+:id\s*=\s*"([^"]*)"/);
    if (rid) out.push(rid[1]);
  }
  return out;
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

/* ---------- 図形 ---------- */

const count = (ctx, kind, n = 1) => { ctx.omitted[kind] = (ctx.omitted[kind] || 0) + n; };

// プレースホルダーの種類の組（題名・本文・そのほか）
const phGroup = (type) => (type === 'title' || type === 'ctrTitle' ? 'title' : !type || type === 'body' || type === 'subTitle' || type === 'obj' ? 'body' : type);
const textClass = (type) => (type === 'title' || type === 'ctrTitle' ? 'title' : ['dt', 'ftr', 'sldNum', 'hdr'].includes(type) ? 'other' : 'body');

function phOf(nv) {
  const ph = el(el(nv, 'nvPr'), 'ph');
  if (!ph) return null;
  return {type: attr(ph, 'type') ? String(attr(ph, 'type')) : undefined, idx: attr(ph, 'idx') !== undefined ? String(attr(ph, 'idx')) : undefined};
}
// レイアウト・マスターの中のプレースホルダー（位置・spPr・bodyPr・lstStyle）を集める
function collectPlaceholders(spTree) {
  const out = [];
  for (const node of kidsOf(spTree)) {
    const nv = el(node, 'nvSpPr') || el(node, 'nvPicPr') || el(node, 'nvGraphicFramePr');
    const ph = nv && phOf(nv);
    if (!ph) continue;
    const spPr = el(node, 'spPr');
    const txBody = el(node, 'txBody');
    out.push({...ph, spPr, xfrm: el(spPr, 'xfrm') || el(node, 'xfrm'), bodyPr: el(txBody, 'bodyPr'), list: readList(el(txBody, 'lstStyle'))});
  }
  return out;
}
// レイアウトでは idx が同じ物、無ければ同じ種類の物（idx を持たない題名などは、題名と中央の題名を同じ組として探す）。
// マスターには題名・本文・日付・フッター・番号が1つずつなので、種類の組で探す
function findPh(part, ph, byIdx) {
  if (!part || !ph) return null;
  if (byIdx && ph.idx !== undefined) {
    const hit = part.phs.find((x) => x.idx === ph.idx);
    if (hit) return hit;
    return ph.type ? part.phs.find((x) => x.type === ph.type) || null : null;
  }
  return part.phs.find((x) => x.type === ph.type) || part.phs.find((x) => phGroup(x.type) === phGroup(ph.type)) || null;
}

// 図形1つの読み（scope: {ctx, theme, rels, slide（スライドの上か）, layout, master, lists（プレースホルダーでない文字の書式）}）
function inheritOf(scope, ph) {
  if (!ph) return {layoutPh: null, masterPh: null};
  const layoutPh = findPh(scope.layout, ph, true);
  const masterPh = findPh(scope.master, layoutPh ? {type: layoutPh.type ?? ph.type} : ph, false);
  return {layoutPh, masterPh};
}

// rough: グラフ・SmartArt・複雑な図形（PowerPoint と形が大きく違って出る物）。スライドの側の図形だけ、面積を数える（roughShare）
function pushShape(out, scope, item, rough = false) {
  if (out.items.length >= scope.ctx.limits.maxSlideShapes) { out.truncated = true; return false; }
  out.items.push(item);
  if (scope.slide) {
    const area = Math.abs(item.w * item.h) || 0;
    out.area += area;
    if (rough) out.rough += area;
  }
  return true;
}

function readSp(node, scope, map, out, groupFill, connector) {
  const {ctx, theme} = scope;
  const nv = el(node, connector ? 'nvCxnSpPr' : 'nvSpPr');
  const ph = phOf(nv);
  if (ph && !scope.slide) return; // レイアウト・マスターのプレースホルダーは描かない（スライドの側が受け継ぐ）
  const {layoutPh, masterPh} = inheritOf(scope, ph);
  const spPr = el(node, 'spPr');
  const xfrm = readXfrm(el(spPr, 'xfrm')) || readXfrm(layoutPh?.xfrm) || readXfrm(masterPh?.xfrm);
  if (!xfrm) return;
  const box = placed(map(xfrm));
  const layers = [spPr, layoutPh?.spPr, masterPh?.spPr].filter(Boolean);
  const geomNode = layers.map((x) => el(x, 'prstGeom')).find(Boolean);
  let geom = 'rect';
  let adj = [];
  let rough = false;
  if (geomNode) {
    const name = String(attr(geomNode, 'prst') ?? 'rect');
    if (GEOM_ALIAS[name]) { geom = GEOM_ALIAS[name]; adj = readAdj(geomNode); } else { count(ctx, 'custom'); rough = true; }
  } else if (layers.some((x) => el(x, 'custGeom'))) { count(ctx, 'custom'); rough = true; }
  if (el(spPr, 'scene3d') || el(spPr, 'sp3d')) count(ctx, 'threeD');
  const style = el(node, 'style');
  let fill = false;
  if (!LINE_GEOMS.has(geom)) {
    const own = layers.map((x) => ownFill(x, theme, groupFill)).find((x) => x !== undefined);
    fill = own !== undefined ? own : refFill(style, theme);
  }
  const line = lineOf(layers, style, theme);
  let text = null;
  const txBody = el(node, 'txBody');
  if (txBody) {
    const type = ph ? ph.type ?? layoutPh?.type : null;
    const lists = ph ? [scope.master?.txStyles[textClass(type)], masterPh?.list, layoutPh?.list] : scope.lists;
    text = readTextBody(txBody, scope, lists, ph ? [masterPh?.bodyPr, layoutPh?.bodyPr] : []);
  }
  if (!fill && !line && !text) return;
  pushShape(out, scope, {t: 'shape', ...box, geom, adj, fill, line, text}, rough);
}

function readPic(node, scope, map, out) {
  const {ctx} = scope;
  const nv = el(node, 'nvPicPr');
  const ph = phOf(nv);
  if (ph && !scope.slide) return;
  const {layoutPh, masterPh} = inheritOf(scope, ph);
  const nvPr = el(nv, 'nvPr');
  const xfrm = readXfrm(el(el(node, 'spPr'), 'xfrm')) || readXfrm(layoutPh?.xfrm) || readXfrm(masterPh?.xfrm);
  if (!xfrm) return;
  const box = placed(map(xfrm));
  const alt = String(attr(el(nv, 'cNvPr'), 'descr') ?? '') || '図';
  // 動画・音声は読まない（見本の絵も読まない）。同じ大きさの枠と札だけ
  const media = el(nvPr, 'videoFile') || el(nvPr, 'quickTimeFile') ? 'video'
    : el(nvPr, 'audioFile') || el(nvPr, 'wavAudioFile') || el(nvPr, 'audioCd') ? 'audio'
      : els(el(nvPr, 'extLst'), 'ext').some((ext) => el(ext, 'media')) ? 'video' : null;
  if (media) {
    count(ctx, media);
    pushShape(out, scope, {t: 'pic', ...box, src: null, crop: null, alt, label: media === 'video' ? '動画' : '音声'});
    return;
  }
  const blipFill = el(node, 'blipFill');
  // r:link（外を指す画像）は読まない。r:embed だけ
  const rid = attr(el(blipFill, 'blip'), 'embed');
  const rect = el(blipFill, 'srcRect');
  const cut = (key) => Math.max(-1, Math.min(0.99, int(attr(rect, key), 0) / 100000));
  const crop = rect ? {l: cut('l'), t: cut('t'), r: cut('r'), b: cut('b')} : null;
  const item = {t: 'pic', ...box, src: null, crop: crop && (crop.l || crop.t || crop.r || crop.b) ? crop : null, alt, label: '図'};
  if (!pushShape(out, scope, item)) return;
  if (rid) ctx.images.push({item, rid: String(rid), rels: scope.rels, dir: scope.dir});
  else count(ctx, 'image');
}

const DEFAULT_CELL = Object.freeze({marL: 91440, marR: 91440, marT: 45720, marB: 45720});
function cellBorder(node, theme, fallback) {
  if (!node) return fallback;
  if (el(node, 'noFill')) return null;
  const solid = el(node, 'solidFill');
  if (!solid) return fallback;
  const light = colorLight(solid, theme);
  if (light !== null && light >= WHITE) return null;
  const w = emu(attr(node, 'w'));
  return {w: w > 0 ? Math.max(0.5, round(w)) : 1, tone: light !== null && light >= PALE ? 'rule' : 'ink'};
}

function readTable(tbl, box, scope, out) {
  const {theme} = scope;
  const tblPr = el(tbl, 'tblPr');
  const header = isOn(attr(tblPr, 'firstRow'));
  const cols = els(el(tbl, 'tblGrid'), 'gridCol').map((col) => round(emuSize(attr(col, 'w'))));
  const rows = [];
  // PowerPoint の表はほぼ必ず表のスタイル（色つきの帯と白い罫線）を持つ。色は使わないので、指定の無い罫線は灰の細線、見出しの行は灰の面と太字にする
  const RULE = {w: 1, tone: 'rule'};
  let cells = 0;
  els(tbl, 'tr').forEach((tr, r) => {
    const row = {h: round(emuSize(attr(tr, 'h'))), cells: []};
    for (const tc of els(tr, 'tc')) {
      if (isOn(attr(tc, 'hMerge')) || isOn(attr(tc, 'vMerge'))) continue; // 結合の続きのセル
      if (out.items.length + cells >= scope.ctx.limits.maxSlideShapes) { out.truncated = true; break; }
      cells += 1;
      const tcPr = el(tc, 'tcPr');
      const mar = (key) => round(emuSize(attr(tcPr, key) ?? DEFAULT_CELL[key]));
      const own = ownFill(tcPr, theme, false);
      const head = header && r === 0;
      row.cells.push({
        span: Math.max(1, int(attr(tc, 'gridSpan'), 1)), rowSpan: Math.max(1, int(attr(tc, 'rowSpan'), 1)),
        shade: own !== undefined ? own : head, anchor: ANCHOR[attr(tcPr, 'anchor')] || 'top', vert: VERT[attr(tcPr, 'vert')] || null,
        pad: {top: mar('marT'), right: mar('marR'), bottom: mar('marB'), left: mar('marL')},
        borders: {
          top: cellBorder(el(tcPr, 'lnT'), theme, RULE), right: cellBorder(el(tcPr, 'lnR'), theme, RULE),
          bottom: cellBorder(el(tcPr, 'lnB'), theme, RULE), left: cellBorder(el(tcPr, 'lnL'), theme, RULE),
        },
        text: readTextBody(el(tc, 'txBody'), scope, scope.lists, [], head ? {b: true} : null),
      });
    }
    rows.push(row);
  });
  pushShape(out, scope, {t: 'table', ...box, cols, rows});
}

function readFrame(node, scope, map, out) {
  const {ctx} = scope;
  const ph = phOf(el(node, 'nvGraphicFramePr'));
  if (ph && !scope.slide) return;
  const {layoutPh, masterPh} = inheritOf(scope, ph);
  const xfrm = readXfrm(el(node, 'xfrm')) || readXfrm(layoutPh?.xfrm) || readXfrm(masterPh?.xfrm);
  if (!xfrm) return;
  const box = placed(map(xfrm));
  const data = el(el(node, 'graphic'), 'graphicData');
  const uri = String(attr(data, 'uri') ?? '');
  const tbl = el(data, 'tbl');
  if (tbl) { readTable(tbl, box, scope, out); return; }
  let label = '図';
  let rough = true;
  if (/\/chart$|chartex|\/chart\b/i.test(uri)) { label = 'グラフ'; count(ctx, 'chart'); }
  else if (/diagram/i.test(uri)) { label = 'SmartArt'; count(ctx, 'smartart'); }
  else { label = '埋め込み'; count(ctx, 'object'); rough = false; }
  pushShape(out, scope, {t: 'frame', ...box, label}, rough);
}

const MATH = new Set(['oMath', 'oMathPara', 'm']);
// 図形の並び（spTree・grpSp の中）。並びの順が重なりの順（後ろほど手前）
function walk(nodes, scope, map, out, depth, groupFill) {
  for (const node of nodes) {
    if (out.truncated) return;
    switch (nameOf(node)) {
      case 'sp': readSp(node, scope, map, out, groupFill, false); break;
      case 'cxnSp': readSp(node, scope, map, out, groupFill, true); break;
      case 'pic': readPic(node, scope, map, out); break;
      case 'graphicFrame': readFrame(node, scope, map, out); break;
      case 'grpSp': {
        if (depth + 1 > scope.ctx.limits.maxGroupNest) { count(scope.ctx, 'nest'); break; }
        const grpSpPr = el(node, 'grpSpPr');
        const g = readXfrm(el(grpSpPr, 'xfrm'));
        const fill = ownFill(grpSpPr, scope.theme, groupFill);
        walk(kidsOf(node), scope, g ? groupMap(g, map) : map, out, depth + 1, fill ?? groupFill);
        break;
      }
      case 'AlternateContent': {
        // 新しい形（Choice）は読まず、古い形（Fallback。数式なら絵）を使う。数式は数える
        const choice = el(node, 'Choice');
        if (choice && contains(choice, MATH)) count(scope.ctx, 'math');
        walk(kidsOf(el(node, 'Fallback')), scope, map, out, depth + 1, groupFill);
        break;
      }
      case 'contentPart': count(scope.ctx, 'ink'); break;
      default: break; // nvGrpSpPr・grpSpPr・extLst など
    }
  }
}

/* ---------- 開く ---------- */

// pptx を開いて、描くための木を返す。
// → {size: {width, height}, slides: [{number, hidden, bad, truncated, roughShare, shapes}], truncated, omitted: {種類: 数}, stats: {slides, slidesTotal, shapes, images, imagesShown}}
// 図形: 共通に x・y・w・h（スライドの px）・rot（度）・flipH・flipV
//   {t: 'shape', geom, adj, fill（灰の面か）, line: {w, tone: ink・rule, dash, head, tail}|null, text}
//   {t: 'pic', src（data: の URL か null）, crop: {l, t, r, b}|null, alt, label}・{t: 'frame', label}（グラフ・SmartArt・埋め込み）
//   {t: 'table', cols, rows: [{h, cells: [{span, rowSpan, shade, anchor, vert, pad, borders, text}]}]}
// 文字の枠: {anchor, vert, wrap, pad, scale, reduce, paragraphs: [{align, level, marL, indent, before, after, line: {px}|{mult}, size, bullet: {text, f}|null, runs: [{text, f}]}]}
export function openPptx(input, limits = PPTX_VIEW_LIMITS) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > limits.maxBytes) fail('size', `PowerPoint は ${limits.maxBytes / MB}MB までを画面の中で開きます`);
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
  let xmlUsed = 0;
  // XML を展開して文字にする（1つずつと合計の上限。soft なら合計を超えた物は読まずに null）
  const readTexts = (paths, soft = false) => {
    const take = [];
    for (const path of new Set(paths.filter((x) => x && sizes.has(x)))) {
      const size = sizes.get(path);
      if (!(size <= limits.maxPartXml)) fail('unzipped', MESSAGES.unzipped);
      if (xmlUsed + size > limits.maxTotalXml) { if (soft) continue; fail('unzipped', MESSAGES.unzipped); }
      xmlUsed += size;
      take.push(path);
    }
    const files = unzip(take);
    return new Map(take.map((path) => [path, files[path] ? strFromU8(files[path]) : null]));
  };
  const relsOf = (texts, path) => { const text = texts.get(relsPathOf(path)); return text ? readRels(parseXml(text, limits)) : new Map(); };

  // 入口: パッケージの関連 → presentation.xml と、その関連
  const first = readTexts(['_rels/.rels']);
  const packageRels = first.get('_rels/.rels') ? readRels(parseXml(first.get('_rels/.rels'), limits)) : new Map();
  const presPath = resolvePart(relOf(packageRels, 'officeDocument'), '') || 'ppt/presentation.xml';
  if (!sizes.has(presPath)) fail('missing', MESSAGES.missing);
  const presDir = dirOf(presPath);
  const second = readTexts([presPath, relsPathOf(presPath)]);
  const presText = second.get(presPath) ?? '';
  const pres = rootOf(parseXml(presText, limits), 'presentation');
  if (!pres) fail('xml', MESSAGES.xml);
  const presRels = relsOf(second, presPath);
  const sldSz = el(pres, 'sldSz');
  const size = {width: round(emuSize(attr(sldSz, 'cx')) || 960), height: round(emuSize(attr(sldSz, 'cy')) || 540)};
  const defaultList = readList(el(pres, 'defaultTextStyle'));

  const slidePaths = slideIds(presText).map((rid) => {
    const rel = presRels.get(rid);
    return rel && REL_TYPE('slide').test(rel.type) ? resolvePart(rel, presDir) : null;
  }).filter((path) => path && sizes.has(path));
  const slidesTotal = slidePaths.length;
  let truncated = slidesTotal > limits.maxSlides;
  const wantedSlides = slidePaths.slice(0, limits.maxSlides);

  // スライドの関連 → レイアウト → マスター → テーマ
  const slideRelTexts = readTexts(wantedSlides.map(relsPathOf));
  const slideRels = new Map(wantedSlides.map((path) => [path, relsOf(slideRelTexts, path)]));
  const layoutOfSlide = new Map(wantedSlides.map((path) => [path, resolvePart(relOf(slideRels.get(path), 'slideLayout'), dirOf(path))]));
  const layoutPaths = [...new Set([...layoutOfSlide.values()].filter((path) => path && sizes.has(path)))];
  const layoutRelTexts = readTexts(layoutPaths.map(relsPathOf));
  const layoutRels = new Map(layoutPaths.map((path) => [path, relsOf(layoutRelTexts, path)]));
  const masterOfLayout = new Map(layoutPaths.map((path) => [path, resolvePart(relOf(layoutRels.get(path), 'slideMaster'), dirOf(path))]));
  const masterPaths = [...new Set([...masterOfLayout.values()].filter((path) => path && sizes.has(path)))];
  const masterRelTexts = readTexts(masterPaths.map(relsPathOf));
  const masterRels = new Map(masterPaths.map((path) => [path, relsOf(masterRelTexts, path)]));
  const themeOfMaster = new Map(masterPaths.map((path) => [path, resolvePart(relOf(masterRels.get(path), 'theme'), dirOf(path))]));
  const partTexts = readTexts([...layoutPaths, ...masterPaths, ...themeOfMaster.values()]);

  const themes = new Map();
  const themeOf = (path) => {
    if (themes.has(path)) return themes.get(path);
    const theme = {major: {}, minor: {}, colors: {}};
    const text = path ? partTexts.get(path) : null;
    if (text) {
      const elements = el(rootOf(parseXml(text, limits), 'theme'), 'themeElements');
      for (const kid of kidsOf(el(elements, 'clrScheme'))) {
        const color = kidsOf(kid)[0];
        if (color) theme.colors[nameOf(kid)] = Object.hasOwn(color, 'sysClr') ? attr(color, 'lastClr') : val(color);
      }
      const fonts = (node) => {
        const jpan = els(node, 'font').find((font) => attr(font, 'script') === 'Jpan');
        return {latin: attr(el(node, 'latin'), 'typeface') || undefined, ea: attr(el(node, 'ea'), 'typeface') || attr(jpan, 'typeface') || undefined};
      };
      const scheme = el(elements, 'fontScheme');
      theme.major = fonts(el(scheme, 'majorFont'));
      theme.minor = fonts(el(scheme, 'minorFont'));
    }
    themes.set(path, theme);
    return theme;
  };
  const masters = new Map();
  const masterOf = (path) => {
    if (!path) return null;
    if (masters.has(path)) return masters.get(path);
    let master = null;
    const text = partTexts.get(path);
    if (text) {
      const root = rootOf(parseXml(text, limits), 'sldMaster');
      const spTree = el(el(root, 'cSld'), 'spTree');
      const styles = el(root, 'txStyles');
      master = {
        path, rels: masterRels.get(path), theme: themeOf(themeOfMaster.get(path)), spTree, phs: collectPlaceholders(spTree),
        txStyles: {title: readList(el(styles, 'titleStyle')), body: readList(el(styles, 'bodyStyle')), other: readList(el(styles, 'otherStyle'))},
      };
    }
    masters.set(path, master);
    return master;
  };
  const layouts = new Map();
  const layoutOf = (path) => {
    if (!path) return null;
    if (layouts.has(path)) return layouts.get(path);
    let layout = null;
    const text = partTexts.get(path);
    if (text) {
      const root = rootOf(parseXml(text, limits), 'sldLayout');
      const spTree = el(el(root, 'cSld'), 'spTree');
      layout = {path, rels: layoutRels.get(path), spTree, phs: collectPlaceholders(spTree), showMasterSp: !isOff(attr(root, 'showMasterSp')), master: masterOf(masterOfLayout.get(path))};
    }
    layouts.set(path, layout);
    return layout;
  };

  // スライドの本体（合計の上限を超えた所から先は読まない）
  const slideTexts = readTexts(wantedSlides, true);
  const ctx = {limits, images: [], omitted: {}};
  const slides = [];
  let shapes = 0;
  for (const [index, path] of wantedSlides.entries()) {
    const text = slideTexts.get(path);
    if (text === undefined || shapes >= limits.maxShapes) { truncated = true; break; }
    const slide = {number: index + 1, hidden: false, bad: false, truncated: false, roughShare: 0, shapes: []};
    try {
      if (text === null) fail('xml', MESSAGES.xml);
      const root = rootOf(parseXml(text, limits), 'sld');
      if (!root) fail('xml', MESSAGES.xml);
      slide.hidden = isOff(attr(root, 'show'));
      const layout = layoutOf(layoutOfSlide.get(path));
      const master = layout?.master || null;
      const theme = master?.theme || themeOf(null);
      const lists = [master?.txStyles.other, defaultList];
      const out = {items: [], truncated: false, area: 0, rough: 0};
      const base = {ctx, theme, layout, master, lists};
      // マスターとレイアウトの飾り（プレースホルダーでない図形）を後ろに敷く。showMasterSp="0" なら敷かない
      if (!isOff(attr(root, 'showMasterSp'))) {
        if (master && layout.showMasterSp) walk(kidsOf(master.spTree), {...base, rels: master.rels, dir: dirOf(master.path), slide: false}, identity, out, 0, false);
        if (layout) walk(kidsOf(layout.spTree), {...base, rels: layout.rels, dir: dirOf(layout.path), slide: false}, identity, out, 0, false);
      }
      walk(kidsOf(el(el(root, 'cSld'), 'spTree')), {...base, rels: slideRels.get(path), dir: dirOf(path), slide: true}, identity, out, 0, false);
      slide.shapes = out.items;
      slide.truncated = out.truncated;
      slide.roughShare = out.area > 0 ? out.rough / out.area : 0;
      if (out.truncated) truncated = true;
      if (el(root, 'timing')) count(ctx, 'animation');
      for (const rel of slideRels.get(path).values()) {
        if (REL_TYPE('notesSlide').test(rel.type)) count(ctx, 'notes');
        else if (/\/comments$|\/comment$|modernComment/i.test(rel.type)) count(ctx, 'comment');
      }
    } catch (error) {
      if (error instanceof PptxViewError && error.code !== 'xml') throw error;
      count(ctx, 'broken');
      slide.bad = true;
      slide.shapes = [];
    }
    shapes += slide.shapes.length;
    slides.push(slide);
  }

  // 画像: 関連が ppt/media/ の中を指す埋め込みだけを、枚数と大きさの上限の中で data: の URL にする
  const wanted = new Map();
  let total = 0;
  for (const image of ctx.images) {
    const rel = image.rels?.get(image.rid);
    const path = rel && REL_TYPE('image').test(rel.type) ? resolvePart(rel, image.dir) : null;
    const bytesOf = path ? sizes.get(path) : undefined;
    if (!path || !path.startsWith(`${presDir}media/`) || bytesOf === undefined) continue;
    if (wanted.has(path)) { wanted.get(path).push(image.item); continue; }
    if (wanted.size >= limits.maxImages || !(bytesOf <= limits.maxImageBytes) || total + bytesOf > limits.maxImagesBytes) continue;
    total += bytesOf;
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
  const missing = ctx.images.filter((image) => !image.item.src).length;
  if (missing) count(ctx, 'image', missing);

  return {size, slides, truncated, omitted: ctx.omitted, stats: {slides: slides.length, slidesTotal, shapes, images: ctx.images.length, imagesShown: shown}};
}

/* ---------- PDF の写しへ切り替える条件（計画の手順6b で決めた種類・手順8b） ---------- */

// グラフ・SmartArt・複雑な図形（自由な形・近似した形）が主のスライドは、この読みでは枠か外枠の四角になる（core #389 の見比べ）。
// 「主」は、スライドの側に置いた図形（マスター・レイアウトの飾りを除く。表・画像・文字の枠を含む）の面積の合計のうち、
// それらの面積が半分以上を占めること（roughShare。重なりは引かない）。非表示のスライドは数えない（PDF の写しに入らないことがある）
export const PPTX_ROUGH_SHARE = 0.5;
// → PDF の写しでめくるとよいスライドの番号（1 から）。無ければ []
export function roughSlides(deck, share = PPTX_ROUGH_SHARE) {
  return (deck?.slides || []).filter((slide) => !slide.hidden && !slide.bad && slide.roughShare >= share).map((slide) => slide.number);
}

// PDF の写しのページとスライドを結ぶ表。→ ページ n のスライドの位置（0 から）を n-1 番目に並べた配列。結べないときは null。
// 写しの道具は非表示のスライドを書き出さない（core scripts/ops/business-data-derived-office.mjs の pdfFilter が ExportHiddenSlides を切る。
// LibreOffice 26.8 で、非表示をはさんだ架空の5枚が4ページになり、グラフ・自由な形のスライドが表示する順のページに出ることを確かめた。2026-11-29）。
// それで、表示するスライドの順に1ページずつ当てる。途中で切った・ページの数が表示するスライドの数と違うときは結ばない
// （違うページをスライドとして案内しない・行き来で位置を引き継がない。読めない非表示のスライドは「表示」に数えるので、数が合わず結ばない）
export function copyPageMap(deck, pages) {
  if (!deck || deck.truncated || !Number.isSafeInteger(pages) || pages < 1) return null;
  const shown = [];
  deck.slides.forEach((slide, index) => { if (!slide.hidden) shown.push(index); });
  return shown.length === pages ? shown : null;
}
// PDF の写しのページとスライドを結べるか
export const copyPagesAligned = (deck, pages) => copyPageMap(deck, pages) !== null;
// スライドの位置（0 から）を写しのページ（1 から）にする。非表示のスライドは次の表示するスライドのページ（後ろに無ければ最後のページ）
export function copyPageOfSlide(map, index) {
  if (!map?.length) return null;
  const at = map.findIndex((slide) => slide >= index);
  return at < 0 ? map.length : at + 1;
}
// 写しで見せているときの1行。結べるとき（map）は PDF のページとして、結べないときはスライドの番号として案内する
export function copyNoteText(rough, map) {
  const numbers = rough || [];
  if (map) {
    const pages = numbers.map((n) => map.indexOf(n - 1) + 1).filter((n) => n > 0);
    return `グラフ・SmartArt・複雑な図形が主のページ: ${pages.join('・')}ページ目`;
  }
  return `グラフ・SmartArt・複雑な図形が主のスライド: ${numbers.join('・')}枚目（スライドの番号。PDF ではページがずれます）`;
}
