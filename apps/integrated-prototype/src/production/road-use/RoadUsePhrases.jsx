// 道路使用の申請書に入れる定型文を選ぶ所と、組織の定型文を足す・止める所（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順2）。
// 選んだ文はそのまま書類に入り、AI（あれば）か決まった文は残りだけを書く。足す文の検査（決まり A の語・長さ）は受け口がする
import React, {useState} from 'react';
import {PHRASE_KINDS, TITLE_TOKEN, picksOverflow} from './road-use-phrases-model.mjs';
export {defaultPicks, picksBody, picksOverflow, withNewPhrases} from './road-use-phrases-model.mjs';

export default function RoadUsePhrases({workId, phrases, picks, onPick, canEdit, disabled, request, onChanged, onError}) {
  const [kind, setKind] = useState('method'), [text, setText] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const toggle = (field, no) => onPick({...picks, [field]: picks[field].includes(no) ? picks[field].filter((n) => n !== no) : [...picks[field], no]});
  async function add() {
    if (!text.trim()) { setProblem('定型文を入れてください'); return; }
    setBusy(true); setProblem('');
    try {
      await request(`/production/${workId}/road-use-phrases`, {method: 'POST', body: JSON.stringify({kind, text: text.trim()})});
      setText(''); onChanged();
    } catch (error) { setProblem(error?.message || '足せませんでした'); } finally { setBusy(false); }
  }
  async function stop(phrase) {
    if (!window.confirm(`「${phrase.text}」を止めますか（次から選べなくなります。作った書類は変わりません）`)) return;
    setBusy(true);
    try { await request(`/production/${workId}/road-use-phrases/${phrase.no}/stop`, {method: 'POST', body: '{}'}); onChanged(); } catch (error) { onError(error); } finally { setBusy(false); }
  }
  const of = (k) => phrases.filter((p) => p.kind === k);
  const off = disabled || busy;
  return (
    <fieldset className="ru-phrases" aria-label="書類に入れる定型文">
      <legend>書類に入れる定型文</legend>
      <label className="ru-grow"><span>{PHRASE_KINDS.purpose}</span>
        <select aria-label="目的の定型文" value={picks.purpose ?? ''} disabled={off} onChange={(e) => onPick({...picks, purpose: e.target.value ? Number(e.target.value) : null})}>
          <option value="">定型文を使わない</option>
          {of('purpose').map((p) => <option key={p.no} value={p.no}>{p.text}</option>)}
        </select></label>
      {[['method', 'method'], ['note', 'notes']].map(([k, field]) => (
        <div key={k} className="ru-phrase-group" role="group" aria-label={`${PHRASE_KINDS[k]}の定型文`}>
          <span className="ru-faint">{PHRASE_KINDS[k]}</span>
          {of(k).length ? of(k).map((p) => (
            <label key={p.no} className="ru-check"><input type="checkbox" checked={picks[field].includes(p.no)} disabled={off} onChange={() => toggle(field, p.no)} />{p.text}</label>
          )) : <span className="ru-faint">なし</span>}
        </div>
      ))}
      {picksOverflow(picks, phrases).map((line) => <p key={line} className="ru-bad" role="alert">{line}。選ぶ文を減らしてください</p>)}
      {phrases.some((p) => p.kind === 'purpose' && p.text.includes(TITLE_TOKEN)) && <p className="ru-faint">{TITLE_TOKEN}は書類で作品の題に置き換わります</p>}
      {canEdit && (
        <details className="ru-fold"><summary>定型文を足す・止める</summary>
          <div className="ru-tools ru-make-row">
            <label><span>種類</span>
              <select aria-label="足す定型文の種類" value={kind} disabled={off} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(PHRASE_KINDS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select></label>
            <label className="ru-grow"><span>文</span>
              <input aria-label="足す定型文" value={text} disabled={off} placeholder="例: 照明は使わない" onChange={(e) => { setProblem(''); setText(e.target.value); }} /></label>
            <button type="button" disabled={off} onClick={add}>足す</button>
          </div>
          {problem && <p className="ru-bad" role="alert">{problem}</p>}
          <ul className="ru-phrase-list" aria-label="組織の定型文">
            {phrases.map((p) => <li key={p.no}><span className="ru-tag">{PHRASE_KINDS[p.kind]}</span> {p.text} <button type="button" disabled={off} aria-label={`「${p.text}」を止める`} onClick={() => stop(p)}>止める</button></li>)}
          </ul>
        </details>
      )}
    </fieldset>
  );
}
