// 撮影の許可申請（道路・公園・施設）を全案件で1行1件に並べる画面（ページ ID `許可申請`、`?p=permits`。移行 0060）。
// 見た目は docs/design/integrated-system-visual.md（黒・白・灰と赤1色、角丸0・影なし、状態は文字の札）。赤は差戻と、申請の最終日を過ぎた準備だけ。
import React, {useEffect, useMemo, useState} from 'react';
import {PERMIT_KINDS, PERMIT_STATES, PERMIT_DOCUMENT_ROLES, filterRows, pickupFrom, permitViewerItems, permitRevisionBlocker, supersededDocumentIds} from './permit-model.mjs';
import {useShell} from '../../shell/context.mjs';
import {buildSearch} from '../../shell/url-state.mjs';
import SourceViewer, {useViewerParam} from '../../source-documents/SourceViewer.jsx';
import RoadUseRequests from '../../production/road-use/RoadUseRequests.jsx';
import './permits.css';

const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '—');
const days = (a, b) => (a === b ? md(a) : `${md(a)}〜${md(b)}`);
const num = (n) => (n == null ? '—' : new Intl.NumberFormat('ja-JP').format(n));
const blank = {kind: 'road', officeId: '', place: '', startsOn: '', endsOn: '', appliedOn: '', pickupOn: '', receivedOn: '', state: 'draft', feeYen: '', note: ''};
const toForm = (r) => ({kind: r.kind, officeId: String(r.officeId), place: r.place, startsOn: r.startsOn, endsOn: r.endsOn, appliedOn: r.appliedOn || '',
  pickupOn: r.pickupOn || '', receivedOn: r.receivedOn || '', state: r.state, feeYen: r.feeYen == null ? '' : String(r.feeYen), note: r.note || ''});
const toBody = (v) => ({...v, officeId: Number(v.officeId), feeYen: v.feeYen === '' ? null : Number(v.feeYen), endsOn: v.endsOn || v.startsOn});

function Chips({value, options, onChange, label}) {
  return (
    <div className="pm-chips" role="group" aria-label={label}>
      <button type="button" className={value == null ? 'on' : ''} onClick={() => onChange(null)}>全部</button>
      {options.map(([k, l]) => <button type="button" key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

function PermitForm({initial, offices, works, isNew, onSave, onCancel}) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setV({...v, [k]: e.target.value});
  const office = offices.find((o) => String(o.id) === String(v.officeId));
  const suggested = office ? pickupFrom({appliedOn: v.appliedOn, leadBusinessDays: office.leadBusinessDays}) : null;
  return (
    <form className="pm-form" aria-label="申請" onSubmit={async (e) => { e.preventDefault(); setErr(''); try { await onSave(v); } catch (x) { setErr(x.message || '保存できませんでした'); } }}>
      {isNew && <label><span>作品</span><select value={v.workId ?? ''} onChange={set('workId')}><option value="">—</option>{works.map((w) => <option key={w.id} value={w.id}>{w.title}</option>)}</select></label>}
      {isNew && <label><span>種類</span><select value={v.kind} onChange={set('kind')}>{Object.entries(PERMIT_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
      <label><span>提出先</span><select value={v.officeId} onChange={set('officeId')}><option value="">—</option>{offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
      <label className="pm-wide"><span>場所</span><input value={v.place} onChange={set('place')} /></label>
      <label><span>使う日</span><input type="date" value={v.startsOn} onChange={set('startsOn')} /></label>
      <label><span>終わり</span><input type="date" value={v.endsOn} onChange={set('endsOn')} /></label>
      <label><span>申請日</span><input type="date" value={v.appliedOn} onChange={set('appliedOn')} /></label>
      <label><span>受け取り予定</span><input type="date" value={v.pickupOn} placeholder={suggested || ''} onChange={set('pickupOn')} />
        {suggested && !v.pickupOn && <button type="button" className="pm-link" onClick={() => setV({...v, pickupOn: suggested})}>{md(suggested)}</button>}</label>
      <label><span>受け取り</span><input type="date" value={v.receivedOn} onChange={set('receivedOn')} /></label>
      <label><span>状態</span><select value={v.state} onChange={set('state')}>{Object.entries(PERMIT_STATES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label><span>手数料</span><input inputMode="numeric" value={v.feeYen} onChange={set('feeYen')} /></label>
      <label className="pm-wide"><span>メモ</span><input value={v.note} onChange={set('note')} /></label>
      <div className="pm-act"><button type="submit" className="on">保存</button><button type="button" onClick={onCancel}>やめる</button>{err && <span className="pm-stop">{err}</span>}</div>
    </form>
  );
}

function OfficeForm({onSave, onCancel}) {
  const [v, setV] = useState({name: '', leadBusinessDays: '', maxSpanDays: ''});
  const [err, setErr] = useState('');
  const set = (k) => (e) => setV({...v, [k]: e.target.value});
  return (
    <form className="pm-form" aria-label="提出先" onSubmit={async (e) => { e.preventDefault(); setErr(''); try { await onSave(v); } catch (x) { setErr(x.message || '保存できませんでした'); } }}>
      <label className="pm-wide"><span>提出先</span><input value={v.name} onChange={set('name')} /></label>
      <label><span>中N日</span><input inputMode="numeric" value={v.leadBusinessDays} onChange={set('leadBusinessDays')} /></label>
      <label><span>上限の日数</span><input inputMode="numeric" value={v.maxSpanDays} onChange={set('maxSpanDays')} /></label>
      <div className="pm-act"><button type="submit" className="on">足す</button><button type="button" onClick={onCancel}>やめる</button>{err && <span className="pm-stop">{err}</span>}</div>
    </form>
  );
}

// 申請者（道路使用許可申請書の表紙の「住所・申請者・氏名」。組織で1つ・版で持つ。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）
function ApplicantForm({applicant, onSave, onCancel}) {
  const [v, setV] = useState({address: applicant.address || '', company: applicant.company || '', representative: applicant.representative || '', tel: applicant.tel || ''});
  const [err, setErr] = useState('');
  const set = (k) => (e) => setV({...v, [k]: e.target.value});
  return (
    <form className="pm-form" aria-label="申請者" onSubmit={async (e) => { e.preventDefault(); setErr(''); try { await onSave(v); } catch (x) { setErr(x.message || '保存できませんでした'); } }}>
      <label className="pm-wide"><span>住所</span><input aria-label="申請者の住所" maxLength={60} value={v.address} onChange={set('address')} /></label>
      <label className="pm-wide"><span>会社名</span><input aria-label="申請者の会社名" maxLength={40} value={v.company} onChange={set('company')} /></label>
      <label className="pm-wide"><span>代表者（肩書と名前）</span><input aria-label="申請者の代表者" placeholder="代表取締役 〇〇 〇〇" maxLength={40} value={v.representative} onChange={set('representative')} /></label>
      <label><span>電話</span><input aria-label="申請者の電話" inputMode="tel" maxLength={20} value={v.tel} onChange={set('tel')} /></label>
      <div className="pm-act"><button type="submit" className="on">保存</button><button type="button" onClick={onCancel}>やめる</button>{err && <span className="pm-stop">{err}</span>}</div>
    </form>
  );
}

function Detail({row, offices, request, onChanged, viewer, role, onNavigate}) {
  const [detail, setDetail] = useState(null);
  const [vault, setVault] = useState([]);
  const [link, setLink] = useState({documentId: '', role: 'application'});
  const [msg, setMsg] = useState('');
  const [reloadNo, setReloadNo] = useState(0);
  useEffect(() => {
    let alive = true;
    request(`/permits/${row.id}`).then((r) => alive && setDetail(r)).catch((e) => alive && setMsg(e.message || '読み込めませんでした'));
    request(`/preprod/works/${row.workId}/documents`).then((r) => alive && setVault(r.documents || [])).catch(() => alive && setVault([]));
    return () => { alive = false; };
  }, [row.id, row.workId, request, reloadNo]);
  // 書類の名前を押すと見る画面で開く。前へ・次へはこの申請に結び付いた書類の中で移る。
  // 作品のプリプロの保管庫に置いた原本は保管庫の受け口から読み（作品への権限）、保管庫に無い原本は原本の置き場の受け口から読む（権限が無ければ 403 の理由が出る）。
  // 保管庫の原本かは、詳細の受け口が書類ごとに返す印（in_vault）で見分ける（保管庫の一覧の取得の前・失敗のときも同じに読む）
  const viewItems = useMemo(() => permitViewerItems(detail?.documents, {workId: row.workId}), [detail, row.workId]);
  // 版（手順4b・Q8）。結んだ版は付け替えず、新しい版があれば見る画面に「旧版・新しい版があります」を出す（新しい版へは原本の置き場で開く）。
  // 直した版を置けるのは、管理者・編集者が、置き場の原本で最新の版を開いているときだけ（保管庫の受け口で読む書類は置き場で開いて置く）
  const canRevise = ['admin', 'editor'].includes(role);
  // 置き場の最新の版へ。外枠の画面の移り方（onNavigate）があればそれで移り、無ければ（単独の表示）リンクのまま
  const treeParams = (id) => ({doc: String(id), open: String(id)});
  const openTree = (id) => onNavigate('原本の置き場', treeParams(id));
  const revision = {
    stateOf: (item) => ({versions: null, blocker: permitRevisionBlocker(item, {canRevise}),
      newer: item.hasNewer ? (canRevise && item.latestId != null
        ? {href: buildSearch({page: '原本の置き場', params: treeParams(item.latestId)}), onOpen: onNavigate ? () => openTree(item.latestId) : null} : {}) : null}),
    onOpenVersion: () => {}, onRevised: () => setReloadNo((n) => n + 1), onSettled: () => setReloadNo((n) => n + 1),
    onOpenExisting: canRevise && onNavigate ? openTree : null,
  };
  if (!detail) return <p className="pm-sub">{msg || '読み込み中'}</p>;
  const linked = new Set(detail.documents.map((d) => d.document_id));
  const superseded = supersededDocumentIds(detail.documents);
  const choices = vault.filter((d) => !linked.has(d.document_id));
  async function save(v) {
    await request(`/permits/${row.id}/versions`, {method: 'POST', body: JSON.stringify({...toBody(v), baseVersionNo: row.versionNo})});
    onChanged();
  }
  async function attach() {
    setMsg('');
    try { await request(`/permits/${row.id}/documents`, {method: 'POST', body: JSON.stringify({documentId: Number(link.documentId), role: link.role})}); setLink({...link, documentId: ''}); setReloadNo((n) => n + 1); onChanged(); }
    catch (e) { setMsg(e.message || '結び付けられませんでした'); }
  }
  return (
    <div className="pm-detail">
      {detail.canWrite ? <PermitForm initial={toForm(row)} offices={offices} works={[]} onSave={save} onCancel={onChanged} /> : null}
      <table aria-label="原本"><thead><tr><th>書類</th><th>ファイル</th><th>受領</th></tr></thead>
        <tbody>{detail.documents.map((d) => <tr key={d.id}><td><span className="pm-tag">{PERMIT_DOCUMENT_ROLES[d.role]}</span>{superseded.has(Number(d.id)) && <span className="pm-sub"> 前の版</span>}</td><td><button type="button" className="pm-file" onClick={() => viewer.open(d.document_id)}>{d.file_name}</button></td><td>{md(d.received_on)}</td></tr>)}
          {!detail.documents.length && <tr><td colSpan={3} className="pm-sub">—</td></tr>}</tbody></table>
      {detail.canWrite && (
        <div className="pm-act">
          <select aria-label="結び付ける原本" value={link.documentId} onChange={(e) => setLink({...link, documentId: e.target.value})}><option value="">—</option>{choices.map((d) => <option key={d.document_id} value={d.document_id}>{d.file_name}</option>)}</select>
          <select aria-label="書類の種類" value={link.role} onChange={(e) => setLink({...link, role: e.target.value})}>{Object.entries(PERMIT_DOCUMENT_ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <button type="button" disabled={!link.documentId} onClick={attach}>結び付け</button>
          {msg && <span className="pm-stop">{msg}</span>}
        </div>
      )}
      {viewer.id && viewItems.some((item) => item.id === viewer.id)
        && <SourceViewer items={viewItems} currentId={viewer.id} request={request} onMove={viewer.move} onClose={viewer.close} revision={revision} />}
    </div>
  );
}

export default function Permits({request, role = null, onNavigate = null}) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [kind, setKind] = useState(null);
  // 開いている申請（URL の permit）と、見る画面で開いている書類（URL の open）。再読込しても同じ申請・同じ書類が開く
  const shell = useShell();
  // ロケハンの画面の段「4 許可申請」は、その作品で絞って開く（URL の pwork。初めの絞り込みだけで、URL には書き戻さない）
  const [workId, setWorkId] = useState(() => Number(shell.getParam?.('pwork', null)) || null);
  const [localOpen, setLocalOpen] = useState(null);
  const open = shell.isFallback ? localOpen : Number(shell.getParam('permit', null)) || null;
  const setOpen = (id) => { setLocalOpen(id); shell.setParam('permit', id == null ? null : String(id), {replace: true}); };
  const viewer = useViewerParam(shell, 'open');
  const [adding, setAdding] = useState('');
  const [reloadNo, setReloadNo] = useState(0);
  useEffect(() => {
    let alive = true;
    request('/permits').then((r) => alive && setData(r)).catch((e) => alive && setErr(e.message || '読み込めませんでした'));
    return () => { alive = false; };
  }, [request, reloadNo]);
  // URL の pwork が見える作品に無いとき（権限の無い作品・消えた作品）は、絞り込みを掛けない（空の表で解除の手がかりが無くなるため）
  const shownWorkId = (data?.works || []).some((w) => w.id === workId) ? workId : null;
  const rows = useMemo(() => filterRows(data?.applications || [], {workId: shownWorkId, kind}), [data, shownWorkId, kind]);
  const reload = () => { setOpen(null); setAdding(''); setReloadNo((n) => n + 1); };
  if (!data) return <div className="pm"><p className="pm-sub">{err || '読み込み中'}</p></div>;
  const alerts = (data.applications || []).filter((r) => r.alert).length;
  const writable = data.works.filter((w) => w.canWrite);
  async function create(v) {
    await request('/permits', {method: 'POST', body: JSON.stringify({...toBody(v), workId: Number(v.workId)})});
    reload();
  }
  async function saveApplicant(v) {
    await request('/permit-applicant/versions', {method: 'POST', body: JSON.stringify({...v, baseVersionNo: data.applicant?.versionNo ?? 0})});
    reload();
  }
  async function addOffice(v) {
    await request('/permit-offices', {method: 'POST', body: JSON.stringify({name: v.name, leadBusinessDays: v.leadBusinessDays === '' ? null : Number(v.leadBusinessDays), maxSpanDays: v.maxSpanDays === '' ? null : Number(v.maxSpanDays)})});
    reload();
  }
  return (
    <div className="pm">
      <div className="pm-bar">
        <Chips label="作品" value={shownWorkId} options={data.works.map((w) => [w.id, w.title])} onChange={setWorkId} />
        <Chips label="種類" value={kind} options={Object.entries(PERMIT_KINDS)} onChange={setKind} />
        <span className="pm-fill" />
        {alerts > 0 && <span className="pm-alert">! 要確認 {alerts}</span>}
        {writable.length > 0 && <button type="button" onClick={() => setAdding(adding === 'permit' ? '' : 'permit')}>＋ 申請</button>}
        <button type="button" onClick={() => setAdding(adding === 'office' ? '' : 'office')}>＋ 提出先</button>
        {data.canEditApplicant && <button type="button" onClick={() => setAdding(adding === 'applicant' ? '' : 'applicant')}>申請者</button>}
      </div>
      {/* 申請者は申請書の表紙に入る。空のあいだは赤く出す（道路使用の「出す前に人が確かめる所」にも出る） */}
      <p className={data.applicant?.company ? 'pm-sub' : 'pm-stop'} role="status" aria-label="申請書の申請者">
        申請者：{data.applicant?.company ? `${data.applicant.company}　${data.applicant.representative || '代表者 未入力'}　${data.applicant.address || '住所 未入力'}` : '未入力（申請書の表紙に入ります）'}
      </p>
      {adding === 'applicant' && <ApplicantForm applicant={data.applicant || {}} onSave={saveApplicant} onCancel={() => setAdding('')} />}
      {adding === 'permit' && <PermitForm isNew initial={{...blank, workId: writable[0]?.id ?? ''}} offices={data.offices} works={writable} onSave={create} onCancel={() => setAdding('')} />}
      {adding === 'office' && <OfficeForm onSave={addOffice} onCancel={() => setAdding('')} />}
      {/* 制作部が地点の上に線を引いて出した道路使用の依頼（移行 20261126T1949）。下書きは Claude Code が入れ、下の表に申請（準備）として並ぶ */}
      <RoadUseRequests request={request} />
      <div className="pm-scroll">
        <table aria-label="許可申請">
          <thead><tr><th>作品</th><th>種類</th><th>提出先</th><th>場所</th><th>使う日</th><th>申請日</th><th>受け取り予定</th><th>状態</th><th className="pm-num">手数料</th><th className="pm-num">原本</th><th>申請の最終日</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <React.Fragment key={r.id}>
                <tr className={r.alert ? 'pm-hot' : 'pm-calm'} onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                  <td>{r.workTitle}</td><td>{PERMIT_KINDS[r.kind]}</td><td>{r.officeName}</td><td>{r.place}</td>
                  <td>{days(r.startsOn, r.endsOn)}{r.spanOver && <span className="pm-tag red"> 上限超</span>}</td>
                  <td>{md(r.appliedOn)}</td><td>{md(r.receivedOn || r.pickupOn)}</td>
                  <td><span className={`pm-tag${r.alert === 'returned' ? ' red' : ''}`}>{PERMIT_STATES[r.state]}</span></td>
                  <td className="pm-num">{num(r.feeYen)}</td><td className="pm-num">{r.documentCount}</td>
                  <td className={r.alert === 'late' ? 'pm-late' : ''}>{r.state === 'draft' ? md(r.applyBy) : '—'}</td>
                </tr>
                {open === r.id && <tr className="pm-open"><td colSpan={11}><Detail row={r} offices={data.offices} request={request} onChanged={reload} viewer={viewer} role={role} onNavigate={onNavigate} /></td></tr>}
              </React.Fragment>
            ))}
            {!rows.length && <tr><td colSpan={11} className="pm-sub">—</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
