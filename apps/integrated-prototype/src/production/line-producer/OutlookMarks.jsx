// 予算書の行に印を付ける（ロケ香盤 › 見通し › 印を付ける）。行ごとに「台本から数えたどの量で動かすか」と比べ方を決める（FR-PROD-LPO-031〜033）。
// 印の無い行は予算書の額のまま（固定）。保存は、いまの印と違う行だけを送る。
import React, {useMemo, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {DRIVERS} from './drivers-model.mjs';
import {BASIS_LABEL, draftKey, markChanges, markOf, problemRows, signedYenText, yenText} from './line-producer-view-model.mjs';

const MAX_PER_REQUEST = 300;

export function OutlookMarks({workId, request, setup, outlook, onSaved, onClose}) {
  const [drafts, setDrafts] = useState({});
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const {changes, problems} = useMemo(() => markChanges(setup.marks, drafts), [setup.marks, drafts]);
  const problemOf = new Map(problems.map((p) => [draftKey(p.categoryCode, p.lineNo), p.message]));

  const valueOf = (line) => {
    const key = draftKey(line.categoryCode, line.lineNo);
    if (drafts[key]) return drafts[key];
    const mark = markOf(setup.marks, line.categoryCode, line.lineNo);
    return {driver: mark?.driver ?? 'fixed', basis: mark?.basis ?? ''};
  };
  const edit = (line, patch) => setDrafts((d) => {
    const key = draftKey(line.categoryCode, line.lineNo);
    const current = d[key] ?? valueOf(line);
    const next = {...current, ...patch};
    if (patch.driver === 'fixed') next.basis = '';
    if (patch.driver && patch.driver !== 'fixed' && !next.basis) next.basis = 'ratio';
    return {...d, [key]: next};
  });

  async function save() {
    setBusy(true); setNotice(null);
    try {
      for (let i = 0; i < changes.length; i += MAX_PER_REQUEST) {
        await request(`/production/works/${workId}/outlook-marks`, {method: 'POST', body: JSON.stringify({budgetVersionNo: setup.budgetVersion.versionNo, marks: changes.slice(i, i + MAX_PER_REQUEST)})});
      }
      setDrafts({});
      setNotice({tone: 'ok', message: `${changes.length}行の印を保存しました`});
      onSaved();
    } catch (error) { setNotice({tone: 'error', error, details: problemRows(error)}); } finally { setBusy(false); }
  }

  return (
    <section className="lp-block lp-section" aria-label="予算書の行に印を付ける">
      <h3>予算書の行に印を付ける</h3>
      <p className="lp-sub">動かしたい行だけ、量と比べ方を選んでください。「基準稿との比」は、予算書の額に今の稿の量÷基準稿の量を掛けます。「予算書の想定量との比べ」は、行の単価に今の稿の量を掛けます（行の単位と量の単位が同じ行だけ）。</p>
      <div className="lp-wrap"><table className="lp-grid">
        <thead><tr><th className="lp-sticky" scope="col">行</th><th scope="col" className="lp-num">予算額</th><th scope="col">動かす量</th><th scope="col">比べ方</th></tr></thead>
        <tbody>
          {setup.lines.map((line) => {
            const value = valueOf(line);
            const key = draftKey(line.categoryCode, line.lineNo);
            return (
              <tr key={key}>
                <td className="lp-sticky"><span className="lp-faint">{line.categoryCode}-{line.lineNo}</span> {line.name}{line.unit && <span className="lp-faint">　単位 {line.unit}</span>}</td>
                <td className="lp-num">{yenText(line.amountExTaxYen)}</td>
                <td><select aria-label={`${line.name}の動かす量`} value={value.driver} onChange={(e) => edit(line, {driver: e.target.value})}>
                  <option value="fixed">固定（予算書の額のまま）</option>
                  {DRIVERS.map((d) => <option key={d.key} value={d.key}>{d.label}（{d.unit}）</option>)}
                </select></td>
                <td>{value.driver === 'fixed' ? <span className="lp-faint">—</span> : (
                  <select aria-label={`${line.name}の比べ方`} value={value.basis} onChange={(e) => edit(line, {basis: e.target.value})}>
                    <option value="" disabled>選ぶ</option>
                    {Object.entries(BASIS_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>)}
                  {problemOf.has(key) && <div className="lp-red" style={{fontSize: 12}}>{problemOf.get(key)}</div>}</td>
              </tr>);
          })}
        </tbody>
      </table></div>
      {notice && <Notice {...notice} onDismiss={() => setNotice(null)} />}
      {/* 印を付ける場所（表の下）と結果（ページの上の信号）が離れているので、保存の隣にも、いまの見通しを出す */}
      {outlook && <p className="lp-live" aria-live="polite">いまの見通し　<b>{outlook.signalLabel}</b>　総額の差 {outlook.signal === 'unknown' ? '—' : `${signedYenText(outlook.totals.deltaYen)} 円`}{outlook.incomplete && outlook.signal !== 'unknown' ? '（数えた行だけ）' : ''}</p>}
      <div className="lp-fields">
        <button type="button" className="lp-btn" disabled={busy || changes.length === 0 || problems.length > 0} onClick={save}>{changes.length ? `${changes.length}行の印を保存する` : '印を保存する'}</button>
        <button type="button" className="lp-btn ghost" onClick={onClose}>閉じる</button>
        {changes.length === 0 && Object.keys(drafts).length === 0 && <span className="lp-sub">変えた行はありません</span>}
      </div>
    </section>
  );
}

export default OutlookMarks;
