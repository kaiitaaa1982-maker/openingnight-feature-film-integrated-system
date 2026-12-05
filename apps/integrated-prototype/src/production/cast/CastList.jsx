// キャスト一覧（制作 › キャスト）。組織の中でキャストを1人1件として持ち、結んだ役・CM の競合案件・連絡先を1か所で見て直す
// （FR-PROD-CAST-001〜009・029・039〜043）。連絡先の側の項目は、管理者と、出る作品で制作部・助監督の役目を持つ人にだけ出る。
// 役にまだ誰も結ばれていなければ、この画面からキャストを作って結ぶか、いるキャストを結ぶ。
import React, {useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {CastNgDays, NgOverlapNotice} from './CastNgDays.jsx';

const emptyForm = () => ({name: '', nameKana: '', phone: '', email: '', agencyPartnerId: '', favoriteFood: '', smokes: '', canSmokeOnScreen: '', notes: '', managers: [], cmConflicts: []});
const yesNoValue = (value) => (value == null ? '' : value ? '1' : '0');
const yesNoLabel = (value) => (value == null ? '未確認' : value ? 'はい' : 'いいえ');
const formOf = (cast) => ({
  name: cast.name || '', nameKana: cast.nameKana || '', phone: cast.phone || '', email: cast.email || '',
  agencyPartnerId: cast.agencyPartnerId ? String(cast.agencyPartnerId) : '', favoriteFood: cast.favoriteFood || '',
  smokes: yesNoValue(cast.smokes), canSmokeOnScreen: yesNoValue(cast.canSmokeOnScreen), notes: cast.notes || '',
  managers: (cast.managers || []).map((m) => ({name: m.name || '', phone: m.phone || '', email: m.email || ''})),
  cmConflicts: (cast.cmConflicts || []).map((cm) => ({industry: cm.industry, company: cm.company, startsOn: cm.startsOn, endsOn: cm.endsOn, note: cm.note || ''})),
});
const payloadOf = (form) => ({...form, agencyPartnerId: form.agencyPartnerId ? Number(form.agencyPartnerId) : null,
  smokes: form.smokes === '' ? null : form.smokes === '1', canSmokeOnScreen: form.canSmokeOnScreen === '' ? null : form.canSmokeOnScreen === '1'});

function CastForm({form, setForm, partners, contacts = true}) {
  const set = (key) => (event) => setForm({...form, [key]: event.target.value});
  const setRow = (list, index, key) => (event) => setForm({...form, [list]: form[list].map((row, i) => (i === index ? {...row, [key]: event.target.value} : row))});
  const drop = (list, index) => setForm({...form, [list]: form[list].filter((_, i) => i !== index)});
  return (
    <div className="cast-form">
      <label>名前<input value={form.name} maxLength={120} required onChange={set('name')} /></label>
      <label>読み<input value={form.nameKana} maxLength={120} onChange={set('nameKana')} /></label>
      {contacts && <>
        <label>電話<input value={form.phone} maxLength={40} onChange={set('phone')} /></label>
        <label>メール<input type="email" value={form.email} maxLength={254} onChange={set('email')} /></label>
        <label>事務所<select value={form.agencyPartnerId} onChange={set('agencyPartnerId')}>
          <option value="">未設定</option>{partners.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}</select></label>
        <label>好きな食べ物<input value={form.favoriteFood} maxLength={500} onChange={set('favoriteFood')} /></label>
        <label>タバコを吸う<select value={form.smokes} onChange={set('smokes')}><option value="">未確認</option><option value="1">はい</option><option value="0">いいえ</option></select></label>
        <label>劇中で吸える<select value={form.canSmokeOnScreen} onChange={set('canSmokeOnScreen')}><option value="">未確認</option><option value="1">はい</option><option value="0">いいえ</option></select></label>
        <label className="wide">備考（銘柄など）<textarea value={form.notes} maxLength={2000} onChange={set('notes')} /></label>
        <fieldset className="wide"><legend>マネージャー</legend>
          {form.managers.map((m, i) => (
            <div className="cast-row" key={i}>
              <input aria-label={`マネージャー${i + 1}の名前`} placeholder="名前" value={m.name} onChange={setRow('managers', i, 'name')} required />
              <input aria-label={`マネージャー${i + 1}の電話`} placeholder="電話" value={m.phone} onChange={setRow('managers', i, 'phone')} />
              <input aria-label={`マネージャー${i + 1}のメール`} placeholder="メール" value={m.email} onChange={setRow('managers', i, 'email')} />
              <button type="button" className="text" onClick={() => drop('managers', i)}>外す</button>
            </div>))}
          <button type="button" className="secondary" disabled={form.managers.length >= 20} onClick={() => setForm({...form, managers: [...form.managers, {name: '', phone: '', email: ''}]})}>マネージャーを足す</button>
        </fieldset>
      </>}
      <fieldset className="wide"><legend>CM の競合案件</legend>
        {form.cmConflicts.map((cm, i) => (
          <div className="cast-row" key={i}>
            <input aria-label={`CM${i + 1}の業種`} placeholder="業種" value={cm.industry} onChange={setRow('cmConflicts', i, 'industry')} required />
            <input aria-label={`CM${i + 1}の社名`} placeholder="社名" value={cm.company} onChange={setRow('cmConflicts', i, 'company')} required />
            <input aria-label={`CM${i + 1}の開始日`} type="date" value={cm.startsOn} onChange={setRow('cmConflicts', i, 'startsOn')} required />
            <input aria-label={`CM${i + 1}の終了日`} type="date" value={cm.endsOn} onChange={setRow('cmConflicts', i, 'endsOn')} required />
            <input aria-label={`CM${i + 1}の備考`} placeholder="商品名など" value={cm.note} onChange={setRow('cmConflicts', i, 'note')} />
            <button type="button" className="text" onClick={() => drop('cmConflicts', i)}>外す</button>
          </div>))}
        <button type="button" className="secondary" disabled={form.cmConflicts.length >= 50} onClick={() => setForm({...form, cmConflicts: [...form.cmConflicts, {industry: '', company: '', startsOn: '', endsOn: '', note: ''}]})}>CM の競合案件を足す</button>
      </fieldset>
    </div>
  );
}

export function CastList({workId, request}) {
  const [state, setState] = useState({loading: true});
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null); // {id, version, form}
  const [creating, setCreating] = useState(null); // {form, link}
  const [linking, setLinking] = useState({}); // characterKey -> castId
  const [ngCast, setNgCast] = useState(null); // NG 日を開いているキャスト
  const [ngVersion, setNgVersion] = useState(0); // NG 日を直したら重なりを読み直す
  const load = () => request('/production/cast').then((body) => setState({body})).catch((error) => setState({error}));
  useEffect(() => { setState({loading: true}); load(); }, [workId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(action, message) {
    setBusy(true); setNotice(null);
    try { await action(); await load(); setNotice({tone: 'ok', message}); return true; } catch (error) { setNotice({tone: 'error', error}); return false; } finally { setBusy(false); }
  }
  const save = async (event) => {
    event.preventDefault();
    const ok = await run(() => request(`/production/cast/${editing.id}`, {method: 'PUT', body: JSON.stringify({...payloadOf(editing.form), version: editing.version})}), `${editing.form.name} を直しました`);
    if (ok) setEditing(null);
  };
  const create = async (event) => {
    event.preventDefault();
    const link = creating.link ? {workId: creating.link.workId, characterKey: creating.link.characterKey} : undefined;
    const ok = await run(() => request('/production/cast', {method: 'POST', body: JSON.stringify({...payloadOf(creating.form), link})}),
      creating.link ? `${creating.form.name} を作り、${creating.link.characterName} に結びました` : `${creating.form.name} を作りました`);
    if (ok) setCreating(null);
  };
  const link = (role) => run(() => request(`/production/works/${role.workId}/cast-links`, {method: 'POST', body: JSON.stringify({characterKey: role.characterKey, castId: Number(linking[role.characterKey])})}),
    `${role.characterName} に結びました`);
  const unlink = (cast, role) => run(() => request(`/production/cast-links/${role.linkId}/unlink`, {method: 'POST', body: JSON.stringify({})}), `${role.characterName} から ${cast.name} を外しました`);

  if (state.error) return <Notice error={state.error} onRetry={load} />;
  if (!state.body) return <p className="production-note" aria-busy="true">読み込み中…</p>;
  const {cast, openRoles, canCreate, partners} = state.body;
  const workRoles = openRoles.filter((role) => role.workId === Number(workId));
  return (
    <section className="card production-card cast-list" aria-label="キャスト一覧">
      <header className="section-head"><h3>キャスト</h3><span className="count">{cast.length} 人</span></header>
      <NgOverlapNotice workId={workId} request={request} refreshKey={ngVersion} />
      {workRoles.length > 0 && (
        <div className="cast-open-roles" aria-label="キャストを結んでいない役">
          <h4>キャストを結んでいない役</h4>
          <ul>
            {workRoles.map((role) => (
              <li key={role.characterKey}>
                <span>{role.characterName}</span>
                {cast.length > 0 && <>
                  <select aria-label={`${role.characterName} に結ぶキャスト`} value={linking[role.characterKey] || ''} onChange={(e) => setLinking({...linking, [role.characterKey]: e.target.value})}>
                    <option value="">選ぶ</option>{cast.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}</select>
                  <button type="button" className="secondary" disabled={busy || !linking[role.characterKey]} onClick={() => link(role)}>結ぶ</button>
                </>}
                <button type="button" className="text" disabled={busy} onClick={() => setCreating({form: emptyForm(), link: role})}>キャストを作って結ぶ</button>
              </li>))}
          </ul>
        </div>
      )}
      {cast.length === 0
        ? <p className="empty">キャストはまだいません。{canCreate ? '役にキャストを作って結びます。' : '制作部・助監督の役目を持つ人か管理者が作ります。'}</p>
        : (
          <table className="cast-table">
            <thead><tr><th scope="col">名前</th><th scope="col">役</th><th scope="col">事務所</th><th scope="col">連絡先</th><th scope="col">CM の競合</th><th scope="col">タバコ</th><th scope="col">NG 日</th><th scope="col" aria-label="直す"></th></tr></thead>
            <tbody>
              {cast.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}{c.nameKana ? <small>{c.nameKana}</small> : null}</td>
                  <td>{c.roles.length === 0 ? <span className="muted">なし</span> : c.roles.map((role) => (
                    <span className="cast-role" key={role.linkId}>{role.workTitle}｜{role.characterName ?? '（制作の画面に無い役）'}
                      {role.canUnlink && <button type="button" className="text" disabled={busy} onClick={() => unlink(c, role)} aria-label={`${role.characterName} から ${c.name} を外す`}>外す</button>}</span>))}</td>
                  <td>{c.contactsHidden ? <span className="muted">—</span> : c.agencyName || '未設定'}</td>
                  <td>{c.contactsHidden ? <span className="muted">見られません</span> : [c.phone, c.email, ...c.managers.map((m) => `${m.name}（マネージャー）`)].filter(Boolean).join(' / ') || '未設定'}</td>
                  <td>{c.cmConflicts.map((cm) => `${cm.industry}・${cm.company}（${cm.startsOn}〜${cm.endsOn}）`).join(' / ') || 'なし'}</td>
                  <td>{c.contactsHidden ? <span className="muted">—</span> : `${yesNoLabel(c.smokes)}／劇中 ${yesNoLabel(c.canSmokeOnScreen)}`}</td>
                  <td><button type="button" className="text" onClick={() => setNgCast(ngCast?.id === c.id ? null : c)} aria-label={`${c.name} の NG 日`}>{ngCast?.id === c.id ? '閉じる' : '開く'}</button></td>
                  <td>{c.canEdit && <button type="button" className="text" disabled={busy} onClick={() => setEditing({id: c.id, version: c.version, form: formOf(c)})}>直す</button>}</td>
                </tr>))}
            </tbody>
          </table>
        )}
      {ngCast && <CastNgDays cast={ngCast} request={request} onChanged={() => setNgVersion((n) => n + 1)} />}
      {editing && (
        <form className="cast-editor" onSubmit={save} aria-label="キャストを直す">
          <h4>{editing.form.name || 'キャスト'} を直す</h4>
          <CastForm form={editing.form} setForm={(form) => setEditing({...editing, form})} partners={partners} />
          <div className="actions"><button disabled={busy}>保存する</button><button type="button" className="secondary" onClick={() => setEditing(null)}>やめる</button></div>
        </form>
      )}
      {creating && (
        <form className="cast-editor" onSubmit={create} aria-label="キャストを作る">
          <h4>{creating.link ? `${creating.link.characterName} のキャストを作る` : 'キャストを作る'}</h4>
          <CastForm form={creating.form} setForm={(form) => setCreating({...creating, form})} partners={partners} />
          <div className="actions"><button disabled={busy}>作る</button><button type="button" className="secondary" onClick={() => setCreating(null)}>やめる</button></div>
        </form>
      )}
      {state.body.isAdmin && !creating && <button type="button" className="secondary" onClick={() => setCreating({form: emptyForm(), link: null})}>役に結ばずに作る</button>}
      {notice && <Notice {...notice} onDismiss={() => setNotice(null)} />}
    </section>
  );
}

export default CastList;
