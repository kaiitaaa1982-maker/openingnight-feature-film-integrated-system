// 見る画面。原本を画面いっぱいに重ねて出す（計画 plans/2026-11-22-source-viewer.md の判断4・モック 02-miru.html の A）。
// 置き場（SourceTree.jsx）と許可申請（Permits.jsx）から使う。上の帯に 閉じる・ファイル名・n / N・前へ・次へ・アプリで開く。
// 中身は今ある受け口（/api/source-documents/<id>/content。16MiB 以下は SHA-256 を照らしてから返し、大きい原本は流して返す）から読む。動画は中身を読まず、受け口の URL を再生に渡す（手順4c）。種類は拡張子で決め（source-viewer-model.mjs）、
// 画像は data: の URL（CSP の img-src が 'self' と data: だけなので blob: は使えない）、PDF は pdf.js（台本の構造化と同じ読み込み方）で描く。
// Excel（xlsx・xlsm）は XlsxView.jsx、Word（docx・docm）は DocxView.jsx、PowerPoint（pptx・pptm）は PptxView.jsx を開いたときに読み込んで、読むだけで描く（手順5・6・6b）。
// グラフ・SmartArt・複雑な図形が主のスライドがある PowerPoint は、PptxView.jsx が PDF の写し（view.pdf）を読み、ここの PdfView で描く（手順8b）。
// HTML・SVG の原本は描かない。描けない種類は「アプリで開く」を出す。
// 頁: 並びの1件が startPage を持てば、PDF をその頁から描く（条件の下書きの条項・頁から開くとき）。
// 版（手順4b）: 開いた画面が revision を渡したときだけ、「アプリで開く」の隣に「直した版を置く」（置ける原本だけ）と版の帯（前の版・版 i / N・新しい版）、
// 置き換えられた版に「旧版・新しい版があります」を出し、見る画面に落としたファイルを受ける。渡さない画面は今までどおり。
import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {Notice} from '../ui/Notice.jsx';
import {fileTypeOf, parseItemId} from './source-tree-model.mjs';
import {
  ZOOM_STEPS, viewerPlan, viewerMaxBytes, viewerPosition, itemContentPath, itemDownloadHref, itemStreamHref, viewerStreams, overViewerLimit,
  zoomStep, zoomLabel, rotateStep, fitScale, pageStep, viewerKeyAction, pdfOpenOptions, pdfAnnotationMode, pdfRenderScale,
} from './source-viewer-model.mjs';
import SourceRevision from './SourceRevision.jsx';
import {dropProblem} from './source-revision-model.mjs';
import './source-viewer.css';

const BASE = import.meta.env?.BASE_URL || '/';
const PAD = 16; // .sv-fit の余白（写真を収める大きさの計算と CSS をそろえる）
const PDF_MAX_WIDTH = 1100;
const size = (bytes) => bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
const MESSAGES = {
  type: 'この種類は画面の中ではまだ見られません',
  unsafe: 'この種類は画面の中では開きません',
  image: '画像を描けませんでした',
  video: 'この動画は画面の中では再生できません',
};
const sizeMessage = (item) => `${viewerMaxBytes(item) / 1024 / 1024}MB を超えるので画面の中では開きません`;

// pdf.js は見る画面で PDF を開いたときに読む（置き場の画面の束に載せない）。失敗した読み込みは持ち続けない
let pdfjsPromise = null;
function loadPdfjs() {
  pdfjsPromise ||= import('pdfjs-dist/legacy/build/pdf.mjs').then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    return pdfjs;
  }).catch((error) => {
    pdfjsPromise = null;
    throw error;
  });
  return pdfjsPromise;
}

function useBoxSize(node) {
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

// 中身を読む（描く種類のときだけ）。切り替え・閉じるときは読みかけを止める
function useContent(request, path, enabled, attempt) {
  const [state, setState] = useState({status: enabled ? 'loading' : 'idle'});
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    let active = true;
    setState({status: 'loading'});
    request(path, {raw: true, signal: controller.signal})
      .then((response) => response.arrayBuffer())
      .then((buffer) => { if (active) setState(overViewerLimit(buffer.byteLength) ? {status: 'big'} : {status: 'ready', buffer}); })
      .catch((error) => { if (active && error?.name !== 'AbortError') setState({status: 'error', error}); });
    return () => { active = false; controller.abort(); };
  }, [request, path, enabled, attempt]);
  return state;
}

function Meta({item}) {
  return <div className="sv-meta">
    <span className="sv-tag weak">{fileTypeOf(item)}</span>
    {item.tag && <span className="sv-tag">{item.tag}</span>}
    {item.byteLength != null && Number.isFinite(Number(item.byteLength)) && <span className="num">{size(Number(item.byteLength))}</span>}
  </div>;
}

// 画面の中で描かないとき。種類の札と、目立たせた「アプリで開く」
function Fallback({item, message}) {
  return <div className="sv-none">
    <span className="sv-big">{fileTypeOf(item)}</span>
    <p>{message}</p>
    <a className="sv-app" download href={itemDownloadHref(item)}>アプリで開く</a>
  </div>;
}

function ImageView({item, buffer, mediaType, keyRef}) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  const [natural, setNatural] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [stage, setStage] = useState(null);
  const box = useBoxSize(stage);
  useEffect(() => {
    let active = true;
    const reader = new FileReader();
    reader.onload = () => { if (active) setSrc(String(reader.result)); };
    reader.onerror = () => { if (active) setFailed(true); };
    reader.readAsDataURL(new Blob([buffer], {type: mediaType}));
    return () => { active = false; if (reader.readyState === 1) reader.abort(); setSrc(null); };
  }, [buffer, mediaType]);
  keyRef.current = (action) => {
    if (action === 'zoom-in') setZoom((z) => zoomStep(z, 1));
    else if (action === 'zoom-out') setZoom((z) => zoomStep(z, -1));
  };
  const scale = natural ? fitScale({...natural, rotation, boxWidth: box.width - PAD * 2, boxHeight: box.height - PAD * 2}) * zoom : 0;
  const width = natural ? Math.max(1, Math.round(natural.width * scale)) : 0;
  const height = natural ? Math.max(1, Math.round(natural.height * scale)) : 0;
  const side = rotation % 180 !== 0;
  const shown = src && !failed;
  return <>
    <div className="sv-sub"><Meta item={item} />
      {shown && <div className="sv-tools" role="group" aria-label="写真">
        <button type="button" aria-label="縮める" disabled={zoom <= ZOOM_STEPS[0]} onClick={() => setZoom((z) => zoomStep(z, -1))}>−</button>
        <span className="sv-count">{zoomLabel(zoom)}</span>
        <button type="button" aria-label="広げる" disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]} onClick={() => setZoom((z) => zoomStep(z, 1))}>＋</button>
        <button type="button" className="sv-gap" onClick={() => setRotation(rotateStep)}>回転</button>
        <button type="button" className="sv-gap" disabled={zoom === 1 && rotation === 0} onClick={() => { setZoom(1); setRotation(0); }}>戻す</button>
      </div>}
    </div>
    <div className="sv-stage" data-dark={shown ? 'true' : undefined} ref={setStage}>
      {failed ? <Fallback item={item} message={MESSAGES.image} />
        : !src ? <p className="sv-state" role="status" aria-busy="true">読込中</p>
          : <div className="sv-fit"><div className="sv-photo" style={{width: side ? height : width, height: side ? width : height}}>
            <img src={src} alt={item.fileName} draggable={false} style={{width, height, transform: `translate(-50%, -50%) rotate(${rotation}deg)`}}
              onLoad={(event) => setNatural({width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight})}
              onError={() => setFailed(true)} />
          </div></div>}
    </div>
  </>;
}

function PdfPage({doc, page, width, label, annotationMode, onRendered}) {
  const canvasRef = useRef(null);
  useEffect(() => {
    if (!doc || !width) return undefined;
    let cancelled = false;
    let task = null;
    (async () => {
      const pdfPage = await doc.getPage(page);
      if (cancelled) return;
      const base = pdfPage.getViewport({scale: 1});
      const ratio = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
      // canvas の辺は PDF_CANVAS_MAX_PX まで（極端に縦長のページで固まらない）。見た目の大きさは CSS の幅と縦横の比で保つ
      const viewport = pdfPage.getViewport({scale: pdfRenderScale({width, baseWidth: base.width, baseHeight: base.height, ratio})});
      const canvas = canvasRef.current;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.width = `${width}px`;
      canvas.style.aspectRatio = `${base.width} / ${base.height}`;
      task = pdfPage.render({canvas, canvasContext: canvas.getContext('2d'), viewport, annotationMode});
      await task.promise;
      if (!cancelled) onRendered(null);
    })().catch((error) => {
      if (!cancelled && error?.name !== 'RenderingCancelledException') onRendered(error);
    });
    return () => {
      cancelled = true;
      task?.cancel?.();
    };
  }, [doc, page, width, annotationMode]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={canvasRef} className="sv-page" role="img" aria-label={label} />;
}

// copy: PowerPoint の PDF の写し（PptxView.jsx が渡す。手順8b）。注釈を描かず、← → PageUp PageDown Home End でページを送る（PowerPoint のキーのまま）。
// tools・note は PowerPoint の画面が足す切り替えのボタンと、写しで見せている理由の1行（note はページの数を受ける関数でもよい）。
// active が false の間は描かず（隠す）、キーも受けない（PowerPoint の画面がスライドの形を見せている間も、読んだ PDF を持ち続けるため）。
// page・onPageChange を渡すと、ページは外が持つ（スライドの番号と結べる写しで、行き来しても位置を引き継ぐ）。
// onPages は開けたときのページの数、onFail は開けなかったとき（壊れた写し）に呼ぶ
function PdfView({item, buffer, keyRef, copy = false, tools = null, note = null, active = true, page: outerPage = null, onPageChange = null, onPages = null, onFail = null}) {
  const [state, setState] = useState({kind: 'loading'});
  const [doc, setDoc] = useState(null);
  // 開いた画面が頁を指したとき（item.startPage。ロイヤリティの条件の下書きの条項・頁）はその頁から。頁の数を超えたら最後の頁
  const [ownPage, setOwnPage] = useState(() => (Number.isSafeInteger(item?.startPage) && item.startPage > 0 ? item.startPage : 1));
  const controlled = Number.isSafeInteger(outerPage) && outerPage > 0 && Boolean(onPageChange);
  const page = controlled ? outerPage : ownPage;
  const setPage = (next) => {
    const value = typeof next === 'function' ? next(page) : next;
    if (controlled) onPageChange(value); else setOwnPage(value);
  };
  const [renderError, setRenderError] = useState(null);
  const [stage, setStage] = useState(null);
  const box = useBoxSize(stage);
  useEffect(() => {
    let cancelled = false;
    let task = null;
    setState({kind: 'loading'});
    setDoc(null);
    loadPdfjs().then((pdfjs) => {
      if (cancelled) return null;
      // 設定は pdfOpenOptions（スクリプトと注釈の層を使わない）。中身は写して渡す（pdf.js が worker へ渡すと元の ArrayBuffer は使えなくなる）
      task = pdfjs.getDocument({data: new Uint8Array(buffer.slice(0)), ...pdfOpenOptions(BASE)});
      return task.promise.then((loaded) => ({loaded, annotationMode: pdfAnnotationMode(copy, pdfjs.AnnotationMode)}));
    }).then((opened) => {
      if (!opened) return;
      const {loaded, annotationMode} = opened;
      if (cancelled) { loaded.destroy(); return; }
      setDoc(loaded);
      setOwnPage((p) => Math.min(Math.max(1, p), loaded.numPages));
      setState({kind: 'ready', pages: loaded.numPages, annotationMode});
      onPages?.(loaded.numPages);
    }).catch((error) => {
      if (cancelled) return;
      setState({kind: 'error', message: error?.message || ''});
      onFail?.(error);
    });
    return () => {
      cancelled = true;
      task?.destroy?.();
    };
  }, [buffer]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = state.kind === 'ready' ? state.pages : 0;
  const go = (direction) => {
    setPage((p) => pageStep(p, direction, pages));
    setRenderError(null);
    if (stage) stage.scrollTop = 0;
  };
  const jump = (to) => {
    setPage(to === 'first' ? 1 : Math.max(1, pages));
    setRenderError(null);
    if (stage) stage.scrollTop = 0;
  };
  if (active) keyRef.current = (action) => {
    if (action === 'page-prev' || (copy && action === 'slide-prev')) go(-1);
    else if (action === 'page-next' || (copy && action === 'slide-next')) go(1);
    else if (copy && action === 'slide-first') jump('first');
    else if (copy && action === 'slide-last') jump('last');
  };
  const width = active ? Math.max(0, Math.min(PDF_MAX_WIDTH, box.width - PAD * 2)) : 0;
  const shown = Math.min(Math.max(1, page), Math.max(1, pages));
  const label = copy ? `${item.fileName} の PDF の写しの ${shown}ページ` : `${item.fileName} の ${shown}ページ`;
  // 隠している間（active が false）も中身は持ち続ける（display: contents の入れ物を hidden にするだけ）
  return <div className="sv-pdf" hidden={!active}>
    <div className="sv-sub"><Meta item={item} />
      {(pages > 0 || tools) && <div className="sv-tools" role="group" aria-label="ページ">
        {pages > 0 && <>
          <button type="button" aria-label="前のページ" disabled={shown <= 1} onClick={() => go(-1)}>▲</button>
          <span className="sv-count" aria-live={copy ? 'polite' : undefined}>{shown} / {pages}</span>
          <button type="button" aria-label="次のページ" disabled={shown >= pages} onClick={() => go(1)}>▼</button>
        </>}
        {tools}
      </div>}
    </div>
    {typeof note === 'function' ? note(pages) : note}
    <div className="sv-stage" ref={setStage}>
      {state.kind === 'loading' && <p className="sv-state" role="status" aria-busy="true">読込中</p>}
      {state.kind === 'error' && <div className="sv-none"><Notice tone="error" compact message={`PDF を描けませんでした${state.message ? `: ${state.message}` : ''}`} />
        <a className="sv-app" download href={itemDownloadHref(item)}>アプリで開く</a></div>}
      {state.kind === 'ready' && <div className="sv-fit">
        {renderError && <Notice tone="error" compact message={`${shown}ページを描けませんでした: ${renderError.message || ''}`} />}
        <PdfPage doc={doc} page={shown} width={width} label={label} annotationMode={state.annotationMode} onRendered={setRenderError} />
      </div>}
    </div>
  </div>;
}

// 動画。中身を読まず、受け口の URL をブラウザの再生に渡す（受け口が Range に応えるので、早送りした先だけを読む）。
// 再生の操作はブラウザの部品（再生・止める・早送り・音・全画面）。← → は前後のファイル（部品にフォーカスがあるときは部品が受ける）
function VideoView({item}) {
  const [failed, setFailed] = useState(false);
  return <>
    <div className="sv-sub"><Meta item={item} /></div>
    <div className="sv-stage" data-dark={failed ? undefined : 'true'}>
      {failed ? <Fallback item={item} message={MESSAGES.video} />
        : <div className="sv-fit sv-fill"><video className="sv-video" src={itemStreamHref(item)} controls preload="metadata" playsInline
          aria-label={item.fileName} onError={() => setFailed(true)} /></div>}
    </div>
  </>;
}

// Excel・Word・PowerPoint の描き方は、開いたときに読み込む（読みと描き方を置き場の画面の束に載せない）。失敗した読み込みは持ち続けない
// extra: 描き方へ渡す部品（PowerPoint の画面が PDF の写しを描くのに、この画面の PdfView を使う）
function lazyView(importView, failMessage, extra = null) {
  let viewPromise = null;
  const loadView = () => {
    viewPromise ||= importView().then((module) => module.default).catch((error) => {
      viewPromise = null;
      throw error;
    });
    return viewPromise;
  };
  return function LazyView({item, buffer, keyRef, request}) {
    const [state, setState] = useState({status: 'loading'});
    useEffect(() => {
      let active = true;
      loadView().then((View) => { if (active) setState({status: 'ready', View}); })
        .catch((error) => { if (active) setState({status: 'error', error}); });
      return () => { active = false; };
    }, []);
    const meta = <Meta item={item} />;
    if (state.status === 'ready') return <state.View item={item} buffer={buffer} keyRef={keyRef} meta={meta} request={request} {...extra} />;
    return <><div className="sv-sub">{meta}</div><div className="sv-stage">
      {state.status === 'error' ? <Fallback item={item} message={failMessage} />
        : <p className="sv-state" role="status" aria-busy="true">読込中</p>}
    </div></>;
  };
}
const XlsxLoader = lazyView(() => import('./XlsxView.jsx'), '表の画面を読み込めませんでした');
const DocxLoader = lazyView(() => import('./DocxView.jsx'), '文書の画面を読み込めませんでした');
const PptxLoader = lazyView(() => import('./PptxView.jsx'), 'スライドの画面を読み込めませんでした', {PdfView});

// 種類ごとの描き方（viewerPlan の mode と同じ名前）
const VIEWS = {image: ImageView, pdf: PdfView, xlsx: XlsxLoader, docx: DocxLoader, pptx: PptxLoader, video: VideoView};

function ViewerBody({item, request, keyRef}) {
  const plan = viewerPlan(item);
  const View = VIEWS[plan.mode] || null;
  const [attempt, setAttempt] = useState(0);
  const streams = viewerStreams(plan.mode);
  const content = useContent(request, itemContentPath(item), Boolean(View) && !streams, attempt);
  keyRef.current = null;
  const sub = <div className="sv-sub"><Meta item={item} /></div>;
  if (!View) return <>{sub}<div className="sv-stage"><Fallback item={item} message={plan.reason === 'size' ? sizeMessage(item) : MESSAGES[plan.reason] || MESSAGES.type} /></div></>;
  // 原本ごとに作り直す（前の動画の失敗の表示を次の動画へ持ち越さない）
  if (streams) return <View key={item.id} item={item} keyRef={keyRef} />;
  if (content.status === 'big') return <>{sub}<div className="sv-stage"><Fallback item={item} message={sizeMessage(item)} /></div></>;
  // Google の文書の写しがまだ置き場に無い（同期の道具が作る前・作れなかった）。読み直しても同じなので、状態と次に起きることだけを出す
  if (content.status === 'error' && content.error?.status === 404 && item.gdrive) {
    return <>{sub}<div className="sv-stage"><div className="sv-none"><span className="sv-big">{fileTypeOf(item)}</span>
      <p>写しがまだありません。次の同期で写しができると、ここで見られます</p></div></div></>;
  }
  if (content.status === 'error') {
    return <>{sub}<div className="sv-stage"><div className="sv-none">
      {/* 権限が無い（403）ときは読み直しても同じなので、読み直しのボタンを出さない */}
      <Notice error={content.error} onRetry={content.error?.status === 403 ? undefined : () => setAttempt((n) => n + 1)} retryLabel="再読込" />
    </div></div></>;
  }
  if (content.status !== 'ready') return <>{sub}<div className="sv-stage"><p className="sv-state" role="status" aria-busy="true">読込中</p></div></>;
  return <View item={item} buffer={content.buffer} mediaType={plan.mediaType} keyRef={keyRef} request={request} />;
}

// 版の帯（版が2つ以上のときだけ）。前の版・何版目か・新しい版
function VersionBar({versions, onMove}) {
  if (!versions || versions.total < 2) return null;
  return <div className="sv-versions" role="group" aria-label="版">
    <button type="button" onClick={() => onMove(versions.previousId)} disabled={versions.previousId == null}>前の版</button>
    <span className="sv-count" aria-label="版の位置">版 {versions.index + 1} / {versions.total}</span>
    <button type="button" onClick={() => onMove(versions.nextId)} disabled={versions.nextId == null}>新しい版</button>
  </div>;
}

// 版の一覧（版が2つ以上のときだけ。新しい順）。いま開いている版は太字、ほかは押すとその版を開く（会社ルートの plans/2026-11-30-business-data-versions.md の Q4 案2）
function VersionList({rows, onMove}) {
  if (!rows || rows.length < 2) return null;
  return <details className="sv-version-list" open>
    <summary>版の一覧</summary>
    <table>
      <thead><tr><th scope="col">版</th><th scope="col">日付</th><th scope="col" className="sv-num">大きさ</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id} aria-current={row.current ? 'true' : undefined}>
        <td>{row.current ? row.number : <button type="button" className="sv-version-open" onClick={() => onMove(row.id)} aria-label={`版 ${row.number} を開く`}>{row.number}</button>}</td>
        <td>{row.receivedOn ? row.receivedOn.replace(/-/g, '/') : ''}</td>
        <td className="sv-num">{row.byteLength == null ? '' : size(row.byteLength)}</td>
      </tr>)}</tbody>
    </table>
  </details>;
}

// 置き換えられた版の1行。newer.id があれば見る画面の中で移り、href があればその画面（原本の置き場）へ（onOpen があれば外枠の移り方で）、どちらも無ければ知らせだけ
function NewerLine({newer, onMove}) {
  return <div className="sv-newer" role="status">
    <span className="sv-tag">旧版</span><span className="sv-newer-text">新しい版があります</span>
    {newer.id != null ? <button type="button" className="sv-primary" onClick={() => onMove(newer.id)}>新しい版へ</button>
      : newer.href ? <a className="sv-app" href={newer.href} onClick={(event) => {
        if (!newer.onOpen || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        newer.onOpen();
      }}>新しい版へ</a> : null}
  </div>;
}

// items: [{id, fileName, byteLength, kind?, mediaType?, tag?}]（今の並び）。前へ・次へはこの並びの中で移り、端で止まる。
// revision: null（版を扱わない）か {stateOf(item) → {versions, blocker, newer}, onOpenVersion(id), onRevised(新しい版の id, 前の版の id), onOpenExisting?(id), onSettled(), notice?, onNoticeRetry?}。
//   versions は versionsOf の形か null、blocker は置けない理由（置けるなら null）、newer は置き換えられた版のとき {id?, href?}（最新の版でなければ null）
export default function SourceViewer({items, currentId, request, onMove, onClose, revision = null}) {
  const position = viewerPosition(items, currentId);
  return position ? <ViewerDialog position={position} request={request} onMove={onMove} onClose={onClose} revision={revision} /> : null;
}

function ViewerDialog({position, request, onMove, onClose, revision}) {
  const dialogRef = useRef(null);
  const keyRef = useRef(null);
  const closed = useRef(false);
  const titleId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = typeof document !== 'undefined' ? document.activeElement : null;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    // showModal で後ろの画面を操作できなくする（フォーカスも読み上げも抜けない）。無い古いブラウザでは開いた形だけにする
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    return () => {
      root.style.overflow = overflow;
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
    };
  }, []);
  const {current, prev, next, index, total} = position;
  const close = () => { if (closed.current) return; closed.current = true; onClose(); };
  const takeRef = useRef(null);
  const [revising, setRevising] = useState(false);
  const [dropped, setDropped] = useState(null); // 閉じていたときに落とされ、開いて受け取るファイル
  const [dropNote, setDropNote] = useState(null);
  const state = revision ? revision.stateOf(current) : null;
  const revisable = Boolean(state && !state.blocker);
  // 別の原本・版へ移ったら「直した版を置く」を閉じる（送っている途中なら止まる。SourceRevision）
  useEffect(() => { setRevising(false); setDropped(null); setDropNote(null); }, [current.id]);
  // ファイルを落とすと、ブラウザはそのファイルを開かず（見る画面から抜けない）、置ける版なら「直した版を置く」を開いてそのファイルを受ける。
  // 開いていればそのまま受ける。置けない・2つ以上のときは理由を1行出して何も送らない。revision の無い画面では受けない（今までどおり）
  const onDragOver = (event) => { if ([...(event.dataTransfer?.types || [])].includes('Files')) event.preventDefault(); };
  const onDrop = (event) => {
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    event.preventDefault();
    const note = dropProblem(files.length) || state.blocker;
    setDropNote(note);
    if (note) return;
    if (revising && takeRef.current) takeRef.current(files[0]);
    else { setDropped(files[0]); setRevising(true); }
  };
  const plan = viewerPlan(current);
  const onKeyDown = (event) => {
    // 動画の再生の部品にフォーカスがあるときは、← → を部品（早送り・巻き戻し）に任せる
    if (event.defaultPrevented || event.target?.tagName === 'VIDEO') return;
    const action = viewerKeyAction(event, plan.mode);
    if (!action) return;
    if (action === 'prev') { if (prev) onMove(prev.id); }
    else if (action === 'next') { if (next) onMove(next.id); }
    else {
      // 描き方が false を返したら（文字を選んでのコピーなど）ブラウザに任せる。コピーは描き方が受けたときだけ止める
      const handled = keyRef.current ? keyRef.current(action) : undefined;
      if (handled === false || (action === 'copy' && handled !== true)) return;
    }
    event.preventDefault();
  };
  // キーは document で受ける。端に着いて押せなくなったボタンはフォーカスを失い（body へ落ちる）、dialog に付けた受け口にはキーが届かなくなるため
  const keyHandler = useRef(onKeyDown);
  keyHandler.current = onKeyDown;
  useEffect(() => {
    const handle = (event) => keyHandler.current(event);
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, []);
  return createPortal(
    <dialog ref={dialogRef} className="sv" role="dialog" aria-modal="true" aria-label="見る" aria-describedby={titleId}
      onCancel={(event) => { event.preventDefault(); close(); }} onClose={close}
      onDragOver={state ? onDragOver : undefined} onDrop={state ? onDrop : undefined}>
      <div className="sv-band">
        <button type="button" onClick={close}>閉じる</button>
        <div className="sv-name"><h2 id={titleId} title={current.fileName}>{current.fileName}</h2><span className="sv-pos">{index + 1} / {total}</span></div>
        <div className="sv-files">
          <button type="button" aria-label="前のファイル" disabled={!prev} onClick={() => prev && onMove(prev.id)}>◀</button>
          <button type="button" aria-label="次のファイル" disabled={!next} onClick={() => next && onMove(next.id)}>▶</button>
        </div>
        <a className="sv-app" download href={itemDownloadHref(current)}>アプリで開く</a>
        {revisable && <button type="button" className="sv-revise-open" aria-expanded={revising}
          onClick={() => { setDropped(null); setDropNote(null); setRevising((v) => !v); }}>直した版を置く</button>}
        {state && <VersionBar versions={state.versions} onMove={revision.onOpenVersion} />}
      </div>
      {state?.newer && <NewerLine newer={state.newer} onMove={revision.onOpenVersion} />}
      {state?.versionRows && <VersionList rows={state.versionRows} onMove={revision.onOpenVersion} />}
      {dropNote && <p className="sv-note" role="alert"><span className="sv-tag">!</span>{dropNote}</p>}
      {revision?.notice && <p className="sv-note" role="alert"><span className="sv-tag">!</span>{revision.notice.text}
        {revision.notice.retry && revision.onNoticeRetry && <button type="button" onClick={revision.onNoticeRetry}>再読込</button>}</p>}
      {revising && revisable && <SourceRevision key={`revise-${current.id}`} document={current} request={request} takeRef={takeRef} initialFile={dropped}
        onRevised={(id) => { setRevising(false); revision.onRevised(id, current.id); }} onOpen={revision.onOpenExisting || null} onSettled={revision.onSettled}
        onClose={() => { setRevising(false); setDropped(null); }} />}
      <ViewerBody key={current.id} item={current} request={request} keyRef={keyRef} />
    </dialog>,
    document.body,
  );
}

// 開いている原本を URL の条件（既定 open）に残す。開くと履歴に積み（戻るで閉じる）、前後は積まずに替え、閉じるは積んだ分を戻る。
// 外枠が無いとき（試験・単独の表示）は手元の状態で動く
export function useViewerParam(shell, key = 'open') {
  const [local, setLocal] = useState(null);
  const pushed = useRef(false);
  const raw = shell.isFallback ? local : shell.getParam(key, null);
  const id = parseItemId(raw);
  useEffect(() => { if (!id) pushed.current = false; }, [id]);
  const set = (value, replace) => {
    setLocal(value);
    shell.setParam(key, value == null ? null : String(value), {replace});
  };
  return {
    id,
    open: (next) => { pushed.current = !shell.isFallback && !id; set(next, Boolean(id)); },
    move: (next) => set(next, true),
    close: () => {
      if (pushed.current && typeof window !== 'undefined') { pushed.current = false; window.history.back(); return; }
      set(null, true);
    },
  };
}
