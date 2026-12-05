// 見る画面の PowerPoint（pptx・pptm）。読むだけ（入力欄も書き換えの操作も無い）。灰の面の上に白いスライドを1枚ずつ置き、大きさは原本のスライドのまま。
// 画面に収まる大きさが 100% で、− ＋ で拡大する。▲ ▼ とキー（← → PageUp PageDown Home End）でスライドをめくる。
// SourceViewer.jsx が PowerPoint を開いたときにだけ読み込む（置き場の画面の束に載せない）。読みは pptx-view-model.mjs。
// 読んだ木を React の要素として描くだけで、HTML の文字列は作らない（原本の文字はすべて文字として出る）。押せるリンクも作らない。
// 図形の形は SVG の path（React の要素）で描く。色は塗りが灰の面、線がインクか灰の罫線だけ。
// グラフ・SmartArt・複雑な図形が主のスライド（roughSlides）があり、並びの1件が PDF の写しの受け口（item.pdfCopyPath）を持てば、写しを読んで
// PDF の写しでめくる（SourceViewer.jsx の PdfView で描く。計画の手順8b・FR-CORE-DATA-078）。写しが無ければスライドの形のまま、崩れるスライドの番号を1行出す。
// 写しとスライドの形は二段目のボタンで行き来できる
import React, {useEffect, useMemo, useState} from 'react';
import {openPptx, omittedLine, geometryPath, arrowHeadPath, roughSlides, copyPageMap, copyPageOfSlide, copyNoteText} from './pptx-view-model.mjs';
import {ZOOM_STEPS, zoomStep, zoomLabel, itemDownloadHref, pageStep, overViewerLimit, copyAbsentReason} from './source-viewer-model.mjs';
import './source-viewer-pptx.css';

const PAD = 16; // .px-stage の余白（スライドを収める大きさの計算と CSS をそろえる）
const MAX_FIT = 2; // 大きな画面でも、原本の2倍より大きくは収めない
// 「読込中」が画面に描かれてから重い処理を始める（DocxView と同じ）
const later = (fn) => {
  let timer = 0;
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
  const frame = raf ? raf(() => { timer = setTimeout(fn, 0); }) : 0;
  if (!raf) timer = setTimeout(fn, 0);
  return () => { if (raf) cancelAnimationFrame(frame); clearTimeout(timer); };
};

function useBox(node) {
  const [box, setBox] = useState({width: 0, height: 0});
  useEffect(() => {
    if (!node) return undefined;
    const measure = () => setBox({width: node.clientWidth, height: node.clientHeight});
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return box;
}

// 文字の書式 → 札（同じ書式の物はモデルが同じ物を返すので、札も覚えておく）
const classes = new WeakMap();
function classOf(f) {
  let name = classes.get(f);
  if (name) return name;
  name = [f.serif ? 'rn-sf' : 'rn-ss', f.b && 'rn-b', f.i && 'rn-i', f.u === 2 ? 'rn-u2' : f.u ? 'rn-u' : '', f.s === 2 ? 'rn-s2' : f.s ? 'rn-s' : '',
    f.va && `rn-${f.va}`, f.caps === 'all' && 'rn-cap', f.caps === 'small' && 'rn-sc'].filter(Boolean).join(' ');
  classes.set(f, name);
  return name;
}
// 上付き・下付きは文字を小さくする
const runStyle = (f) => ({fontSize: f.va ? f.size * 2 / 3 : f.size});
const ALIGN = {left: 'left', center: 'center', right: 'right', justify: 'justify', distribute: 'justify'};
const tone = (line) => `var(--${line.tone === 'rule' ? 'rule' : 'ink'})`;
const DASH = {dash: (w) => `${w * 4} ${w * 3}`, dot: (w) => `${w} ${w * 2}`};

function Paragraph({p}) {
  const style = {
    textAlign: ALIGN[p.align], textAlignLast: p.align === 'distribute' ? 'justify' : undefined,
    marginInlineStart: p.marL || undefined, textIndent: p.indent || undefined,
    paddingBlockStart: p.before || undefined, paddingBlockEnd: p.after || undefined,
    lineHeight: p.line.px ? `${p.line.px}px` : p.line.mult, fontSize: p.size,
  };
  // 札のぶら下げ: 字下げが負なら、その幅を札が持つ（本文は marL から始まる）。札の方が広い（「10.」など）ときは、本文との間を少し空ける
  const hang = p.indent < 0 ? -p.indent : 0;
  return <div className="px-p" style={style}>
    {p.bullet && <span className={`px-bu ${classOf(p.bullet.f)}`} style={{fontSize: p.bullet.f.size, minWidth: hang || undefined, paddingInlineEnd: hang ? '0.3em' : undefined}}>{p.bullet.text}{hang ? '' : ' '}</span>}
    {p.runs.length ? p.runs.map((run, i) => <span key={i} className={classOf(run.f)} style={runStyle(run.f)}>{run.text}</span>) : '​'}
  </div>;
}

const Paragraphs = ({text}) => text.paragraphs.map((p, i) => <Paragraph key={i} p={p} />);

// 図形の中の文字の枠。余白・縦位置・縦書き・折り返し
function TextBox({text}) {
  const {pad} = text;
  return <div className={`px-tx ${text.anchor}${text.vert ? ` v-${text.vert}` : ''}${text.wrap ? '' : ' nw'}`}
    style={{paddingTop: pad.top, paddingRight: pad.right, paddingBottom: pad.bottom, paddingLeft: pad.left}}>
    <div className="px-tx-in"><Paragraphs text={text} /></div>
  </div>;
}

const boxStyle = (s) => ({left: s.x, top: s.y, width: s.w, height: s.h, transform: s.rot ? `rotate(${s.rot}deg)` : undefined});
const flipOf = (s) => [s.flipH && `translate(${s.w} 0) scale(-1 1)`, s.flipV && `translate(0 ${s.h}) scale(1 -1)`].filter(Boolean).join(' ') || undefined;

function Shape({s}) {
  const geometry = s.fill || s.line ? geometryPath(s.geom, s.w, s.h, s.adj) : null;
  const line = s.line;
  return <div className="px-sh" style={boxStyle(s)}>
    {geometry && <svg className="px-svg" width={Math.max(1, s.w)} height={Math.max(1, s.h)} aria-hidden="true" focusable="false">
      <g transform={flipOf(s)}>
        <path d={geometry.d} style={{
          fill: s.fill && !geometry.open ? 'var(--soft)' : 'none', stroke: line ? tone(line) : 'none', strokeWidth: line ? line.w : undefined,
          strokeDasharray: line && DASH[line.dash] ? DASH[line.dash](line.w) : undefined,
        }} />
        {line?.head && geometry.start && <path d={arrowHeadPath(geometry.start, line.w)} style={{fill: tone(line), stroke: 'none'}} />}
        {line?.tail && geometry.end && <path d={arrowHeadPath(geometry.end, line.w)} style={{fill: tone(line), stroke: 'none'}} />}
      </g>
    </svg>}
    {s.text && <TextBox text={s.text} />}
  </div>;
}

// 描かない物（外を指す画像・SVG・EMF・動画・音声・グラフ・SmartArt・埋め込み）は同じ大きさの枠と札
const Figure = ({s, label}) => <div className="px-sh px-fig" style={boxStyle(s)} role="img" aria-label={s.alt || label}><span className="sv-tag weak">{label}</span></div>;

function Picture({s}) {
  if (!s.src) return <Figure s={s} label={s.label} />;
  const c = s.crop || {l: 0, t: 0, r: 0, b: 0};
  const width = s.w / Math.max(0.01, 1 - c.l - c.r);
  const height = s.h / Math.max(0.01, 1 - c.t - c.b);
  const flip = [s.flipH && 'scaleX(-1)', s.flipV && 'scaleY(-1)'].filter(Boolean).join(' ');
  return <div className="px-sh px-pic" style={boxStyle(s)}>
    <div className="px-crop" style={flip ? {transform: flip} : undefined}>
      <img src={s.src} alt={s.alt} draggable={false} style={{left: -c.l * width, top: -c.t * height, width, height}} />
    </div>
  </div>;
}

const border = (b) => (b ? `${b.w}px solid ${tone(b)}` : undefined);
function Table({s}) {
  const width = s.cols.reduce((sum, w) => sum + w, 0);
  return <table className="px-t" style={{left: s.x, top: s.y, width: width || s.w}}>
    {s.cols.length > 0 && <colgroup>{s.cols.map((w, i) => <col key={i} style={{width: w}} />)}</colgroup>}
    <tbody>{s.rows.map((row, r) => <tr key={r} style={row.h ? {height: row.h} : undefined}>
      {row.cells.map((c, i) => <td key={i} colSpan={c.span > 1 ? c.span : undefined} rowSpan={c.rowSpan > 1 ? c.rowSpan : undefined} className={c.shade ? 'rn-sh' : undefined}
        style={{
          verticalAlign: c.anchor, paddingTop: c.pad.top, paddingRight: c.pad.right, paddingBottom: c.pad.bottom, paddingLeft: c.pad.left,
          borderTop: border(c.borders.top), borderRight: border(c.borders.right), borderBottom: border(c.borders.bottom), borderLeft: border(c.borders.left),
        }}>
        {c.text && <div className={c.vert ? `px-cv v-${c.vert}` : undefined}><Paragraphs text={c.text} /></div>}
      </td>)}
    </tr>)}</tbody>
  </table>;
}

function Item({s}) {
  if (s.t === 'shape') return <Shape s={s} />;
  if (s.t === 'pic') return <Picture s={s} />;
  if (s.t === 'table') return <Table s={s} />;
  if (s.t === 'frame') return <Figure s={s} label={s.label} />;
  return null;
}

function Slide({slide}) {
  return <>
    {slide.bad ? <div className="px-bad"><span className="sv-tag weak">読めない部分</span></div>
      : slide.shapes.map((s, i) => <Item key={i} s={s} />)}
  </>;
}

function Failed({item, message}) {
  return <div className="sv-stage"><div className="sv-none">
    <span className="sv-big">スライド</span>
    <p>{message}</p>
    <a className="sv-app" download href={itemDownloadHref(item)}>アプリで開く</a>
  </div></div>;
}

// PDF の写しを読む（崩れるスライドがあり、受け口を持つときだけ）。
// 状態: idle（読まない）・loading・ready（buffer）・none（404。無いか、受け口が返さない大きさ）・big（画面で開けない大きさ）・error（ほかの誤り）。
// 読むときは最初の描画から loading にする（スライドの形が一瞬出てから写しに替わらないように）。大きさは見出し（content-length）を先に見て、
// 上限を超えれば本文を読まずに手放す
function useCopy(request, path, enabled, attempt) {
  const [copy, setCopy] = useState({status: 'idle', key: null});
  const key = enabled ? `${path}#${attempt}` : null;
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    let active = true;
    const settle = (next) => { if (active) setCopy({...next, key}); };
    setCopy({status: 'loading', key});
    request(path, {raw: true, signal: controller.signal})
      .then((response) => {
        if (overViewerLimit(response.headers?.get?.('content-length') ?? 0)) {
          response.body?.cancel?.().catch?.(() => {});
          return null;
        }
        return response.arrayBuffer();
      })
      .then((buffer) => {
        if (!buffer || overViewerLimit(buffer.byteLength)) settle({status: 'big'});
        else settle(buffer.byteLength === 0 ? {status: 'none'} : {status: 'ready', buffer});
      })
      .catch((error) => { if (error?.name !== 'AbortError') settle(error?.status === 404 ? {status: 'none'} : {status: 'error', error}); });
    return () => { active = false; controller.abort(); };
  }, [request, path, enabled, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!enabled) return {status: 'idle'};
  return copy.key === key ? copy : {status: 'loading'};
}

// 写しで見せていないときの理由（スライドの形の帯の下の1行）
const COPY_REASON = {
  none: 'PDF の写しが無いか、画面で開けない大きさです',
  big: 'PDF の写しは大きすぎて画面では開けません',
  failed: 'PDF の写しを描けなかったので、スライドの形で見せています',
  error: 'PDF の写しを読めませんでした',
};

const numbersText = (numbers) => `${numbers.join('・')}枚目`;

export default function PptxView({item, buffer, keyRef, meta, request = null, PdfView = null}) {
  const [state, setState] = useState({status: 'loading'});
  const [zoom, setZoom] = useState(1);
  const [at, setAt] = useState(0);
  const [stage, setStage] = useState(null);
  const box = useBox(stage);
  useEffect(() => {
    setState({status: 'loading'});
    setAt(0);
    return later(() => {
      try {
        setState({status: 'ready', deck: openPptx(buffer)});
      } catch (error) {
        setState({status: 'error', error});
      }
    });
  }, [buffer]);
  const deck = state.status === 'ready' ? state.deck : null;
  const rough = useMemo(() => (deck ? roughSlides(deck) : []), [deck]);
  const [attempt, setAttempt] = useState(0);
  const copy = useCopy(request, item.pdfCopyPath, Boolean(rough.length && item.pdfCopyPath && request && PdfView), attempt);
  // 写しがあるときは写しでめくる。「スライドで見る」を押したら、この原本を開いている間はスライドの形のまま
  const [shapes, setShapes] = useState(false);
  // 写しを描けなかった（壊れた PDF）ときはスライドの形に戻す。写しのページの数は、スライドの番号と結べるかを決めるのに使う
  const [failed, setFailed] = useState(false);
  const [pdfPages, setPdfPages] = useState(0);
  const total = deck ? deck.slides.length : 0;
  const slide = deck && total ? deck.slides[Math.min(at, total - 1)] : null;
  // スライドの枠にフォーカスを当てて、拡大したときに上下でブラウザのまま送れるようにする
  useEffect(() => { if (deck && stage) stage.focus({preventScroll: true}); }, [deck, stage]);
  useEffect(() => { if (stage) { stage.scrollTop = 0; stage.scrollLeft = 0; } }, [at, stage]);
  // スライドの中身はスライドが替わったときだけ作る（拡大の段を替えても描き直さない）
  const content = useMemo(() => (slide ? <Slide slide={slide} /> : null), [slide]);
  const go = (to) => setAt((now) => (to === 'first' ? 0 : to === 'last' ? Math.max(0, total - 1) : pageStep(now + 1, to, total) - 1));
  keyRef.current = (action) => {
    if (action === 'zoom-in') { setZoom((z) => zoomStep(z, 1)); return true; }
    if (action === 'zoom-out') { setZoom((z) => zoomStep(z, -1)); return true; }
    if (action === 'slide-prev') { go(-1); return true; }
    if (action === 'slide-next') { go(1); return true; }
    if (action === 'slide-first') { go('first'); return true; }
    if (action === 'slide-last') { go('last'); return true; }
    return undefined;
  };
  const hasCopy = copy.status === 'ready' && !failed;
  const showPdf = hasCopy && !shapes;
  // 写しのページとスライドが結べるときだけ（表示するスライドの順に当てる）、ページを外（スライドの位置 at）で持ち、行き来で位置を引き継ぐ
  const map = useMemo(() => copyPageMap(deck, pdfPages), [deck, pdfPages]);
  // 写しは一度開いたら、スライドの形を見せている間も隠して持ち続ける（行き来で pdf.js に読み直させない）
  const pdf = hasCopy && <PdfView item={item} buffer={copy.buffer} keyRef={keyRef} copy active={showPdf}
    page={map ? copyPageOfSlide(map, at) : null} onPageChange={map ? (n) => setAt(map[Math.min(Math.max(1, n), map.length) - 1]) : null}
    onPages={setPdfPages} onFail={() => setFailed(true)}
    tools={<button type="button" className="sv-gap" onClick={() => setShapes(true)}>スライドで見る</button>}
    note={(pages) => <div className="px-omit px-copy"><span className="sv-tag">PDF の写し</span><span>{copyNoteText(rough, copyPageMap(deck, pages))}</span></div>} />;
  // スライドの形（写しで見せていないとき）。写しの PdfView はいつも同じ位置（1つ目の子）に置き、行き来で作り直さない
  const slidesPart = () => {
    const index = Math.min(at, Math.max(0, total - 1));
    const sub = <div className="sv-sub">{meta}
      <div className="sv-tools" role="group" aria-label="スライド">
        {total > 0 && <>
          <button type="button" aria-label="前のスライド" disabled={index <= 0} onClick={() => go(-1)}>▲</button>
          <span className="sv-count" aria-live="polite">{index + 1} / {total}</span>
          <button type="button" aria-label="次のスライド" disabled={index >= total - 1} onClick={() => go(1)}>▼</button>
          <button type="button" className="sv-gap" aria-label="縮める" disabled={zoom <= ZOOM_STEPS[0]} onClick={() => setZoom((z) => zoomStep(z, -1))}>−</button>
          <span className="sv-count">{zoomLabel(zoom)}</span>
          <button type="button" aria-label="広げる" disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]} onClick={() => setZoom((z) => zoomStep(z, 1))}>＋</button>
        </>}
        {slide?.hidden && <span className="sv-tag sv-gap">非表示</span>}
        <span className="sv-tag weak sv-gap">読むだけ</span>
        {hasCopy && <button type="button" className="sv-gap" onClick={() => setShapes(false)}>PDF で見る</button>}
      </div>
    </div>;
    if (state.status === 'error') {
      const message = state.error?.name === 'PptxViewError' ? state.error.message : `PowerPoint を描けませんでした${state.error?.message ? `: ${state.error.message}` : ''}`;
      return <>{sub}<Failed item={item} message={message} /></>;
    }
    if (!deck || copy.status === 'loading') return <>{sub}<div className="sv-stage"><p className="sv-state" role="status" aria-busy="true">読込中</p></div></>;
    if (!slide) return <>{sub}<Failed item={item} message="スライドがありません" /></>;
    const {width, height} = deck.size;
    const fit = box.width > PAD * 2 + 2 && box.height > PAD * 2 + 2
      ? Math.min(MAX_FIT, (box.width - PAD * 2 - 2) / width, (box.height - PAD * 2 - 2) / height) : 1;
    const omitted = omittedLine(deck.omitted);
    // 崩れるスライドがあるのに写しで見せていないとき、その番号と、写しが無い・読めない・作らない理由を「出していないもの」と同じ1行に出す
    // （写しがあって利用者が「スライドで見る」を選んだときは出さない）
    const reason = failed ? COPY_REASON.failed : COPY_REASON[copy.status] || (!item.pdfCopyPath ? copyAbsentReason(item) : null);
    const roughNote = rough.length > 0 && !hasCopy && <span className="px-copy">
      <span>形が崩れるスライド: {numbersText(rough)}</span>
      {reason && <span>{reason}</span>}
      {copy.status === 'error' && !failed && copy.error?.status !== 403 && <button type="button" onClick={() => setAttempt((n) => n + 1)}>再読込</button>}
    </span>;
    return <>
      {sub}
      {(roughNote || omitted || deck.truncated) && <div className="px-omit">
        {roughNote}
        {omitted && <span>出していないもの: {omitted}</span>}
        {deck.truncated && <span className="px-more"><span>途中まで</span><a className="sv-app" download href={itemDownloadHref(item)}>続きはアプリで</a></span>}
      </div>}
      <div className="px-stage" ref={setStage} tabIndex={0}>
        <div className="px-slide" role="group" aria-label={`${item.fileName} の ${slide.number}枚目`} style={{width, height, zoom: Math.max(0.05, fit) * zoom}}>
          {content}
        </div>
      </div>
    </>;
  };
  return <>{pdf || null}{showPdf ? null : slidesPart()}</>;
}
