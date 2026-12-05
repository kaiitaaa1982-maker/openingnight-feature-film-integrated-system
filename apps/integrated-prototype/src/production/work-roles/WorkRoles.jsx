// 作品ごとの役目（制作 › 役目）。いまの役目を役目の語彙の順に並べ、管理者は人と役目を選んで付け、外せる（FR-PROD-SCHED-062・063）。
// 付けた・外した記録は表に追記で残る。キャストの連絡先・NG 日を見られる人は、この役目で決まる（FR-PROD-CAST-029・030）。
import React, {useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';

export function WorkRoles({workId, request}) {
  const [state, setState] = useState({loading: true});
  const [form, setForm] = useState({userId: '', roleCode: '', seat: '', reason: ''});
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => request(`/production/works/${workId}/roles`).then((body) => setState({body})).catch((error) => setState({error}));
  useEffect(() => { setState({loading: true}); load(); }, [workId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function grant(event) {
    event.preventDefault();
    setBusy(true); setNotice(null);
    try {
      await request(`/production/works/${workId}/roles`, {method: 'POST', body: JSON.stringify({userId: Number(form.userId), roleCode: form.roleCode, seat: form.seat || null, reason: form.reason || null})});
      const who = state.body.members.find((m) => String(m.id) === form.userId)?.name;
      const label = state.body.codes.find((c) => c.code === form.roleCode)?.label;
      setForm({userId: '', roleCode: '', seat: '', reason: ''});
      await load();
      setNotice({tone: 'ok', message: `${who} に「${label}」を付けました`});
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }
  async function end(role) {
    setBusy(true); setNotice(null);
    try {
      await request(`/production/work-roles/${role.id}/end`, {method: 'POST', body: JSON.stringify({})});
      await load();
      setNotice({tone: 'ok', message: `${role.userName} の「${role.roleLabel}」を外しました`});
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }

  if (state.error) return <Notice error={state.error} onRetry={load} />;
  if (!state.body) return <p className="production-note" aria-busy="true">読み込み中…</p>;
  const {roles, canEdit, members, codes, seats} = state.body;
  return (
    <section className="card production-card work-roles" aria-label="作品ごとの役目">
      <header className="section-head"><h3>役目</h3><span className="count">{roles.length} 件</span></header>
      {roles.length === 0
        ? <p className="empty">役目はまだありません。{canEdit ? '下で人と役目を選んで付けます。' : '管理者が付けます。'}</p>
        : (
          <table className="work-roles-table">
            <thead><tr><th scope="col">役目</th><th scope="col">人</th><th scope="col">付けた日</th>{canEdit && <th scope="col">外す</th>}</tr></thead>
            <tbody>
              {roles.map((role) => (
                <tr key={role.id}>
                  <td>{role.roleLabel}{role.seatLabel ? `（${role.seatLabel}）` : ''}</td>
                  <td>{role.userName}</td>
                  <td>{String(role.grantedAt || '').slice(0, 10).replaceAll('-', '/')}</td>
                  {canEdit && <td><button type="button" className="text" disabled={busy} onClick={() => end(role)} aria-label={`${role.userName} の${role.roleLabel}を外す`}>外す</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      {canEdit && (
        <form className="work-roles-form" onSubmit={grant}>
          <label>人<select value={form.userId} onChange={(e) => setForm({...form, userId: e.target.value})} required>
            <option value="">選ぶ</option>{members.map((m) => <option key={m.id} value={String(m.id)}>{m.name}</option>)}</select></label>
          <label>役目<select value={form.roleCode} onChange={(e) => setForm({...form, roleCode: e.target.value, seat: e.target.value === 'assistant_director' ? form.seat : ''})} required>
            <option value="">選ぶ</option>{codes.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>
          {form.roleCode === 'assistant_director' && (
            <label>席次<select value={form.seat} onChange={(e) => setForm({...form, seat: e.target.value})}>
              <option value="">なし</option>{Object.entries(seats).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
          )}
          <label>理由（任意）<input value={form.reason} maxLength={500} onChange={(e) => setForm({...form, reason: e.target.value})} /></label>
          <button disabled={busy || !form.userId || !form.roleCode}>役目を付ける</button>
        </form>
      )}
      {notice && <Notice {...notice} onDismiss={() => setNotice(null)} />}
    </section>
  );
}

export default WorkRoles;
