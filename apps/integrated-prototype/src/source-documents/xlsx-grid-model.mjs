// 見る画面の Excel の表の形（xlsx-view-model.mjs の readXlsxSheet が返したシートから）。DOM には触れない。
// 非表示の行・列を飛ばした並び、行と列の位置（px）、結合の四角、見えている範囲だけのセル（20,000行×300列でも描くのは見えている分だけ。
// セルは cellAt で引いたときにその行だけが解かれる）、
// 罫線の太さ（隣のセルの罫線も合わせる）、文字のはみ出し、選んだセルの移動。
import {cellAt, cellRef, columnName} from './xlsx-view-model.mjs';

export const GRID = Object.freeze({rowHead: 48, colHead: 28, minRowHeight: 28, overscan: 240, spillColumns: 30});

// 位置の表（tops[i] は i 番目に見える行の上端。最後に全体の高さ）。見つけるのは二分探索
function prefix(sizes) {
  const out = new Float64Array(sizes.length + 1);
  for (let i = 0; i < sizes.length; i += 1) out[i + 1] = out[i] + sizes[i];
  return out;
}
const indexAt = (edges, offset) => {
  let lo = 0;
  let hi = edges.length - 2;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (edges[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo;
};

export function sheetLayout(sheet, grid = GRID) {
  const rows = [];
  const cols = [];
  const rowPos = new Int32Array(Math.max(0, sheet.rowCount)).fill(-1);
  const colPos = new Int32Array(Math.max(0, sheet.colCount)).fill(-1);
  for (let r = 0; r < sheet.rowCount; r += 1) if (!sheet.hiddenRows.has(r)) { rowPos[r] = rows.length; rows.push(r); }
  for (let c = 0; c < sheet.colCount; c += 1) if (!sheet.hiddenCols.has(c)) { colPos[c] = cols.length; cols.push(c); }
  const baseHeight = Math.max(grid.minRowHeight, sheet.defaultRowHeight || 0);
  const tops = prefix(rows.map((r) => Math.max(grid.minRowHeight, sheet.rowHeights.get(r) ?? baseHeight)));
  const lefts = prefix(cols.map((c) => sheet.colWidths.get(c) ?? sheet.defaultColWidth));
  // 結合は見えている行・列の番号の四角にする。全部が隠れている結合は描かない。
  // 引くときのために、行ごとに、その行にかかる結合を左の列の順に並べる（セルごとに持つと 20,000行×300列の結合で数百万になる）
  const merges = [];
  const mergesByRow = new Map();
  const firstShown = (pos, from, to) => { for (let x = from; x <= to; x += 1) if (pos[x] >= 0) return pos[x]; return -1; };
  const lastShown = (pos, from, to) => { for (let x = to; x >= from; x -= 1) if (pos[x] >= 0) return pos[x]; return -1; };
  for (const m of sheet.merges) {
    const i1 = firstShown(rowPos, m.r1, m.r2);
    const j1 = firstShown(colPos, m.c1, m.c2);
    if (i1 < 0 || j1 < 0) continue;
    const merge = {...m, i1, i2: lastShown(rowPos, m.r1, m.r2), j1, j2: lastShown(colPos, m.c1, m.c2)};
    merges.push(merge);
    for (let r = m.r1; r <= m.r2; r += 1) {
      if (!mergesByRow.has(r)) mergesByRow.set(r, []);
      mergesByRow.get(r).push(merge);
    }
  }
  for (const list of mergesByRow.values()) list.sort((a, b) => a.c1 - b.c1);
  return {rows, cols, rowPos, colPos, tops, lefts, merges, mergesByRow, width: lefts[cols.length], height: tops[rows.length]};
}

// (r, c) を覆う結合。結合は重ならないので、その行の結合を左の列で二分探索する
export function mergeAt(layout, r, c) {
  const list = layout.mergesByRow.get(r);
  if (!list) return null;
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid].c1 <= c) lo = mid; else hi = mid - 1;
  }
  const merge = list[lo];
  return merge.c1 <= c && c <= merge.c2 ? merge : null;
}

// セル（結合なら結合全体）の四角（表の中の px。見出しを含まない）
export function cellRect(layout, r, c) {
  const merge = mergeAt(layout, r, c);
  const i1 = merge ? merge.i1 : layout.rowPos[r];
  const i2 = merge ? merge.i2 : layout.rowPos[r];
  const j1 = merge ? merge.j1 : layout.colPos[c];
  const j2 = merge ? merge.j2 : layout.colPos[c];
  if (i1 == null || j1 == null || i1 < 0 || j1 < 0) return null;
  return {x: layout.lefts[j1], y: layout.tops[i1], w: layout.lefts[j2 + 1] - layout.lefts[j1], h: layout.tops[i2 + 1] - layout.tops[i1]};
}

// 見えている範囲（スクロールの位置と枠の大きさ）→ 描く行・列の番号の範囲（上下左右に少し余分に描く）
export function windowRange(layout, {top = 0, left = 0, width = 0, height = 0} = {}, overscan = GRID.overscan) {
  if (!layout.rows.length || !layout.cols.length) return {i1: 0, i2: -1, j1: 0, j2: -1};
  return {
    i1: indexAt(layout.tops, Math.max(0, top - overscan)),
    i2: indexAt(layout.tops, Math.max(0, top + height + overscan)),
    j1: indexAt(layout.lefts, Math.max(0, left - overscan)),
    j2: indexAt(layout.lefts, Math.max(0, left + width + overscan)),
  };
}

const hasText = (cell) => Boolean(cell && cell.text !== '');
// 右と下の罫線の太さ（0 = 罫線なし〈薄い升目〉・1 = 細い・2 = 太い）。右隣の左・下隣の上の罫線も合わせて、太い方を使う
function edges(layout, sheet, m) {
  let right = 0;
  let bottom = 0;
  const nextCol = m.j2 + 1 < layout.cols.length ? layout.cols[m.j2 + 1] : null;
  const nextRow = m.i2 + 1 < layout.rows.length ? layout.rows[m.i2 + 1] : null;
  for (let i = m.i1; i <= m.i2; i += 1) {
    const r = layout.rows[i];
    right = Math.max(right, cellAt(sheet, r, layout.cols[m.j2])?.border.right || 0, nextCol == null ? 0 : cellAt(sheet, r, nextCol)?.border.left || 0);
  }
  for (let j = m.j1; j <= m.j2; j += 1) {
    const c = layout.cols[j];
    bottom = Math.max(bottom, cellAt(sheet, layout.rows[m.i2], c)?.border.bottom || 0, nextRow == null ? 0 : cellAt(sheet, nextRow, c)?.border.top || 0);
  }
  return {right, bottom};
}

// 寄せ: 書式に寄せがあればそれ、無ければ数は右・TRUE/FALSE と誤りは中央・文字は左
export const alignOf = (cell) => cell?.align || (cell?.kind === 'number' ? 'right' : cell?.kind === 'bool' || cell?.kind === 'error' ? 'center' : 'left');

// 左寄せの文字は、右の空いたセルへはみ出して見せる（Excel と同じ）。はみ出せる幅（px）。はみ出さなければ 0
function spillWidth(layout, sheet, cell, i, j) {
  if (!hasText(cell) || cell.wrap || cell.kind !== 'text' || alignOf(cell) !== 'left') return 0;
  let width = 0;
  for (let k = j + 1; k < layout.cols.length && k <= j + GRID.spillColumns; k += 1) {
    const r = layout.rows[i];
    const c = layout.cols[k];
    if (hasText(cellAt(sheet, r, c)) || mergeAt(layout, r, c)) break;
    width += layout.lefts[k + 1] - layout.lefts[k];
  }
  return width;
}

// 描く範囲のセル。結合は1つの四角（範囲の外に元のセルがあっても、範囲にかかれば描く）。
// → [{key, r, c, i, x, y, w, h, cell, right, bottom, spill, merged}]（i は見えている行の番号。行ごとにまとめるのに使う）
export function windowCells(layout, sheet, range) {
  const out = [];
  const seen = new Set();
  for (let i = range.i1; i <= range.i2; i += 1) {
    const r = layout.rows[i];
    for (let j = range.j1; j <= range.j2; j += 1) {
      const c = layout.cols[j];
      const merge = mergeAt(layout, r, c);
      if (merge) {
        const key = `${merge.r1}:${merge.c1}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const cell = cellAt(sheet, merge.r1, merge.c1);
        const rect = cellRect(layout, merge.r1, merge.c1);
        out.push({key, r: merge.r1, c: merge.c1, i: merge.i1, ...rect, cell, ...edges(layout, sheet, merge), spill: 0, merged: true});
        continue;
      }
      const cell = cellAt(sheet, r, c);
      out.push({
        key: `${r}:${c}`, r, c, i, x: layout.lefts[j], y: layout.tops[i], w: layout.lefts[j + 1] - layout.lefts[j], h: layout.tops[i + 1] - layout.tops[i],
        cell, ...edges(layout, sheet, {i1: i, i2: i, j1: j, j2: j}), spill: spillWidth(layout, sheet, cell, i, j), merged: false,
      });
    }
  }
  return out;
}

// 結合の中のセルは、結合の左上を選んだことにする
export function anchorOf(layout, r, c) {
  const merge = mergeAt(layout, r, c);
  return merge ? {r: merge.r1, c: merge.c1} : {r, c};
}

// 最初に選ぶセル（Excel が保存した選択。隠れていれば最初に見えているセル）
export function initialSelection(layout, sheet) {
  if (!layout.rows.length || !layout.cols.length) return null;
  const {r, c} = sheet.active || {r: 0, c: 0};
  const shown = layout.rowPos[r] >= 0 && layout.colPos[c] >= 0;
  return anchorOf(layout, shown ? r : layout.rows[0], shown ? c : layout.cols[0]);
}

// 選んだセルを動かす（dr・dc は -1・0・1、page は行の数）。結合は1つのセルとして飛び越え、隠れた行・列は飛ばし、端で止まる
export function moveSelection(layout, selection, {dr = 0, dc = 0, rows = 1} = {}) {
  if (!selection || !layout.rows.length || !layout.cols.length) return selection;
  const merge = mergeAt(layout, selection.r, selection.c);
  const i1 = merge ? merge.i1 : layout.rowPos[selection.r];
  const i2 = merge ? merge.i2 : layout.rowPos[selection.r];
  const j1 = merge ? merge.j1 : layout.colPos[selection.c];
  const j2 = merge ? merge.j2 : layout.colPos[selection.c];
  const clamp = (x, n) => Math.min(n - 1, Math.max(0, x));
  const i = dr > 0 ? clamp(i2 + rows, layout.rows.length) : dr < 0 ? clamp(i1 - rows, layout.rows.length) : i1;
  const j = dc > 0 ? clamp(j2 + 1, layout.cols.length) : dc < 0 ? clamp(j1 - 1, layout.cols.length) : j1;
  const next = anchorOf(layout, layout.rows[i], layout.cols[j]);
  // 結合の端で止まったとき（右端が結合）は、そのまま
  return next;
}

// 選んだセルが見出しの陰にならないよう、スクロールの位置を決める（変えなくてよければ同じ値）
export function revealScroll(rect, {top, left, width, height}, grid = GRID) {
  if (!rect) return {top, left};
  const innerW = Math.max(0, width - grid.rowHead);
  const innerH = Math.max(0, height - grid.colHead);
  let nextTop = top;
  let nextLeft = left;
  if (rect.y < top) nextTop = rect.y;
  else if (rect.y + rect.h > top + innerH) nextTop = Math.min(rect.y, rect.y + rect.h - innerH);
  if (rect.x < left) nextLeft = rect.x;
  else if (rect.x + rect.w > left + innerW) nextLeft = Math.min(rect.x, rect.x + rect.w - innerW);
  return {top: Math.max(0, nextTop), left: Math.max(0, nextLeft)};
}

// 数式の欄の名前（選んだセルの番地）と中身
export function formulaBar(sheet, selection) {
  if (!selection) return {ref: '', value: '', note: false};
  const cell = cellAt(sheet, selection.r, selection.c);
  return {ref: cellRef(selection.r, selection.c), value: cell?.input ?? '', note: Boolean(cell?.hasFormula && !cell?.formula)};
}

// コピーする文字（表示の文字）
export const copyText = (sheet, selection) => (selection ? cellAt(sheet, selection.r, selection.c)?.text ?? '' : '');

export {columnName};
