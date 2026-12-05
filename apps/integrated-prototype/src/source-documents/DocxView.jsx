// 見る画面の Word（docx・docm）。読むだけ（入力欄も書き換えの操作も無い）。灰の面の上に白い紙を1枚置き、紙の大きさと余白は原本の最後の節のまま。
// ページには分けず、明示の改ページは区切りの帯で示す。画面が紙より狭いときは紙を縮めて幅に収め（それが 100%）、− ＋ で拡大する。
// SourceViewer.jsx が Word を開いたときにだけ読み込む（置き場の画面の束に載せない）。読みは docx-view-model.mjs。
// 読んだ木を React の要素として描くだけで、HTML の文字列は作らない（原本の文字はすべて文字として出る）。押せるリンクも作らない。
// 長い文書でも固まらないよう、ブロックを束ねて content-visibility: auto で見えている所だけ描く。上下・PageUp・PageDown は紙の枠のスクロール（ブラウザのまま）
import React, {useEffect, useMemo, useState} from 'react';
import {openDocx, omittedLine} from './docx-view-model.mjs';
import {ZOOM_STEPS, zoomStep, zoomLabel, itemDownloadHref} from './source-viewer-model.mjs';
import './source-viewer-docx.css';

const PAD = 16; // .dx-stage の余白（紙を幅に収める大きさの計算と CSS をそろえる）
const CHUNK = 24; // content-visibility で束ねるブロックの数
const FRAME = 48; // 大きさの分からない図の枠
// 「読込中」が画面に描かれてから重い処理を始める（XlsxView と同じ）
const later = (fn) => {
  let timer = 0;
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
  const frame = raf ? raf(() => { timer = setTimeout(fn, 0); }) : 0;
  if (!raf) timer = setTimeout(fn, 0);
  return () => { if (raf) cancelAnimationFrame(frame); clearTimeout(timer); };
};

function useWidth(node) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!node) return undefined;
    const measure = () => setWidth(node.clientWidth);
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return width;
}

const ALIGN = {left: 'left', center: 'center', right: 'right', justify: 'justify', distribute: 'justify'};
const line = (b) => `${b.w}px ${b.style} var(--${b.tone === 'rule' ? 'rule' : 'ink'})`;
function borderStyle(borders) {
  if (!borders) return null;
  const out = {};
  if (borders.top) out.borderTop = line(borders.top);
  if (borders.right) out.borderRight = line(borders.right);
  if (borders.bottom) out.borderBottom = line(borders.bottom);
  if (borders.left) out.borderLeft = line(borders.left);
  return out;
}

// 文字の書式 → 札（同じ書式の物はモデルが同じ物を返すので、札も覚えておく）
const classes = new WeakMap();
function classOf(f) {
  let name = classes.get(f);
  if (name) return name;
  name = [f.serif ? 'rn-sf' : 'rn-ss', f.b && 'rn-b', f.i && 'rn-i', f.u === 2 ? 'rn-u2' : f.u ? 'rn-u' : '', f.s === 2 ? 'rn-s2' : f.s ? 'rn-s' : '',
    f.va && `rn-${f.va}`, f.shade && 'rn-sh', f.caps && 'rn-cap', f.smallCaps && 'rn-sc'].filter(Boolean).join(' ');
  classes.set(f, name);
  return name;
}
// 上付き・下付きは Word と同じく文字を小さくする
const runStyle = (f) => ({fontSize: f.va ? f.size * 2 / 3 : f.size});

function Picture({it}) {
  const width = it.width || FRAME;
  const height = it.height || FRAME;
  if (it.src) return <img className="dx-img" src={it.src} alt={it.alt} width={width} height={height} draggable={false} style={{width, height}} />;
  return <span className="dx-fig" role="img" aria-label={it.alt} style={{width, height}}><span className="sv-tag weak">図</span></span>;
}

function Inline({it}) {
  if (it.t === 'text') return <span className={classOf(it.f)} style={runStyle(it.f)}>{it.text}</span>;
  if (it.t === 'img') return <Picture it={it} />;
  if (it.t === 'ruby') {
    return <ruby>{it.items.map((x, i) => <Inline key={i} it={x} />)}<rt style={it.rtSize ? {fontSize: it.rtSize} : undefined}>{it.rt}</rt></ruby>;
  }
  return null;
}

function Marker({m}) {
  const gap = m.suff === 'space' ? ' ' : m.suff === 'tab' && !m.width ? '\t' : '';
  return <span className={`dx-mk ${classOf(m.f)}`} style={{fontSize: m.f.size, minWidth: m.width || undefined, textAlign: m.width ? ALIGN[m.align] : undefined}}>{m.text}{gap}</span>;
}

function Paragraph({p}) {
  const Tag = p.level ? `h${p.level}` : 'div';
  const style = {
    // 字下げと前後の間隔は、文字の流れに沿った向きで指定する（横書きでは左右と上下。縦書きのセルでは上下と右左になる）
    marginInlineStart: p.left || undefined, marginInlineEnd: p.right || undefined, textIndent: p.indent || undefined,
    paddingBlockStart: p.before || undefined, paddingBlockEnd: p.after || undefined,
    lineHeight: p.line.px ? `${p.line.px}px` : p.line.mult, fontSize: p.size,
    textAlign: ALIGN[p.align], textAlignLast: p.align === 'distribute' ? 'justify' : undefined,
    ...borderStyle(p.borders),
  };
  return <Tag className={`dx-p ${p.serif ? 'rn-sf' : 'rn-ss'}${p.shade ? ' rn-sh' : ''}`} style={style}>
    {p.marker && <Marker m={p.marker} />}
    {p.items.length ? p.items.map((it, i) => <Inline key={i} it={it} />) : '​'}
  </Tag>;
}

function Cell({c, row}) {
  const style = {
    verticalAlign: c.vAlign, paddingTop: c.pad.top, paddingRight: c.pad.right, paddingBottom: c.pad.bottom, paddingLeft: c.pad.left,
    ...borderStyle(c.borders),
  };
  // 縦書きのセルは中身を縦に流す（上から下・行は右から左）。セルの縦位置（中央・下）は、縦書きでは行の並ぶ向き（左右）の寄せになる。
  // 行の高さの指定があれば、その高さを渡す（段落の中央寄せ・下寄せが上下に効く）。指定の無い行は文字の長さのまま
  const room = row.height && c.rowSpan === 1 ? Math.max(0, row.height - c.pad.top - c.pad.bottom) : 0;
  const inner = c.vertical ? <div className={`dx-v ${c.vAlign}`} style={room ? (row.exact ? {height: room} : {minHeight: room}) : undefined}><Blocks blocks={c.blocks} /></div>
    : <Blocks blocks={c.blocks} />;
  // 高さが固定の行は、入りきらない分を切る（Word と同じ）
  const fixed = row.exact && c.rowSpan === 1;
  return <td colSpan={c.span > 1 ? c.span : undefined} rowSpan={c.rowSpan > 1 ? c.rowSpan : undefined} className={c.shade ? 'rn-sh' : undefined} style={style}>
    {fixed ? <div className="dx-clip" style={{maxHeight: Math.max(0, row.height - c.pad.top - c.pad.bottom)}}>{inner}</div> : inner}
  </td>;
}

function Table({t}) {
  const style = {
    width: t.width || undefined, tableLayout: t.fixed ? 'fixed' : 'auto',
    marginLeft: t.align === 'center' || t.align === 'right' ? 'auto' : t.indent || undefined, marginRight: t.align === 'center' ? 'auto' : undefined,
  };
  return <table className={`dx-t${t.shade ? ' rn-sh' : ''}`} style={style}>
    {t.cols.length > 0 && <colgroup>{t.cols.map((w, i) => <col key={i} style={{width: w}} />)}</colgroup>}
    <tbody>{t.rows.map((row, i) => <tr key={i} style={row.height ? {height: row.height} : undefined}>
      {row.cells.map((c, j) => (c.spacer ? <td key={j} colSpan={c.span} className="dx-sp" /> : <Cell key={j} c={c} row={row} />))}
    </tr>)}</tbody>
  </table>;
}

function Block({b, edge}) {
  if (b.type === 'p') return <Paragraph p={b} />;
  if (b.type === 'table') return <Table t={b} />;
  if (b.type === 'box') {
    return <div className={`dx-box${b.border ? ' bd' : ''}`} style={{width: b.width || undefined, minHeight: b.height || undefined}}><Blocks blocks={b.blocks} /></div>;
  }
  if (b.type === 'break') return <div className="dx-break" role="separator" aria-label="改ページ" style={edge ? {marginLeft: -edge.left, marginRight: -edge.right} : undefined} />;
  if (b.type === 'bad') return <div className="dx-bad"><span className="sv-tag weak">読めない部分</span></div>;
  return null;
}

function Blocks({blocks, edge}) {
  return blocks.map((b, i) => <Block key={i} b={b} edge={edge} />);
}

function Failed({item, message}) {
  return <div className="sv-stage"><div className="sv-none">
    <span className="sv-big">文書</span>
    <p>{message}</p>
    <a className="sv-app" download href={itemDownloadHref(item)}>アプリで開く</a>
  </div></div>;
}

export default function DocxView({item, buffer, keyRef, meta}) {
  const [state, setState] = useState({status: 'loading'});
  const [zoom, setZoom] = useState(1);
  const [stage, setStage] = useState(null);
  const width = useWidth(stage);
  useEffect(() => {
    setState({status: 'loading'});
    return later(() => {
      try {
        setState({status: 'ready', doc: openDocx(buffer)});
      } catch (error) {
        setState({status: 'error', error});
      }
    });
  }, [buffer]);
  const doc = state.status === 'ready' ? state.doc : null;
  // 紙の枠にフォーカスを当てて、上下・PageUp・PageDown でブラウザのまま紙を送れるようにする
  useEffect(() => { if (doc && stage) stage.focus({preventScroll: true}); }, [doc, stage]);
  // 紙の中身は文書が替わったときだけ作る（拡大の段を替えても描き直さない）
  const paper = useMemo(() => {
    if (!doc) return null;
    const {margin} = doc.page;
    const chunks = [];
    for (let i = 0; i < doc.blocks.length; i += CHUNK) chunks.push(doc.blocks.slice(i, i + CHUNK));
    return chunks.map((blocks, i) => <div key={i} className="dx-chunk" style={{paddingLeft: margin.left, paddingRight: margin.right}}>
      <Blocks blocks={blocks} edge={margin} />
    </div>);
  }, [doc]);
  keyRef.current = (action) => {
    if (action === 'zoom-in') { setZoom((z) => zoomStep(z, 1)); return true; }
    if (action === 'zoom-out') { setZoom((z) => zoomStep(z, -1)); return true; }
    return undefined;
  };
  const sub = <div className="sv-sub">{meta}
    <div className="sv-tools" role="group" aria-label="文書">
      {doc && <>
        <button type="button" aria-label="縮める" disabled={zoom <= ZOOM_STEPS[0]} onClick={() => setZoom((z) => zoomStep(z, -1))}>−</button>
        <span className="sv-count">{zoomLabel(zoom)}</span>
        <button type="button" aria-label="広げる" disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]} onClick={() => setZoom((z) => zoomStep(z, 1))}>＋</button>
      </>}
      <span className="sv-tag weak sv-gap">読むだけ</span>
    </div>
  </div>;
  if (state.status === 'error') {
    const message = state.error?.name === 'DocxViewError' ? state.error.message : `Word を描けませんでした${state.error?.message ? `: ${state.error.message}` : ''}`;
    return <>{sub}<Failed item={item} message={message} /></>;
  }
  if (!doc) return <>{sub}<div className="sv-stage"><p className="sv-state" role="status" aria-busy="true">読込中</p></div></>;
  const {page} = doc;
  const fit = width > PAD * 2 + 2 ? Math.min(1, (width - PAD * 2 - 2) / page.width) : 1;
  const omitted = omittedLine(doc.omitted);
  return <>
    {sub}
    {(omitted || doc.truncated) && <div className="dx-omit">
      {omitted && <span>出していないもの: {omitted}</span>}
      {doc.truncated && <span className="dx-more"><span>途中まで</span><a className="sv-app" download href={itemDownloadHref(item)}>続きはアプリで</a></span>}
    </div>}
    <div className="dx-stage" ref={setStage} role="document" aria-label={item.fileName} tabIndex={0}>
      <div className="dx-paper" style={{width: page.width, minHeight: page.height, paddingTop: page.margin.top, paddingBottom: page.margin.bottom, zoom: fit * zoom, tabSize: `${doc.tab}px`}}>
        {paper}
      </div>
    </div>
  </>;
}
