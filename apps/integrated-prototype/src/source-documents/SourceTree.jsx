import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Notice} from '../ui/Notice.jsx';
import {buildSearch} from '../shell/url-state.mjs';
import {useShell} from '../shell/context.mjs';
import {buildSourceTree, previousLinkNote, previousLinkTag, addTargetLocation, folderTrail, folderEntries, folderOfDocument, sortEntries, nextSort, fileTypeOf, parseItemId, FOLDER_TYPE} from './source-tree-model.mjs';
import {thumbnailSources, isThumbSource} from './derived-copy-model.mjs';
import {uploadFolders, defaultUploadFolder, uploadName, uploadKind, uploadRequestPath, uploadProblem, newFolderSegments, uploadTarget, sha256HexOfBlob} from './source-upload-model.mjs';
import SourceViewer, {useViewerParam} from './SourceViewer.jsx';
import {viewerFiles, viewerItemOf} from './source-viewer-model.mjs';
import {versionsOf, versionInPlace, versionRows, revisionBlocker, requestGenerations} from './source-revision-model.mjs';
import './source-tree.css';

const KINDS = {sales_report: '売上報告', contract: '契約', estimate: '見積', invoice: '請求', receipt: '領収',
  bank_statement: '口座明細', schedule: '予定', script: '台本', budget: '予算', planning_deck: '企画書',
  delivery_guide: '納品', media: '映像', image: '画像', audio: '音声', other: 'その他'};
const size = (bytes) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
  : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
    : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
const day = (value) => value ? String(value).slice(0, 10).replace(/-/g, '/') : '';
const contentHref = (id) => `/api/source-documents/${id}/content`;
// 開く先。Google の文書の目印は写し（無ければ受け口が「写しがありません」）
const openHref = (item) => viewerItemOf(item).downloadHref?.replace(/\?download=1$/, '') || contentHref(item.id);
const GDRIVE_TYPES = {docx: 'Google ドキュメント', xlsx: 'Google スプレッドシート', pptx: 'Google スライド'};
const COLUMNS = [['name', '名前'], ['type', '種類'], ['size', '大きさ'], ['date', '日付']];

// URL の条件（戻る・再読込で残す）。外枠が無いときは手元の状態で動く
function useParamState(shell, key) {
  const [local, setLocal] = useState(null);
  const value = shell.isFallback ? local : shell.getParam(key, null);
  const set = (next) => {
    setLocal(next);
    shell.setParam(key, next === null || next === undefined || next === '' ? null : String(next), {replace: true});
  };
  return [value, set];
}

// 結び付き。最新の版は前の版の結び付きも合算して「済」にし、一覧では前の版の分を短い札で添える（全文は title。FR-CORE-DATA-072）
function LinkTag({entry, note = false}) {
  if (entry.type === 'folder') return entry.unlinkedCount > 0 ? <span className="source-tree-unlinked">未 {entry.unlinkedCount}</span> : null;
  if (entry.document.gdrive) return null; // Google の文書の目印は業務の記録と結ばない
  if (!entry.document.linkedCount) return <span className="source-tree-unlinked">未</span>;
  const tag = note ? previousLinkTag(entry.document) : null;
  return <span className="source-tree-linked" title={previousLinkNote(entry.document) || undefined}><span className="source-tree-tag">済</span>
    {tag && <span className="source-tree-tag weak source-tree-prev">{tag}</span>}</span>;
}

// 左の木。フォルダだけを出す（ファイルは右の中身に出す）
function FolderBranches({nodes, currentId, expanded, onToggle, onOpen}) {
  const folders = sortEntries(nodes.filter((n) => n.type === 'folder'));
  if (!folders.length) return null;
  return <ul className="source-tree-branches">
    {folders.map((node) => {
      const hasSub = node.children.some((c) => c.type === 'folder');
      const open = hasSub && expanded.has(node.id);
      return <li key={node.id}>
        <div className="source-tree-node" data-current={node.id === currentId ? 'true' : undefined}>
          <button type="button" className="source-tree-twist" hidden={!hasSub} aria-expanded={open} aria-label={open ? '閉じる' : '開く'}
            onClick={() => onToggle(node.id)}>{open ? '▼' : '▶'}</button>
          <button type="button" className="source-tree-folder" aria-current={node.id === currentId ? 'true' : undefined} onClick={() => onOpen(node.id)}>
            <span className="source-tree-name">{node.name}</span><span className="source-tree-count">{node.count}</span>
            {node.unlinkedCount > 0 && <span className="source-tree-unlinked">未 {node.unlinkedCount}</span>}
          </button>
        </div>
        {open && <FolderBranches nodes={node.children} currentId={currentId} expanded={expanded} onToggle={onToggle} onOpen={onOpen} />}
      </li>;
    })}
  </ul>;
}

function Crumbs({trail, onOpen}) {
  return <nav className="source-tree-crumbs" aria-label="場所">
    <ol>
      <li>{trail.length ? <button type="button" onClick={() => onOpen(null)}>置き場</button> : <b aria-current="location">置き場</b>}</li>
      {trail.map((node, i) => <li key={node.id}>
        {i === trail.length - 1 ? <b aria-current="location">{node.name}</b> : <button type="button" onClick={() => onOpen(node.id)}>{node.name}</button>}
      </li>)}
    </ol>
  </nav>;
}

function EntryList({entries, sort, onSort, selectedId, onOpenFolder, onSelect}) {
  const choose = (entry) => entry.type === 'folder' ? onOpenFolder(entry.id) : onSelect(entry.document.id);
  // 前の版の札（「前の版N」）があるときだけ、結び付きの列を広げる（版の無いフォルダは名前の列の幅を今までのまま）
  const wide = entries.some((entry) => entry.type !== 'folder' && previousLinkTag(entry.document));
  return <table className="source-tree-list" aria-label="中身" data-prev={wide ? 'true' : undefined}>
    <colgroup><col /><col className="c-type" /><col className="c-size" /><col className="c-date" /><col className="c-link" /></colgroup>
    <thead><tr>
      {COLUMNS.map(([key, label]) => {
        const on = sort.key === key;
        return <th key={key} className={`c-${key}`} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
          <button type="button" onClick={() => onSort(key)}>{label}<span aria-hidden="true">{on ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span></button>
        </th>;
      })}
      <th className="c-link">結び付き</th>
    </tr></thead>
    <tbody>{entries.map((entry) => {
      const folder = entry.type === 'folder';
      const pressed = !folder && selectedId === entry.document.id;
      return <tr key={entry.id} data-selected={pressed ? 'true' : undefined} onClick={(event) => { if (!event.target.closest('button')) choose(entry); }}>
        <td><button type="button" className={`source-tree-entry${folder ? ' is-folder' : ''}`} aria-pressed={folder ? undefined : pressed} onClick={() => choose(entry)}>
          <span className="source-tree-mark" data-type={folder ? 'folder' : 'file'} aria-hidden="true" /><span className="source-tree-name">{entry.name}</span>
          {!folder && entry.document.version > 1 && <span className="source-tree-tag weak">版{entry.document.version}</span>}
        </button></td>
        <td className="c-type"><span className="source-tree-tag weak">{folder ? FOLDER_TYPE : fileTypeOf(entry.document)}</span></td>
        <td className="c-size num">{folder ? `${entry.count}件` : entry.document.byteLength == null ? '' : size(entry.document.byteLength)}</td>
        <td className="c-date num">{day(folder ? entry.latestOn : entry.document.receivedOn)}</td>
        <td className="c-link"><LinkTag entry={entry} note /></td>
      </tr>;
    })}</tbody>
  </table>;
}

// 写しのサムネイル → 元のファイル（小さい画像）→ 種類の札の順に試す（thumbnailSources）。写しのサムネイルはブラウザが5分覚える。
// 写しのサムネイルが読めなかった原本の id は、この画面を開いている間はもう聞かない（フォルダを行き来するたびに 404 を出さない）
const missingThumbs = new Set();
function Thumb({document, derived}) {
  // 試す順は、この1枚を出したときに1回だけ決める（読めなかった id を足しても、試している途中の順をずらさない）
  const [sources] = useState(() => thumbnailSources(document, {derived, missing: missingThumbs}));
  const [tried, setTried] = useState(0);
  const src = sources[tried];
  const failed = () => { if (isThumbSource(src)) missingThumbs.add(document.id); setTried((n) => n + 1); };
  if (src) return <img key={src} src={src} alt="" loading="lazy" decoding="async" onError={failed} />;
  return <span className="source-tree-big">{fileTypeOf(document)}</span>;
}

function EntryGrid({entries, selectedId, onOpenFolder, onSelect, derived}) {
  return <ul className="source-tree-tiles" aria-label="中身">
    {entries.map((entry) => {
      const folder = entry.type === 'folder';
      const pressed = !folder && selectedId === entry.document.id;
      return <li key={entry.id}>
        <button type="button" className={`source-tree-tile${folder ? ' is-folder' : ''}`} aria-pressed={folder ? undefined : pressed}
          onClick={() => folder ? onOpenFolder(entry.id) : onSelect(entry.document.id)}>
          <span className="source-tree-view">{folder ? <span className="source-tree-big-folder">{entry.count}</span> : <Thumb key={`${entry.document.id}:${derived}`} document={entry.document} derived={derived} />}</span>
          <span className="source-tree-tile-name">{entry.name}</span>
          <span className="source-tree-tile-meta">
            {folder ? <span>{entry.count}件</span> : <><span className="source-tree-tag weak">{fileTypeOf(entry.document)}</span><span className="num">{day(entry.document.receivedOn).slice(5)}</span></>}
            <LinkTag entry={entry} />
          </span>
        </button>
      </li>;
    })}
  </ul>;
}

function LinkList({links}) {
  return <ul className="source-tree-links">
    {links.map((link) => <li key={link.table}>
      <div className="source-tree-link-heading"><span>{link.pageId}</span><span className="source-tree-count">{link.count}</span></div>
      <ul>{link.targets.map((target) => <li key={target.id}>
        <a href={buildSearch({page: link.pageId, workId: target.workId})}>{target.name}</a>
        <span className="source-tree-count">{target.count}</span>
      </li>)}</ul>
    </li>)}
  </ul>;
}

// Google の文書の目印の詳細（場所・種類・最終更新。写しを見る・開く）
function GdriveDetail({selected, onClose, onSee}) {
  return <section className="source-tree-detail" aria-label="原本の詳細">
    <div className="source-tree-detail-head"><h3>{selected.fileName}</h3>
      <button type="button" className="source-tree-close" onClick={onClose}>閉じる</button></div>
    <div className="source-tree-actions">
      <button type="button" className="source-tree-see" onClick={() => onSee(selected.id)}>見る</button>
      <a className="source-tree-open" href={openHref(selected)} target="_blank" rel="noopener">開く</a>
    </div>
    <dl>
      <dt>場所</dt><dd>{selected.location}</dd>
      <dt>種類</dt><dd>{GDRIVE_TYPES[selected.viewAs] || selected.viewAs}</dd>
      <dt>最終更新</dt><dd className="num">{day(selected.modifiedTime)}</dd>
      <dt>ドライブの ID</dt><dd className="num" title="同じ場所に別の文書があるときに見分ける">…{selected.fileIdTail}</dd>
    </dl>
  </section>;
}

function Detail({selected, versions, onClose, onSee, onSelect}) {
  if (selected.gdrive) return <GdriveDetail selected={selected} onClose={onClose} onSee={onSee} />;
  return <section className="source-tree-detail" aria-label="原本の詳細">
    <div className="source-tree-detail-head"><h3>{selected.fileName}</h3>
      <button type="button" className="source-tree-close" onClick={onClose}>閉じる</button></div>
    {versions?.nextId != null && <div className="source-tree-newer" role="status"><span>新しい版があります</span>
      <button type="button" className="source-tree-close" onClick={() => onSelect(versions.latestId)}>新しい版へ</button></div>}
    <div className="source-tree-actions">
      <button type="button" className="source-tree-see" onClick={() => onSee(selected.id)}>見る</button>
      <a className="source-tree-open" href={contentHref(selected.id)} target="_blank" rel="noopener">開く</a>
    </div>
    <dl>
      <dt>場所</dt><dd>{selected.location || '場所なし'}</dd>
      <dt>SHA-256</dt><dd title={selected.sha256}>{selected.sha256.slice(0, 12)}…{selected.sha256.slice(-12)}</dd>
      <dt>大きさ</dt><dd title={`${selected.byteLength} B`}>{size(selected.byteLength)}</dd>
      <dt>種類</dt><dd>{KINDS[selected.kind] || selected.kind}</dd>
      {versions?.total > 1 && <><dt>版</dt><dd className="num">{versions.index + 1} / {versions.total}</dd></>}
    </dl>
    <h3>この原本から作ったデータ</h3>
    {selected.unlinked ? <span className="source-tree-unlinked">未</span> : <>
      {selected.links.length > 0 && <LinkList links={selected.links} />}
      {(selected.previousLinks || []).map((previous) => <div key={previous.documentId} className="source-tree-prev-links">
        <h4>前の版（版{previous.version}）から</h4>
        <LinkList links={previous.links} />
      </div>)}
    </>}
  </section>;
}

// 画面から原本を足す（足すだけ。同じ名前・同じ中身があればサーバーが止める）。スマホは「撮る」でカメラ、「選ぶ」で写真・ファイル
function AddSource({request, folders, selectedLocation, onAdded, onExisting, onClose}) {
  const [folder, setFolder] = useState(() => defaultUploadFolder(folders, selectedLocation));
  const [newFolder, setNewFolder] = useState('');
  const [file, setFile] = useState(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('other');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pick = (event) => {
    const picked = event.target.files?.[0];
    event.target.value = '';
    if (!picked) return;
    setFile(picked); setName(uploadName(picked.name)); setKind(uploadKind(picked.type)); setError(null);
  };
  // フォルダの名前の誤りは欄のすぐ下に出し、ほかの誤り（名前・大きさ）は下の知らせに出す
  const folderError = newFolderSegments(newFolder).error ?? null;
  const problem = file && !folderError ? uploadProblem({folder, newFolder, name: name.trim(), size: file.size}) : null;
  const target = uploadTarget(folder, newFolder);
  const send = async (event) => {
    event.preventDefault();
    if (!file || problem || busy) return;
    setBusy(true); setError(null);
    try {
      const sha256 = await sha256HexOfBlob(file);
      const made = await request(uploadRequestPath({folder: target, name: name.trim(), kind, mediaType: file.type}), {method: 'POST', body: file,
        headers: {'content-type': 'application/octet-stream', 'x-content-sha256': sha256}});
      onAdded({id: made.id, fileName: name.trim().normalize('NFC')});
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const existingId = error?.status === 409 ? Number(error.details?.id) || null : null;
  return <form className="source-tree-add" onSubmit={send} aria-label="原本を足す">
    <label>置く先<select aria-label="置く先" value={folder} onChange={(e) => setFolder(e.target.value)}>
      {folders.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select></label>
    <label>新しいフォルダ（任意。/ で区切って3段まで）<input type="text" value={newFolder} maxLength={300} onChange={(e) => setNewFolder(e.target.value)} /></label>
    {folderError ? <Notice tone="error" compact message={folderError} />
      : target !== folder && <p className="source-tree-muted">{target.slice('current/'.length)} に足します</p>}
    <div className="source-tree-pick">
      <label className="source-tree-pick-button">撮る<input type="file" accept="image/*" capture="environment" onChange={pick} /></label>
      <label className="source-tree-pick-button">選ぶ<input type="file" onChange={pick} /></label>
    </div>
    {file && <>
      <label>名前<input type="text" value={name} maxLength={240} onChange={(e) => setName(e.target.value)} /></label>
      <label>種類<select aria-label="種類" value={kind} onChange={(e) => setKind(e.target.value)}>
        {Object.entries(KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <p className="source-tree-muted">{size(file.size)}</p>
    </>}
    {problem && <Notice tone="error" compact message={problem} />}
    {error && <Notice error={error} compact actions={existingId ? <button type="button" className="secondary" onClick={() => onExisting(existingId)}>見る</button> : null} />}
    <div className="source-tree-add-actions">
      <button type="submit" disabled={!file || Boolean(folderError || problem) || busy} aria-busy={busy}>{busy ? '送信中' : '足す'}</button>
      <button type="button" className="secondary" onClick={onClose} disabled={busy}>閉じる</button>
    </div>
  </form>;
}

export default function SourceTree({request, role}) {
  const shell = useShell();
  const [items, setItems] = useState(null);
  const [derived, setDerived] = useState(false);
  const [error, setError] = useState(null);
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState([]);
  const [folderParam, setFolderParam] = useParamState(shell, 'folder');
  const [docParam, setDocParam] = useParamState(shell, 'doc');
  const [viewParam, setViewParam] = useParamState(shell, 'view');
  const [sort, setSort] = useState({key: 'name', dir: 'asc'});
  const [expanded, setExpanded] = useState(() => new Set());
  const [drawer, setDrawer] = useState(false);
  // 読み直しのあとに開く原本（足したあと・同じ原本の「見る」）。木ができてからそのフォルダを開く
  const revealNext = useRef(null);
  useEffect(() => {
    let active = true;
    setItems(null); setError(null);
    request('/source-documents/tree').then((r) => { if (active) { setDerived(Boolean(r.derived)); setItems(r.items); } })
      .catch((e) => { if (active) setError(e); });
    return () => { active = false; };
  }, [request, revision]);
  const tree = useMemo(() => buildSourceTree(items || []), [items]);
  const docId = parseItemId(docParam);
  const selected = items?.find((d) => d.id === docId) || null;
  const trail = useMemo(() => folderTrail(tree, folderParam) || [], [tree, folderParam]);
  const currentId = trail.length ? trail[trail.length - 1].id : null;
  const entries = useMemo(() => sortEntries(folderEntries(tree, currentId) || [], sort), [tree, currentId, sort]);
  const folders = useMemo(() => uploadFolders(items || []), [items]);
  const canEdit = ['admin', 'editor'].includes(role);
  const canAdd = canEdit && folders.length > 0;
  const grid = viewParam === 'grid';
  // 見る画面（URL の open）。前へ・次へは、開いている原本と同じフォルダのファイルを今の並べ方で
  const viewer = useViewerParam(shell, 'open');
  const viewing = viewer.id && items?.some((d) => d.id === viewer.id) ? viewer.id : null;
  // 置き換えられた版（木に入らない）を開いたときは、最新の版のフォルダの並びで、最新の版の位置に置く（手順4b）
  const viewItems = useMemo(() => {
    if (!viewing) return [];
    const latestId = versionsOf(items, viewing)?.latestId ?? viewing;
    const files = viewerFiles(sortEntries(folderEntries(tree, folderOfDocument(tree, latestId)) || [], sort));
    return versionInPlace(files, items.find((d) => d.id === viewing), latestId).map((item) => viewerItemOf(item, {derived}));
  }, [items, tree, viewing, sort, derived]);
  const versions = useMemo(() => selected ? versionsOf(items, selected.id) : null, [items, selected]);
  // 開くときは選んだ原本も同じにする。前後に移っても選んだ原本は変えない（閉じると、開いた元の原本と元のボタンに戻る）
  const see = (id) => { setDocParam(id); viewer.open(id); };
  // 一覧・格子で、選んでいるファイルをもう一度押す（ダブルクリック・もう一度のタップ）と見る画面で開く
  const pick = (id) => (id === docId ? see(id) : setDocParam(id));

  const reveal = (documentId) => {
    const folderId = folderOfDocument(tree, documentId);
    if (folderId) setFolderParam(folderId);
    setDocParam(documentId);
    setDrawer(false);
  };
  // 木ができたら、一番上の階と、いま開いているフォルダまでの枝を開く
  useEffect(() => {
    if (!items) return;
    if (revealNext.current != null) { const id = revealNext.current; revealNext.current = null; reveal(id); }
    else if (docId && !folderParam) reveal(docId); // URL に原本だけがあるときは、その原本のフォルダを開く
    setExpanded((open) => new Set([...open, ...tree.filter((n) => n.type === 'folder').map((n) => n.id)]));
  }, [tree]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (trail.length) setExpanded((open) => new Set([...open, ...trail.map((n) => n.id)]));
  }, [trail]);

  const openFolder = (id) => { setFolderParam(id); setDocParam(null); setDrawer(false); };
  const toggle = (id) => setExpanded((open) => { const next = new Set(open); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const onAdded = (document) => { setAdded((list) => [document, ...list]); setAdding(false); revealNext.current = document.id; setRevision((n) => n + 1); };
  const onExisting = (id) => { setAdding(false); reveal(id); };
  // 見る画面の版（手順4b）。送信が終わったときに、その間にほかの原本へ移った・閉じたかを見るため、いまの見ている原本と選んだ原本を持つ
  const shown = useRef(null);
  shown.current = {viewerId: viewer.id, move: viewer.move};
  // 一覧を空にせずに読み直す（見る画面を閉じない）。最後に始めた読み直しの応答だけを採り、読めたら預かった then(items) を全部呼ぶ。
  // 読めなければ今の一覧のまま「一覧を読み直せませんでした」を1行出す
  const generations = useRef(null);
  generations.current ||= requestGenerations();
  const [quietNote, setQuietNote] = useState(null);
  useEffect(() => { setQuietNote(null); }, [docId, viewer.id]);
  const refreshQuietly = async (then = null) => {
    const token = generations.current.start(then);
    try {
      const r = await request('/source-documents/tree');
      const thens = generations.current.settle(token);
      if (!thens) return;
      setQuietNote(null);
      setDerived(Boolean(r.derived));
      setItems(r.items);
      for (const run of thens) run(r.items);
    } catch (e) {
      if (generations.current.fail(token)) setQuietNote({text: '一覧を読み直せませんでした', retry: true});
    }
  };
  // 直した版を置いたら、一覧を読み直してから新しい版を出す（新しい版が一覧に無い間に移ると、見る画面が閉じる）。
  // 送っている間にほかの原本へ移った・閉じたなら、一覧だけ読み直して画面は動かさない。選んでいる原本（doc）は替えない
  // （見る画面の前後の移動と同じ。閉じると開いた元の原本に戻り、それが前の版なら詳細に「新しい版があります」が出る）
  const onRevised = (id, fromId) => refreshQuietly(() => {
    if (shown.current.viewerId === fromId) shown.current.move(id);
  });
  // 受け口が返した原本（すでにある新しい版など）へ見る画面で移る。手元の一覧に無ければ読み直してから移り、それでも無ければ1行出す
  const openExisting = (id) => {
    if (items?.some((d) => d.id === id)) { viewer.move(id); return; }
    refreshQuietly((list) => {
      if (list.some((d) => d.id === id)) shown.current.move(id);
      else setQuietNote({text: 'その原本は一覧にありません', retry: false});
    });
  };
  const versioning = {
    stateOf: (item) => {
      if (item.gdrive) return {versions: null, newer: null, blocker: 'Google の文書はドライブで直してください'};
      const itemVersions = versionsOf(items, item.id);
      const superseded = itemVersions?.nextId != null;
      return {versions: itemVersions, versionRows: versionRows(items, itemVersions), newer: superseded ? {id: itemVersions.latestId} : null,
        blocker: revisionBlocker({canRevise: canEdit, superseded, location: item.location})};
    },
    onOpenVersion: (id) => viewer.move(id), onRevised, onOpenExisting: openExisting, onSettled: () => refreshQuietly(),
    notice: quietNote, onNoticeRetry: () => refreshQuietly(),
  };

  return <section className="source-tree">
    <div className="source-tree-head"><h2>原本の置き場</h2>
      {canAdd && !adding && <button type="button" className="source-tree-add-open" onClick={() => setAdding(true)}>＋原本</button>}</div>
    {canAdd && adding && <AddSource request={request} folders={folders} selectedLocation={addTargetLocation(selected?.location, trail[trail.length - 1])} onAdded={onAdded}
      onExisting={onExisting} onClose={() => setAdding(false)} />}
    {added.length > 0 && <ul className="source-tree-added" aria-label="足した原本">
      {added.map((d) => <li key={d.id}><span className="source-tree-added-mark">足した</span>
        <button type="button" className="source-tree-file" aria-pressed={docId === d.id} onClick={() => reveal(d.id)}><span>{d.fileName}</span></button>
        <a className="source-tree-open" href={contentHref(d.id)} target="_blank" rel="noopener">開く</a></li>)}
    </ul>}
    {error && <Notice error={error} onRetry={() => setRevision((n) => n + 1)} retryLabel="再読込" />}
    {quietNote && !viewing && <Notice tone="error" compact message={quietNote.text} onRetry={quietNote.retry ? () => refreshQuietly() : undefined} retryLabel="再読込" />}
    {!items && !error && <p role="status" aria-busy="true">読込中</p>}
    {items && (items.length === 0 ? <p>原本なし</p> : <>
      <div className="source-tree-bar">
        <Crumbs trail={trail} onOpen={openFolder} />
        <div className="source-tree-tools">
          <button type="button" className="source-tree-drawer-open" aria-expanded={drawer} aria-controls="source-tree-folders" onClick={() => setDrawer((v) => !v)}>フォルダ</button>
          <div className="source-tree-seg" role="group" aria-label="表示">
            <button type="button" aria-pressed={!grid} onClick={() => setViewParam(null)}>一覧</button>
            <button type="button" aria-pressed={grid} onClick={() => setViewParam('grid')}>格子</button>
          </div>
        </div>
      </div>
      <div className="source-tree-body">
        <nav id="source-tree-folders" className="source-tree-folders" data-open={drawer ? 'true' : undefined} aria-label="原本のフォルダ">
          <FolderBranches nodes={tree} currentId={currentId} expanded={expanded} onToggle={toggle} onOpen={openFolder} />
        </nav>
        <div className="source-tree-main">
          <div className="source-tree-pane" data-detail={selected ? 'true' : undefined}>
            {selected && <Detail selected={selected} versions={versions} onClose={() => setDocParam(null)} onSee={see} onSelect={(id) => setDocParam(id)} />}
            <div className="source-tree-contents">
              {entries.length === 0 ? <p className="source-tree-muted">空</p> : grid
                ? <EntryGrid entries={entries} selectedId={docId} onOpenFolder={openFolder} onSelect={pick} derived={derived} />
                : <EntryList entries={entries} sort={sort} onSort={(key) => setSort((s) => nextSort(s, key))} selectedId={docId} onOpenFolder={openFolder} onSelect={pick} />}
            </div>
          </div>
        </div>
      </div>
    </>)}
    {viewing && <SourceViewer items={viewItems} currentId={viewing} request={request} onMove={viewer.move} onClose={viewer.close} revision={versioning} />}
  </section>;
}
