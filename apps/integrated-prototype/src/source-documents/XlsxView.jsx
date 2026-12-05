// 見る画面の Excel（xlsx・xlsm）。読むだけ（入力欄も書き換えの操作も無い）。モック 03-excel.html の B の形:
// 上に数式の欄（選んだセルの番地と、式か値）、真ん中に表（左に行番号・上に列見出し・列幅・結合・太字・太い罫線・塗りは灰の面・寄せ）、下にシートのタブ。
// SourceViewer.jsx が Excel を開いたときにだけ読み込む（置き場の画面の束に載せない）。読みは xlsx-view-model.mjs、表の形は xlsx-grid-model.mjs。
// 20,000行×300列でも固まらないよう、描くのは見えている行と列だけ（セルはその行を描くときに解く）。キーは SourceViewer の document の keydown から keyRef で受ける。
// 共通の表の部品（src/ui/DataGrid.jsx）は SQL の行のための部品で、結合・列幅・隠れた行・番地の列見出しを持たないので使わない。
import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {openXlsxBook, readXlsxSheet, XLSX_VIEW_LIMITS} from './xlsx-view-model.mjs';
import {
  GRID, sheetLayout, mergeAt, windowRange, windowCells, cellRect, initialSelection, moveSelection, anchorOf, revealScroll, formulaBar, copyText, alignOf, columnName,
} from './xlsx-grid-model.mjs';
import {itemDownloadHref} from './source-viewer-model.mjs';
import './source-viewer-xlsx.css';

const MESSAGES = {
  size: `${XLSX_VIEW_LIMITS.maxBytes / 1024 / 1024}MB を超えるので画面の中では開きません`,
  unzipped: '展開すると大きすぎるので画面の中では開きません',
};
const int = (n) => Number(n).toLocaleString('ja-JP');
// 「読込中」が画面に描かれてから重い処理を始める。requestAnimationFrame は描く直前に呼ばれるので、その中で setTimeout して描いた後にする
const later = (fn) => {
  let timer = 0;
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
  const frame = raf ? raf(() => { timer = setTimeout(fn, 0); }) : 0;
  if (!raf) timer = setTimeout(fn, 0);
  return () => { if (raf) cancelAnimationFrame(frame); clearTimeout(timer); };
};
// 解いたシートを持っておく量（展開したシートの XML の合計）。今のシートは大きくても持ち、ほかは古いものから捨てる
const KEEP_SHEET_BYTES = 32 * 1024 * 1024;
function keepSheet(sheets, index, entry) {
  sheets.delete(index);
  sheets.set(index, entry);
  let total = 0;
  for (const value of sheets.values()) total += value.sheet?.byteLength || 0;
  for (const [key, value] of sheets) {
    if (total <= KEEP_SHEET_BYTES) break;
    if (key === index) continue;
    total -= value.sheet?.byteLength || 0;
    sheets.delete(key);
  }
}

function Failed({item, message}) {
  return <div className="sv-stage"><div className="sv-none">
    <span className="sv-big">表</span>
    <p>{message}</p>
    <a className="sv-app" download href={itemDownloadHref(item)}>アプリで開く</a>
  </div></div>;
}

// 表の枠のスクロールの位置と大きさ（描く範囲を決める）。スクロールは1コマに1回だけ読む
function useScrollBox(node) {
  const [box, setBox] = useState({top: 0, left: 0, width: 0, height: 0});
  useEffect(() => {
    if (!node) return undefined;
    let frame = 0;
    const measure = () => {
      frame = 0;
      setBox({top: node.scrollTop, left: node.scrollLeft, width: node.clientWidth, height: node.clientHeight});
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    node.addEventListener('scroll', schedule, {passive: true});
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(node);
    return () => {
      node.removeEventListener('scroll', schedule);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [node]);
  return box;
}

const cellClass = (item) => {
  const {cell} = item;
  const names = ['xc', `al-${alignOf(cell)}`];
  if (item.right) names.push(`er${item.right}`);
  if (item.bottom) names.push(`eb${item.bottom}`);
  if (cell?.bold) names.push('b');
  if (cell?.fill) names.push('fill');
  if (cell?.wrap) names.push('wrap');
  if (item.spill) names.push('spill');
  return names.join(' ');
};

function Grid({sheet, layout, selection, onSelect, scrollerRef}) {
  const [node, setNode] = useState(null);
  const box = useScrollBox(node);
  const range = windowRange(layout, box);
  const cells = windowCells(layout, sheet, range);
  const rowsOfCells = new Map();
  for (const item of cells) {
    if (!rowsOfCells.has(item.i)) rowsOfCells.set(item.i, []);
    rowsOfCells.get(item.i).push(item);
  }
  const setRef = (element) => { setNode(element); scrollerRef.current = element; };
  // 押したセルを選ぶ。iPad の Safari は受け口の無い div の押下を上へ届けないことがあるので、表の枠に直に受け口を付ける
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  useEffect(() => {
    if (!node) return undefined;
    const onClick = (event) => {
      const target = event.target.closest?.('[data-r]');
      if (target && node.contains(target)) selectRef.current(anchorOf(layout, Number(target.dataset.r), Number(target.dataset.c)));
    };
    node.addEventListener('click', onClick);
    return () => node.removeEventListener('click', onClick);
  }, [node, layout]);
  const selRect = selection ? cellRect(layout, selection.r, selection.c) : null;
  const selMerge = selection ? mergeAt(layout, selection.r, selection.c) : null;
  const selRows = selection ? [selMerge ? selMerge.i1 : layout.rowPos[selection.r], selMerge ? selMerge.i2 : layout.rowPos[selection.r]] : [-1, -1];
  const selCols = selection ? [selMerge ? selMerge.j1 : layout.colPos[selection.c], selMerge ? selMerge.j2 : layout.colPos[selection.c]] : [-1, -1];
  const colHeads = [];
  for (let j = range.j1; j <= range.j2; j += 1) {
    const on = j >= selCols[0] && j <= selCols[1];
    colHeads.push(<div key={j} className={`xh${on ? ' on' : ''}`} style={{left: layout.lefts[j], width: layout.lefts[j + 1] - layout.lefts[j]}}>{columnName(layout.cols[j])}</div>);
  }
  const rowHeads = [];
  for (let i = range.i1; i <= range.i2; i += 1) {
    const on = i >= selRows[0] && i <= selRows[1];
    rowHeads.push(<div key={i} className={`xr${on ? ' on' : ''}`} style={{top: layout.tops[i], height: layout.tops[i + 1] - layout.tops[i]}}>{layout.rows[i] + 1}</div>);
  }
  const width = GRID.rowHead + layout.width;
  return <div className="sv-xgrid" ref={setRef} role="grid" aria-readonly="true" aria-label={sheet.name} tabIndex={0}
    aria-rowcount={layout.rows.length} aria-colcount={layout.cols.length}>
    <div className="sv-xcanvas" style={{width, height: GRID.colHead + layout.height}}>
      <div className="sv-xhead" aria-hidden="true" style={{width}}>
        <div className="sv-xcorner" />
        <div className="sv-xcols" style={{width: layout.width}}>{colHeads}</div>
      </div>
      <div className="sv-xbody" style={{width, height: layout.height}}>
        <div className="sv-xrows" aria-hidden="true" style={{height: layout.height}}>{rowHeads}</div>
        <div className="sv-xcells" style={{width: layout.width, height: layout.height}}>
          {[...rowsOfCells.entries()].map(([i, items]) => <div key={i} role="row" aria-rowindex={i + 1}>
            {items.map((item) => {
              const selected = Boolean(selection && item.r === selection.r && item.c === selection.c);
              const text = item.cell?.text ?? '';
              // 式はあるのに計算結果が保存されていないセル（Excel で一度も開いていないブック）。空に見せず「未計算」と出す（式は計算しない）
              const pending = text === '' && item.cell?.kind === 'empty' && item.cell?.hasFormula;
              return <div key={item.key} role="gridcell" aria-colindex={layout.colPos[item.c] + 1} aria-selected={selected || undefined}
                data-r={item.r} data-c={item.c} className={cellClass(item)}
                style={{left: item.x, top: item.y, width: item.w, height: item.h}}>
                {pending ? <span className="xt xq">未計算</span> : text === '' ? null : item.spill ? <span className="xs" style={{maxWidth: item.w + item.spill}}>{text}</span> : <span className="xt">{text}</span>}
              </div>;
            })}
          </div>)}
          {selRect && <div className="sv-xsel" aria-hidden="true" style={{left: selRect.x, top: selRect.y, width: selRect.w, height: selRect.h}} />}
        </div>
      </div>
    </div>
  </div>;
}

function FormulaBar({bar}) {
  return <div className="sv-fx">
    <span className="sv-fx-ref num" aria-label="選んだセル">{bar.ref}</span>
    <span className="sv-fx-mark" aria-hidden="true">fx</span>
    <output className={`sv-fx-val${bar.note ? ' note' : ''}`} aria-label="式か値">{bar.value}</output>
  </div>;
}
const EMPTY_BAR = {ref: '', value: '', note: false};

// 1枚のシート: 数式の欄と表。選んだセルはシートごとに覚えておく（タブを戻ると同じセル）
function SheetBody({sheet, saved, onSave, keyRef}) {
  const layout = useMemo(() => sheetLayout(sheet), [sheet]);
  const [selection, setSelection] = useState(() => saved ?? initialSelection(layout, sheet));
  const scrollerRef = useRef(null);
  const reveal = (next) => {
    const scroller = scrollerRef.current;
    if (!scroller || !next) return;
    const target = revealScroll(cellRect(layout, next.r, next.c), {top: scroller.scrollTop, left: scroller.scrollLeft, width: scroller.clientWidth, height: scroller.clientHeight});
    if (target.top !== scroller.scrollTop) scroller.scrollTop = target.top;
    if (target.left !== scroller.scrollLeft) scroller.scrollLeft = target.left;
  };
  const select = (next) => { setSelection(next); onSave(next); reveal(next); };
  useLayoutEffect(() => { reveal(selection); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  keyRef.current = (action) => {
    if (action === 'copy') {
      // 文字を選んでいるとき（ファイル名など）は、ブラウザのふつうのコピーに任せる
      const picked = typeof window !== 'undefined' ? String(window.getSelection?.() ?? '') : '';
      if (picked || !selection || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false;
      navigator.clipboard.writeText(copyText(sheet, selection)).catch(() => {});
      return true;
    }
    if (!selection) return true;
    const page = Math.max(1, Math.floor(((scrollerRef.current?.clientHeight || 400) - GRID.colHead) / GRID.minRowHeight) - 1);
    const moves = {
      'cell-left': {dc: -1}, 'cell-right': {dc: 1}, 'cell-up': {dr: -1}, 'cell-down': {dr: 1},
      'cell-page-up': {dr: -1, rows: page}, 'cell-page-down': {dr: 1, rows: page},
    };
    if (action === 'cell-home') select(anchorOf(layout, selection.r, layout.cols[0]));
    else if (moves[action]) select(moveSelection(layout, selection, moves[action]));
    return true;
  };
  if (!layout.rows.length || !layout.cols.length) return <><FormulaBar bar={EMPTY_BAR} /><div className="sv-xempty"><p className="sv-state">空のシート</p></div></>;
  return <>
    <FormulaBar bar={formulaBar(sheet, selection)} />
    <Grid sheet={sheet} layout={layout} selection={selection} onSelect={select} scrollerRef={scrollerRef} />
  </>;
}

const cutLabel = ({rows, cols}) => rows && cols ? `${int(XLSX_VIEW_LIMITS.maxRows)}行・${int(XLSX_VIEW_LIMITS.maxCols)}列まで`
  : rows ? `${int(XLSX_VIEW_LIMITS.maxRows)}行まで` : `${int(XLSX_VIEW_LIMITS.maxCols)}列まで`;

export default function XlsxView({item, buffer, keyRef, meta}) {
  const [book, setBook] = useState({status: 'loading'});
  const [current, setCurrent] = useState(null);
  const [sheetState, setSheetState] = useState({status: 'idle', index: null});
  const sheetsRef = useRef(new Map());
  const selectionsRef = useRef(new Map());
  useEffect(() => {
    sheetsRef.current = new Map();
    selectionsRef.current = new Map();
    setBook({status: 'loading'});
    return later(() => {
      try {
        const opened = openXlsxBook(buffer);
        setBook({status: 'ready', book: opened});
        setCurrent(opened.sheets.length ? opened.active : null);
      } catch (error) {
        setBook({status: 'error', error});
      }
    });
  }, [buffer]);
  // シートはタブを選んだときに、そのシートだけを開く（開いたシートは KEEP_SHEET_BYTES まで持っておく）
  useEffect(() => {
    if (book.status !== 'ready' || current == null) return undefined;
    const cached = sheetsRef.current.get(current);
    if (cached) { keepSheet(sheetsRef.current, current, cached); setSheetState({...cached, index: current}); return undefined; }
    setSheetState({status: 'loading', index: current});
    return later(() => {
      let next;
      try {
        next = {status: 'ready', sheet: readXlsxSheet(book.book, current)};
      } catch (error) {
        next = {status: 'error', error};
      }
      keepSheet(sheetsRef.current, current, next);
      setSheetState({...next, index: current});
    });
  }, [book, current]);
  keyRef.current = null;
  const sub = <div className="sv-sub">{meta}<div className="sv-tools"><span className="sv-tag weak">読むだけ</span></div></div>;
  if (book.status === 'error') {
    const message = MESSAGES[book.error?.code] || `Excel を描けませんでした${book.error?.message ? `: ${book.error.message}` : ''}`;
    return <>{sub}<Failed item={item} message={message} /></>;
  }
  if (book.status !== 'ready') return <>{sub}<div className="sv-stage"><p className="sv-state" role="status" aria-busy="true">読込中</p></div></>;
  const {sheets, hiddenSheets} = book.book;
  if (!sheets.length) return <>{sub}<Failed item={item} message="見えるシートがありません" /></>;
  const here = sheetState.index === current ? sheetState : {status: 'loading'};
  const sheet = here.status === 'ready' ? here.sheet : null;
  const hiddenParts = sheet ? [sheet.hidden.rows ? `行 ${int(sheet.hidden.rows)}` : '', sheet.hidden.cols ? `列 ${int(sheet.hidden.cols)}` : ''].filter(Boolean) : [];
  const truncated = sheet && (sheet.truncated.rows || sheet.truncated.cols);
  let body;
  if (here.status === 'error') {
    body = <><FormulaBar bar={EMPTY_BAR} /><div className="sv-xempty"><div className="sv-none">
      <p>{`このシートを描けませんでした${here.error?.message ? `: ${here.error.message}` : ''}`}</p>
      <a className="sv-app" download href={itemDownloadHref(item)}>アプリで開く</a>
    </div></div></>;
  } else if (sheet) {
    body = <SheetBody key={current} sheet={sheet} saved={selectionsRef.current.get(current)} onSave={(next) => selectionsRef.current.set(current, next)} keyRef={keyRef} />;
  } else {
    body = <><FormulaBar bar={EMPTY_BAR} /><div className="sv-xempty"><p className="sv-state" role="status" aria-busy="true">読込中</p></div></>;
  }
  return <>
    {sub}
    <div className="sv-xl">
      {body}
      <div className="sv-xfoot">
        <div className="sv-xtabs" role="group" aria-label="シート">
          {sheets.map((s) => <button key={s.index} type="button" aria-pressed={s.index === current} onClick={() => setCurrent(s.index)}>{s.name}</button>)}
        </div>
        <div className="sv-xstat">
          {hiddenSheets > 0 && <span className="sv-tag weak">非表示 シート {int(hiddenSheets)}</span>}
          {hiddenParts.length > 0 && <span className="sv-tag weak">非表示 {hiddenParts.join('・')}</span>}
          {truncated && <span className="sv-xcut"><span>{cutLabel(sheet.truncated)}</span>
            <a className="sv-app" download href={itemDownloadHref(item)}>続きはアプリで</a></span>}
        </div>
      </div>
    </div>
  </>;
}
