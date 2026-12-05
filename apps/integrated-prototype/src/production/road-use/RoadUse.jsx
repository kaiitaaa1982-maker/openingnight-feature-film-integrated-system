// 道路使用の依頼（ロケハン › 地点の地点の詳細。会社ルートの plans/2026-11-23-location-scout.md の手順6・モックの案B「線を引く → 下書きを見る」の2段）。
// 1 線: 地図（鍵があるとき）を押して点を足し、直線で結ぶ。鍵が無い・読めないときは、スクショを上げて手で線を引く（見取り図と同じ部品）。
// 2 下書き: 場所・使う日と時刻・提出先の候補・3つの寸法（測るまで未確認の赤い枠。地図から出した長さは別の行に「地図から（目安）」）・申請の最終日・結んだ申請。
// 依頼を出したあとは、人が 2 下書き で提出先と場所を選んで「申請書を作る」を押すと、申請書（警視庁の様式に重ねた2ページ）と略図の PDF が付いた
// 許可申請の準備の版が入る（brain の D-070。線の無いスクショだけの依頼は「申請の下書きを作る」で書類なしの版。会社ルートの plans/2026-11-30-demo-real-parity.md の手順4）。
// Claude Code が申請書・略図を作って入れる道（裁定 S1）も残る。
// 論理は road-use-model.mjs（試験: test/road-use-model.test.mjs）。この部品は描画と受け口の呼び出しだけを持つ。見た目は docs/design/integrated-system-visual.md
import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import RoadUseMap from './RoadUseMap.jsx';
import RoadUseGuide from './RoadUseGuide.jsx';
import RoadUsePhrases, {defaultPicks, picksBody, picksOverflow, withNewPhrases} from './RoadUsePhrases.jsx';
import {guideStep, hereTarget} from './road-use-guide-model.mjs';
import LineFigure from './LineFigure.jsx';
import ProductionLocationPlan from '../../ProductionLocationPlan.jsx';
import {readAsBase64, shrinkImage} from '../shoot-records/ShootRecords.jsx';
import {uploadName} from '../../source-documents/source-upload-model.mjs';
import {
  HEADING_CHOICES, MARK_KINDS, headingName, ROAD_USE_STATES, VEHICLE_USES, vehicleText, addMark, addVertex, clearLines, finishLine, mapHint, moveVertex, removeMark, updateMark, dimensionProblem, editorBody, editorFrom, humanDraftBody, isUnmeasured, mapLengthMeters, placeText, pointCount, sortRequests, undoVertex,
} from './road-use-model.mjs';
import {CLAUDE_URL, askClaudeText, canAskClaude} from './road-use-ask-model.mjs';
import './road-use.css';

const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '—');
export const span = (a, b) => (!a ? '—' : a === b || !b ? md(a) : `${md(a)}〜${md(b)}`);
const DIMS = [['sidewalkWidth', '歩道の幅'], ['useWidth', '使う幅'], ['length', '長さ']];

// スクショの中身（data: の URL）を読む
function useSketchUrl(request, workId, documentId) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!documentId) { setUrl(null); return undefined; }
    request(`/production/${workId}/road-use-requests/sketch/${documentId}`).then((r) => { if (alive) setUrl(`data:${r.mimeType};base64,${r.base64}`); }, () => { if (alive) setUrl(''); });
    return () => { alive = false; };
  }, [workId, documentId]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

// 2 下書き の表（許可申請の画面からも、読むだけで使う）
export function DraftSheet({view, editor, editable = false, onEdit, location = null, point = null, sceneNos = [], hereDate = false}) {
  const place = view?.place || placeText(point ? {name: point.name} : null, location);
  const unmeasured = DIMS.filter(([field]) => isUnmeasured(editor[field])).length;
  const mapLength = mapLengthMeters(editor.lines);
  const field = (name, props = {}) => (editable
    ? <input aria-label={props.label} value={editor[name] ?? ''} type={props.type || 'text'} inputMode={props.inputMode} placeholder={props.placeholder} onChange={(e) => onEdit({[name]: e.target.value})} />
    : <span>{props.show ?? (editor[name] || '—')}</span>);
  return (
    <div className="ru-draft">
      {unmeasured > 0 && <p className="ru-alert" role="status">! 要確認 {unmeasured}　寸法が未確認</p>}
      {view?.applicationAdvanced && <p className="ru-bad" role="status">申請は{view.application.stateLabel}の段。線・日付を変えるときは新しく依頼</p>}
      <table className="ru-sheet" aria-label="申請の下書き">
        <tbody>
          <tr><th scope="row">場所</th><td>{place || '—'}</td></tr>
          <tr className={hereDate ? 'ru-here' : undefined}><th scope="row">使う日{hereDate && <HereTag />}</th><td><div className="ru-pair">{field('startsOn', {label: '使う日', type: 'date', show: span(editor.startsOn, editor.endsOn)})}{editable && field('endsOn', {label: '使う日の終わり', type: 'date'})}</div></td></tr>
          <tr><th scope="row">時刻</th><td><div className="ru-pair">{field('startTime', {label: '始めの時刻', type: 'time', show: editor.startTime ? `${editor.startTime}〜${editor.endTime || ''}` : '—'})}{editable && field('endTime', {label: '終わりの時刻', type: 'time'})}</div></td></tr>
          <VehicleRow editor={editor} editable={editable} onEdit={onEdit} />
          <SceneRow editor={editor} editable={editable} onEdit={onEdit} sceneNos={sceneNos} />
          <LeadRow editor={editor} editable={editable} onEdit={onEdit} />
          <tr><th scope="row">提出先</th><td>{view?.application?.officeName ? <>{view.application.officeName} <span className="ru-tag">候補</span></> : '—'}</td></tr>
          {DIMS.map(([name, label]) => {
            const bad = dimensionProblem(editor[name]), empty = isUnmeasured(editor[name]);
            return (
              <tr key={name}><th scope="row">{label} m</th>
                <td className={bad || empty ? 'ru-red' : ''}>
                  {editable ? <input aria-label={`${label} m`} inputMode="decimal" placeholder="未確認" value={editor[name] ?? ''} aria-invalid={bad ? 'true' : undefined} onChange={(e) => onEdit({[name]: e.target.value})} />
                    : <span>{empty ? '未確認' : editor[name]}</span>}
                  {bad && <small className="ru-bad">{bad}</small>}
                </td></tr>
            );
          })}
          <tr><th scope="row">地図から</th><td className="ru-faint">{mapLength == null ? '—' : mapLength === 0 ? '0 m（目安。点が重なっている）' : `${mapLength} m（目安）`}</td></tr>
          <tr><th scope="row">最終日</th><td>{view?.applyBy ? md(view.applyBy) : '—'}</td></tr>
          <tr><th scope="row">申請</th><td>{view?.application ? <><span className="ru-tag">{view.application.stateLabel}</span> 版 {view.application.versionNo}</> : '—'}</td></tr>
          <tr><th scope="row">メモ</th><td>{field('note', {label: 'メモ'})}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

// 撮影で車両を使うか（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順3）。未確認は赤
function VehicleRow({editor, editable, onEdit}) {
  const use = editor.vehicleUse ?? 'unverified';
  const shown = vehicleText({use, count: editor.vehicleCount ? Number(editor.vehicleCount) : null, note: editor.vehicleNote || null});
  return (
    <tr><th scope="row">車両</th>
      <td className={use === 'unverified' ? 'ru-red' : ''}>
        {editable ? (
          <div className="ru-pair">
            <select aria-label="撮影で車両を使うか" value={use} onChange={(e) => onEdit(e.target.value === 'use' ? {vehicleUse: 'use'} : {vehicleUse: e.target.value, vehicleCount: '', vehicleNote: ''})}>
              {Object.entries(VEHICLE_USES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            {use === 'use' && <input aria-label="車両の台数" inputMode="numeric" placeholder="台数" value={editor.vehicleCount ?? ''} onChange={(e) => onEdit({vehicleCount: e.target.value})} />}
            {use === 'use' && <input aria-label="車両の一言" placeholder="例: 劇用車1台が走る" value={editor.vehicleNote ?? ''} onChange={(e) => onEdit({vehicleNote: e.target.value})} />}
          </div>
        ) : <span>{shown ?? '未確認'}</span>}
      </td></tr>
  );
}
// 現場責任者（申請書の表紙。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）。そろわなければ赤
function LeadRow({editor, editable, onEdit}) {
  const missing = !String(editor.leadName || '').trim() || !String(editor.leadAddress || '').trim() || !String(editor.leadTel || '').trim();
  return (
    <tr><th scope="row">現場責任者</th>
      <td className={missing ? 'ru-red' : ''}>
        {editable ? (
          <div className="ru-pair">
            <input aria-label="現場責任者の名前" placeholder="名前" maxLength={40} value={editor.leadName ?? ''} onChange={(e) => onEdit({leadName: e.target.value})} />
            <input aria-label="現場責任者の電話" inputMode="tel" placeholder="電話" maxLength={30} value={editor.leadTel ?? ''} onChange={(e) => onEdit({leadTel: e.target.value})} />
            <input aria-label="現場責任者の住所" placeholder="住所" maxLength={200} value={editor.leadAddress ?? ''} onChange={(e) => onEdit({leadAddress: e.target.value})} />
          </div>
        ) : <span>{[editor.leadName, editor.leadTel, editor.leadAddress].filter(Boolean).join('　') || '未入力'}</span>}
      </td></tr>
  );
}
// シーン番号は数の順（2 が 10 より前）
const SCENE_ORDER = new Intl.Collator('ja', {numeric: true});
// 使うシーン（作品の香盤のシーン番号から選ぶ。台本の抜粋に使う）。香盤から消えた番号は札を付けて残す
function SceneRow({editor, editable, onEdit, sceneNos}) {
  const chosen = editor.scenes ?? [];
  const gone = chosen.filter((no) => !sceneNos.includes(no));
  const shown = [...sceneNos].sort(SCENE_ORDER.compare);
  const toggle = (no) => onEdit({scenes: (chosen.includes(no) ? chosen.filter((n) => n !== no) : [...chosen, no]).sort(SCENE_ORDER.compare)});
  return (
    <tr><th scope="row">使うシーン</th>
      <td className={chosen.length ? '' : 'ru-red'}>
        {editable ? (
          <div className="ru-scenes" role="group" aria-label="使うシーン">
            {shown.length ? shown.map((no) => <label key={no} className="ru-check"><input type="checkbox" checked={chosen.includes(no)} onChange={() => toggle(no)} />{no}</label>)
              : <span className="ru-faint">香盤にシーンがありません</span>}
            {gone.map((no) => <label key={no} className="ru-check"><input type="checkbox" checked onChange={() => toggle(no)} />{no} <span className="ru-tag">香盤に無い</span></label>)}
          </div>
        ) : <span>{chosen.length ? chosen.join('・') : '未確認'}</span>}
      </td></tr>
  );
}

// 保存済みの依頼を開いたときの「次にすること」（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の案A）。いまの段ですることを1つの箱で出す。
// 5 申請書: 提出先・場所と「申請書を作る」（直した所も一緒に保存してから作る）。6 寸法: できた書類への道と、寸法の欄と「寸法を保存して申請書を作り直す」。
// 7 提出: 許可申請の画面へ。結んだ申請が準備のあいだは「申請書を作り直す」もできる（申請に新しい版を足す）
const permitsHref = (workId) => `?p=permits&pwork=${encodeURIComponent(workId)}`;
const canEditFor = (editable, view) => editable && view?.state !== 'withdrawn';
const HereTag = () => <span className="ru-here-tag" aria-hidden="true">次はここ</span>;

function NextStep({workId, view, editor, location, point, aiTexts, phrases = [], request, onEdit, saveIfDirty, onSaved, onError, dock = null}) {
  const {no, done} = guideStep({view, editor, point});
  const [offices, setOffices] = useState(null);
  const [officeId, setOfficeId] = useState(() => (view.application?.officeId ? String(view.application.officeId) : ''));
  const [place, setPlace] = useState(() => view.application?.place || view.place || placeText(point ? {name: point.name} : null, location) || '');
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const [picks, setPicks] = useState(() => defaultPicks(phrases));
  // 開いている間に足した定型文は、選んだ形に足す（足したのに書類に入らない、を避ける）
  const seenPhrases = useRef(new Set(phrases.map((p) => p.no)));
  useEffect(() => {
    setPicks((now) => withNewPhrases(now, phrases, seenPhrases.current));
    seenPhrases.current = new Set(phrases.map((p) => p.no));
  }, [phrases]);
  // 線の有無と日付は、まだ保存していない直しも含めた編集の値で決める（押すと一緒に保存するので、保存した値と同じになる）
  const withDocuments = editor.lines.some((line) => line.length);
  // AI が文章を書く組織で、今日の回数を使い切ったら押せない（brain の D-070 の6）
  const aiUsedUp = withDocuments && Boolean(aiTexts?.enabled) && aiTexts.remaining <= 0;
  // 選んだ定型文が書類の枠を超えるあいだは押せない（AI の回数を使わない）
  const overflow = withDocuments && picksOverflow(picks, phrases).length > 0;
  const canRemake = view.state === 'drafted' && view.application?.state === 'draft' && withDocuments;
  useEffect(() => {
    let alive = true;
    request('/permits').then((r) => { if (alive) setOffices(r.offices || []); }, (error) => { if (alive) { setOffices([]); onError(error); } });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function make() {
    const {body, problem: bad} = humanDraftBody({...view, state: 'requested', startsOn: editor.startsOn, endsOn: editor.endsOn}, {officeId, place});
    if (bad) { setProblem(bad); return; }
    setBusy(true);
    let version = null;
    try {
      version = await saveIfDirty();
      if (version == null) { setProblem('直した所に誤りがあります。下の「日時・寸法・メモを直す」を開いて確かめてください'); return; }
      const path = withDocuments ? 'application' : 'draft';
      const sent = withDocuments ? {officeId: body.officeId, place: body.place, phrases: picksBody(picks, phrases)} : body;
      await request(`/production/${workId}/road-use-requests/${encodeURIComponent(view.key)}/${path}`, {method: 'POST', headers: {'If-Match': String(version)}, body: JSON.stringify(sent)});
      onSaved({keepOpen: true});
    } catch (error) {
      // 保存は通って書類で失敗したときは、保存した版を読み直してから知らせる（古い版のまま押し直すと 409 になるため）
      if (version != null && version !== view.version) onSaved({keepOpen: true});
      onError(error);
    } finally { setBusy(false); }
  }
  const phraseBox = <RoadUsePhrases workId={workId} phrases={phrases} picks={picks} onPick={setPicks} canEdit disabled={busy} request={request}
    onChanged={() => onSaved({keepOpen: true})} onError={onError} />;
  const textSource = withDocuments && <span className="ru-faint">{aiTexts?.enabled ? `文章は AI（今日あと${aiTexts.remaining}回）` : '文章は決まった文'}</span>;
  const status = (<>{problem && <span className="ru-bad" role="alert">{problem}</span>}{busy && <span className="ru-faint" role="status">{withDocuments ? '書類を作っています…' : '送信中…'}</span>}</>);
  // 主ボタンの帯。いちばん下（dock）へ出し、まだ dock が無い最初の描画では出さない
  const docked = (what, children) => dock && createPortal(
    <div className="ru-tools ru-dock ru-here" role="group" aria-label="次はここ"><HereTag /><span className="ru-dock-what">{what}</span>{children}</div>, dock);
  const officeFields = offices && offices.length === 0 ? <p className="ru-faint">提出先がありません。<a className="ru-link" href={permitsHref(workId)}>許可申請の画面</a>で提出先を足してください</p> : (
    <>
      <label><span>提出先</span>
        <select aria-label="提出先" value={officeId} disabled={busy || !offices} onChange={(e) => { setProblem(''); setOfficeId(e.target.value); }}>
          <option value="">—</option>{(offices || []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
      <label className="ru-grow"><span>場所（番地まで）</span>
        <input aria-label="申請の場所" value={place} disabled={busy} onChange={(e) => { setProblem(''); setPlace(e.target.value); }} /></label>
    </>
  );
  if (done) return <section className="ru-next" aria-label="次にすること"><h6>許可が出ました</h6><a className="ru-link" href={permitsHref(workId)}>許可申請へ</a></section>;
  if (no === 5) {
    return (
      <section className="ru-next" aria-label="次にすること">
        <h6>次にすること：{withDocuments ? '申請書を作る' : '申請の下書きを作る'}</h6>
        <div className="ru-tools ru-make-row">{officeFields}</div>
        {withDocuments && phraseBox}
        <p className="ru-faint">押すボタンは画面の下の帯（次はここ）にあります</p>
        {docked(withDocuments ? '提出先・場所・定型文を確かめて' : '提出先・場所を確かめて', <>
          <button type="button" className="main" disabled={busy || aiUsedUp || overflow || !offices?.length} onClick={make}>{withDocuments ? '申請書を作る' : '申請の下書きを作る'}</button>
          {textSource}{status}</>)}
      </section>
    );
  }
  const madeBox = view.application && (
    <section className="ru-done" aria-label="できた書類">
      <h6>{withDocuments ? '申請の一式ができました' : '申請の下書きができました'}</h6>
      {withDocuments && <p className="ru-faint">表紙・航空写真・略図・台本の抜粋の1つの PDF。データで出すか、2部印刷して出す</p>}
      <div className="ru-tools"><a className="ru-link" href={permitsHref(workId)}>許可申請で開く</a><span className="ru-tag">{view.application.stateLabel} 版 {view.application.versionNo}</span></div>
    </section>
  );
  if (no === 6) {
    return (
      <>
        {madeBox}
        <section className="ru-next" aria-label="次にすること">
          <h6>次にすること：現地で寸法を測って入れる</h6>
          <div className="ru-tools ru-make-row">
            {DIMS.map(([name, label]) => {
              const bad = dimensionProblem(editor[name]);
              return (<label key={name}><span>{label} m</span>
                <input aria-label={`${label} m`} inputMode="decimal" placeholder="未確認" value={editor[name] ?? ''} aria-invalid={bad ? 'true' : undefined} disabled={busy}
                  onChange={(e) => onEdit({[name]: e.target.value})} />{bad && <small className="ru-bad">{bad}</small>}</label>);
            })}
          </div>
          <p className="ru-faint">押すボタンは画面の下の帯（次はここ）にあります</p>
          {canRemake && phraseBox}
          {docked('寸法を入れたら', <>
            {canRemake ? <button type="button" className="main" disabled={busy || aiUsedUp || overflow} onClick={make}>寸法を保存して申請書を作り直す</button>
              : <button type="button" className="main" disabled={busy} onClick={async () => { setBusy(true); try { if (await saveIfDirty() != null) onSaved({keepOpen: true}); else setProblem('直した所に誤りがあります。下の「日時・寸法・メモを直す」を開いて確かめてください'); } catch (error) { onError(error); } finally { setBusy(false); } }}>寸法を保存する</button>}
            {canRemake && textSource}{status}
          </>)}
        </section>
      </>
    );
  }
  // 7 提出
  const draftLeft = view.application?.state === 'draft';
  return (
    <>
      {madeBox}
      <section className="ru-next" aria-label="次にすること">
        <h6>{draftLeft ? '次にすること：許可申請の画面で一式を印刷して、警察署へ出す' : `許可申請は「${view.application?.stateLabel ?? '—'}」の段です`}</h6>
        <div className="ru-tools">
          <a className="ru-link" href={permitsHref(workId)}>許可申請へ</a>
          {canRemake && <button type="button" disabled={busy || aiUsedUp || overflow} onClick={make}>申請書を作り直す</button>}
          {canRemake && textSource}{status}
        </div>
        {canRemake && <details className="ru-fold"><summary>書類に入れる定型文を変える</summary>{phraseBox}</details>}
      </section>
    </>
  );
}

// 「Claude に頼む」: 申請書・略図・付近地図まで Claude に作ってもらう文をコピーし、Claude を開く先を出す（road-use-ask-model.mjs）。
// 代表が Claude に貼って送ると、その場で作って許可申請の準備の版に入れる。見回り（毎時7分）を待たずに頼むための道
function AskClaude({workId, view, location, point, dirty}) {
  const [state, setState] = useState(''); // '' | 'copied' | 'manual'
  const message = askClaudeText({workId, view, point, location});
  if (!message) return null;
  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setState('copied');
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setState('manual'); // 写せないときは文を出して、手で選んで写してもらう
    }
  }
  return (
    <section className="ru-make" aria-label="Claude に頼む">
      <h6>Claude に頼む</h6>
      <div className="ru-tools ru-make-row">
        <button type="button" disabled={dirty} title={dirty ? '先に保存' : undefined} onClick={copy}>頼む文をコピー</button>
        <a className="ru-link" href={CLAUDE_URL} target="_blank" rel="noopener noreferrer">Claude を開く</a>
        {dirty && <span className="ru-faint">先に保存</span>}
        {state === 'copied' && <span className="ru-faint" role="status">コピーしました。Claude に貼って送ってください</span>}
      </div>
      {state === 'manual' && (
        <label className="ru-ask-text"><span>この文を Claude に貼って送ってください</span>
          <textarea aria-label="頼む文" readOnly rows={6} value={message} onFocus={(e) => e.target.select()} /></label>
      )}
    </section>
  );
}

// カメラと被写体の印の表（名前・カメラの向き・消す）。印は地図で置く
function MarkList({marks, editable, editor, onEdit}) {
  if (!marks.length) return <p className="ru-faint">カメラ・被写体 未確認</p>;
  return (
    <table className="ru-sheet ru-marks" aria-label="カメラと被写体の印">
      <tbody>
        {marks.map((mark, index) => (
          <tr key={index}>
            <th scope="row">{MARK_KINDS[mark.kind]}</th>
            <td>{editable ? <input aria-label={`印${index + 1}の名前`} value={mark.label} maxLength={20} onChange={(event) => onEdit(updateMark(editor, index, {label: event.target.value}))} />
              : <span>{mark.label}</span>}</td>
            <td>{mark.kind === 'camera' && (editable
              ? <select aria-label={`印${index + 1}の向き`} value={mark.heading ?? ''} className={mark.heading == null ? 'ru-red' : ''}
                onChange={(event) => onEdit(updateMark(editor, index, {heading: event.target.value === '' ? null : Number(event.target.value)}))}>
                <option value="">向き 未確認</option>{HEADING_CHOICES.map((choice) => <option key={choice.heading} value={choice.heading}>{choice.name}</option>)}
                {mark.heading != null && !HEADING_CHOICES.some((choice) => choice.heading === mark.heading) && <option value={mark.heading}>{`${headingName(mark.heading)}（${mark.heading}°）`}</option>}
              </select>
              : <span className={mark.heading == null ? 'ru-red' : ''}>{mark.heading == null ? '向き 未確認' : HEADING_CHOICES.find((choice) => choice.heading === mark.heading)?.name ?? `${headingName(mark.heading)}（${mark.heading}°）`}</span>)}</td>
            <td>{editable && <button type="button" aria-label={`印${index + 1}を消す`} onClick={() => onEdit(removeMark(editor, index))}>消す</button>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Editor({workId, location, point, view, mapsKey, editable, request, onSaved, onClose, onError, aiTexts = null, phrases = [], sceneNos = [], dirtyRef = null}) {
  const [editor, setEditor] = useState(() => editorFrom(view));
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const [mapFailed, setMapFailed] = useState(false);
  const [mode, setMode] = useState(() => (view?.sketch && !view.lines.length ? 'sketch' : 'map'));
  // 地図を押したときに足すもの: 線の点・カメラの印・被写体の印（決まり H）
  const [placing, setPlacing] = useState('line');
  // 保存した依頼の主ボタンは、いちばん下の帯（dock）へ出す（線を直したあとに上へ戻らずに押せる。手順3）
  const [dock, setDock] = useState(null);
  const [backdrop, setBackdrop] = useState(null);
  const savedSketch = useSketchUrl(request, workId, editor.sketchImage ? null : editor.sketchDocumentId);
  const file = useRef(null);
  const useMap = Boolean(mapsKey) && !mapFailed && mode === 'map';
  const edit = (patch) => { setProblem(''); setEditor((current) => ({...current, ...patch})); };
  const label = view ? `依頼 ${span(view.startsOn, view.endsOn)}` : '新しい依頼';
  const here = canEditFor(editable, view) ? hereTarget({view, editor, point}) : null;

  async function pickSketch(original) {
    try {
      const shrunk = await shrinkImage(original);
      const base64 = await readAsBase64(shrunk);
      setBackdrop(`data:${shrunk.type};base64,${base64}`);
      edit({sketchImage: {fileName: uploadName(shrunk.name), mimeType: shrunk.type, base64}, sketchStrokes: []});
    } catch (error) { onError(error); }
  }
  async function save() {
    const {body, problem: bad} = editorBody(editor, {locationKey: location.key, pointKey: point.key});
    if (bad) { setProblem(bad); return; }
    setBusy(true);
    try {
      if (editor.key) await request(`/production/${workId}/road-use-requests/${encodeURIComponent(editor.key)}`, {method: 'PUT', headers: {'If-Match': String(editor.version)}, body: JSON.stringify(body)});
      else await request(`/production/${workId}/road-use-requests`, {method: 'POST', body: JSON.stringify(body)});
      onSaved({keepOpen: Boolean(editor.key)});
    } catch (error) { onError(error); } finally { setBusy(false); }
  }
  async function withdraw() {
    if (!globalThis.confirm?.('この依頼を取り下げますか。申請の下書きは許可申請の画面に残ります')) return;
    setBusy(true);
    try {
      await request(`/production/${workId}/road-use-requests/${encodeURIComponent(editor.key)}/withdraw`, {method: 'POST', headers: {'If-Match': String(editor.version)}, body: '{}'});
      onSaved();
    } catch (error) { onError(error); } finally { setBusy(false); }
  }
  const canEdit = editable && view?.state !== 'withdrawn';
  const dirty = Boolean(editor.sketchImage) || JSON.stringify(editorBody(editor, {}).body) !== JSON.stringify(editorBody(editorFrom(view), {}).body);
  if (dirtyRef) dirtyRef.current = dirty;
  // 直した所を保存してから次の操作をする（「申請書を作る」が先に保存で止まらないように）。保存したあとの版を返す。直していなければ今の版
  async function saveIfDirty() {
    if (!dirty) return view.version;
    const {body, problem: bad} = editorBody(editor, {});
    if (bad) { setProblem(bad); return null; }
    const saved = await request(`/production/${workId}/road-use-requests/${encodeURIComponent(editor.key)}`, {method: 'PUT', headers: {'If-Match': String(editor.version)}, body: JSON.stringify(body)});
    return saved.version;
  }
  const lineTools = (
    <div className={`ru-stage${here === 'line' ? ' ru-here' : ''}`}>
      {here === 'line' && <HereTag />}
      {canEdit && (
        <div className="ru-tools" role="group" aria-label="線の道具">
          {mapsKey && !mapFailed && <button type="button" aria-pressed={mode === 'map'} className={mode === 'map' ? 'on' : ''} onClick={() => setMode('map')}>地図</button>}
          {mapsKey && !mapFailed && <button type="button" aria-pressed={mode === 'sketch'} className={mode === 'sketch' ? 'on' : ''} onClick={() => setMode('sketch')}>スクショ</button>}
          {useMap && (
            <span className="ru-seg" role="group" aria-label="地図で置くもの">
              {[['line', '線'], ['camera', MARK_KINDS.camera], ['subject', MARK_KINDS.subject]].map(([value, name]) => (
                <button key={value} type="button" aria-pressed={placing === value} className={placing === value ? 'on' : ''} onClick={() => setPlacing(value)}>{name}</button>))}
            </span>
          )}
          {useMap && <button type="button" disabled={busy} onClick={() => edit(finishLine(editor))}>線を終えて次の区間</button>}
          {useMap && <button type="button" disabled={busy || !pointCount(editor)} onClick={() => edit(undoVertex(editor))}>戻す</button>}
          {useMap && <button type="button" disabled={busy || !pointCount(editor)} onClick={() => edit(clearLines(editor))}>消す</button>}
          {!useMap && <button type="button" disabled={busy} onClick={() => file.current?.click()}>スクショを選ぶ</button>}
          <input ref={file} className="ru-hide" type="file" accept="image/*" tabIndex={-1} aria-hidden="true"
            onChange={(event) => { const [picked] = event.target.files; event.target.value = ''; if (picked) pickSketch(picked); }} />
          {useMap && <span className="ru-faint">{pointCount(editor)}点</span>}
        </div>
      )}
      {useMap && <RoadUseMap mapsKey={mapsKey} label={`${point.name || '地点'}の道路使用の地図`} point={point} address={location.address} lines={editor.lines} marks={editor.marks}
        editable={canEdit && !busy} hint={mapHint(editor, placing)} onAdd={(lat, lng) => edit(placing === 'line' ? addVertex(editor, lat, lng) : addMark(editor, placing, lat, lng))}
        onMove={(lineIndex, pointIndex, lat, lng) => edit(moveVertex(editor, lineIndex, pointIndex, lat, lng))} onFinish={() => { if (placing === 'line') edit(finishLine(editor)); }}
        onFail={() => setMapFailed(true)} />}
      {(editor.marks.length > 0 || useMap) && <MarkList marks={editor.marks} editable={canEdit && !busy} onEdit={edit} editor={editor} />}
      {mapFailed && <p className="ru-faint" role="status">地図を読み込めません</p>}
      {!useMap && (backdrop || savedSketch) && (
        <ProductionLocationPlan locationName={point.name || '地点'} label={`${point.name || '地点'}のスクショ`} heading="" help="" initialTool="red" penLabels={{blue: '黒ペン', red: '赤ペン'}} backdrop={backdrop || savedSketch}
          value={editor.sketchStrokes} onChange={(strokes) => edit({sketchStrokes: strokes})} disabled={!canEdit || busy} />
      )}
      {!useMap && !backdrop && !savedSketch && <p className="ru-faint">スクショなし</p>}
      {!useMap && editor.lines.length > 0 && <p className="ru-faint">地図の線 {editor.lines.length}本</p>}
      {/* 地図（JS）を出さない間（スクショ・地図が読めない）は白い地の線の図。地図の絵は呼ばない */}
      {!useMap && editor.lines.length > 0 && <LineFigure lines={editor.lines} title={view?.place || point.name || ''} label={`${point.name || '地点'}の線`} mapsKey={null} />}
    </div>
  );
  const sheet = (
    <div className="ru-stage">
      <DraftSheet view={view} editor={editor} editable={canEdit} onEdit={edit} location={location} point={point} sceneNos={sceneNos} hereDate={here === 'date'} />
      {canEdit && (
        <div className={view ? 'ru-tools' : `ru-tools ru-dock${here === 'submit' ? ' ru-here' : ''}`} role={view ? undefined : 'group'} aria-label={view ? undefined : '次はここ'}>
          {here === 'submit' && <HereTag />}
          <button type="button" className="main" disabled={busy} onClick={save}>{editor.key ? '保存' : '依頼する'}</button>
          {problem && <span className="ru-bad" role="alert">{problem}</span>}
          {busy && <span className="ru-faint" role="status">送信中…</span>}
        </div>
      )}
    </div>
  );
  const title = view?.place || point.name || '地点';
  return (
    <article className="ru-editor" aria-label={label}>
      <header className="ru-card-head">
        <div>
          <div className="ru-card-title">{title}</div>
          <div className="ru-faint">{span(editor.startsOn || view?.startsOn, editor.endsOn || view?.endsOn)}{(editor.startTime || view?.startTime) ? ` ${editor.startTime || view?.startTime}〜${editor.endTime || view?.endTime || ''}` : ''}</div>
        </div>
        {view && <span className={`ru-tag${view.state === 'requested' ? ' is-on' : ''}`}>{ROAD_USE_STATES[view.state]}</span>}
        <button type="button" className="ru-close" onClick={onClose}>閉じる</button>
      </header>
      <RoadUseGuide view={view} editor={editor} point={point} />
      {!view ? (
        // 新しい依頼: 線を引いて日時を入れ、「依頼する」（畳まずに上から順に）
        <>{lineTools}{sheet}</>
      ) : (
        <>
          {canEdit && <NextStep workId={workId} view={view} editor={editor} location={location} point={point} aiTexts={aiTexts} phrases={phrases} request={request} onEdit={edit}
            saveIfDirty={saveIfDirty} onSaved={onSaved} onError={onError} dock={dock} />}
          <details className="ru-fold"><summary>線・カメラと被写体を直す</summary>{lineTools}{canEdit && dirty && <div className="ru-tools"><button type="button" className="main" disabled={busy} onClick={save}>保存</button>{problem && <span className="ru-bad" role="alert">{problem}</span>}</div>}</details>
          <details className="ru-fold"><summary>日時・寸法・メモを直す</summary>{sheet}</details>
          {canEdit && (
            <details className="ru-fold"><summary>その他</summary>
              {canAskClaude(view) && <AskClaude workId={workId} view={view} location={location} point={point} dirty={dirty} />}
              <div className="ru-tools"><button type="button" disabled={busy} onClick={withdraw}>依頼を取り下げる</button></div>
            </details>
          )}
          <div ref={setDock} className="ru-dock-slot" />
        </>
      )}
    </article>
  );
}

// 地点の詳細に置く「道路使用」。saved は地点が保存済みか（保存していない地点には依頼を出せない）
// onFocusChange は依頼を開いた・閉じたときに呼ぶ（ロケハンの画面がほかの地点・ロケ地を畳む）。closeSignal が変わると開いた依頼を閉じる（上の「一覧へ戻る」）。
// 会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順1
export default function RoadUse({workId, location, point, mapsKey, editable = false, saved = false, request, onError, onFocusChange = null, closeSignal = 0}) {
  const [data, setData] = useState(null), [open, setOpen] = useState(null), [reloadNo, setReloadNo] = useState(0);
  const firstClose = useRef(closeSignal);
  // 開いた依頼に保存していない直しがあれば、閉じる前に確かめる（「閉じる」と上の「一覧へ戻る」）
  const dirtyRef = useRef(false);
  const close = () => {
    if (dirtyRef.current && !globalThis.confirm?.('保存していない直しがあります。閉じると消えます。閉じますか')) return;
    dirtyRef.current = false;
    setOpen(null);
  };
  useEffect(() => { if (closeSignal !== firstClose.current) close(); }, [closeSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onFocusChange?.(open != null); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // 地点を外した・作品を変えたなどで消えるときは、畳んだ画面を戻す
  useEffect(() => () => onFocusChange?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    request(`/production/${workId}/road-use-requests?${new URLSearchParams({locationKey: location.key, pointKey: point.key})}`)
      .then((r) => { if (alive) setData(r); }, (error) => { if (alive) { setData({requests: [], canWrite: false}); onError(error); } });
    return () => { alive = false; };
  }, [workId, location.key, point.key, reloadNo]); // eslint-disable-line react-hooks/exhaustive-deps
  // 読み直したら開いていた依頼が無い（ほかの人が消した等）ときは閉じる（畳んだ画面が戻らなくなるのを防ぐ）
  useEffect(() => {
    if (data && open && open !== 'new' && !(data.requests || []).some((r) => r.key === open)) setOpen(null);
  }, [data, open]);
  if (!data) return null;
  const requests = sortRequests(data.requests || []);
  const writable = editable && data.canWrite;
  const opened = open === 'new' ? null : requests.find((r) => r.key === open);
  // 保存・作ったあとは読み直す。keepOpen なら開いたまま（「次にすること」の続きを見せる）
  const done = ({keepOpen = false} = {}) => { dirtyRef.current = false; if (!keepOpen) setOpen(null); setReloadNo((n) => n + 1); };
  return (
    <section className="ru" aria-label={`${point.name || '地点'}の道路使用`}>
      <header className="ru-head">
        <h5>道路使用</h5>
        <span className="ru-faint">{requests.length}件</span>
        {writable && <button type="button" disabled={!saved} title={saved ? undefined : '保存してから'} onClick={() => setOpen('new')}>＋ 依頼</button>}
        {writable && !saved && <span className="ru-faint">保存してから</span>}
      </header>
      {requests.length > 0 && (
        <div className="ru-scroll">
        <table className="ru-list" aria-label={`${point.name || '地点'}の道路使用の依頼`}>
          <thead><tr><th scope="col" className="ru-no">番号</th><th scope="col">使う日</th><th scope="col">状態</th><th scope="col">寸法</th><th scope="col">最終日</th></tr></thead>
          <tbody>
            {requests.map((r, index) => (
              <tr key={r.key} className={open === r.key ? 'is-open' : ''}>
                <th scope="row" className="ru-no"><button type="button" className="ru-open" aria-expanded={open === r.key} aria-label={`依頼${index + 1}を開く`}
                  onClick={() => setOpen(open === r.key ? null : r.key)}>{index + 1}</button></th>
                <td>{span(r.startsOn, r.endsOn)}</td>
                <td><span className="ru-tag">{r.stateLabel}</span></td>
                <td>{r.unmeasured.length ? <span className="ru-tag is-red">未確認 {r.unmeasured.length}</span> : '測った'}</td>
                <td>{r.applyBy ? md(r.applyBy) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      {(open === 'new' || opened) && (
        <Editor key={`${open}:${opened?.version ?? 0}`} workId={workId} location={location} point={point} view={opened} mapsKey={mapsKey} editable={writable} request={request} aiTexts={data.aiTexts} phrases={data.phrases || []} sceneNos={data.sceneNos || []}
          onSaved={done} onClose={close} onError={onError} dirtyRef={dirtyRef} />
      )}
    </section>
  );
}
