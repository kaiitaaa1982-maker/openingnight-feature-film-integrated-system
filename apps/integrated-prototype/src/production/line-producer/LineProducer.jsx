// ロケ香盤（制作のフォルダ F03。ページ ID `ロケ香盤`、`?p=line-producer`）。台本の稿ごとに、S#・場所・昼夜・出演・小道具・撮影日を1つの表にし、
// 予算書に対する見通しを稿ごとに出して、ラインプロデューサーから企画側のプロデューサーへ進言できる（要件 docs/requirements/production/line-producer-outlook.md、FR-PROD-LPO-050）。
// 切り替えは 一覧 / 稿の比べ / 見通し / 進言。見通しと進言の結果は予算書を読める人だけに出る。稿の登録・印・前提・進言は、稿を登録できる人だけが行う。
import React, {useCallback, useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {Tabs} from '../../ui/Tabs.jsx';
import {useShell} from '../../shell/context.mjs';
import AdvicePanel from './AdvicePanel.jsx';
import KoubanSheet from './KoubanSheet.jsx';
import OutlookPanel from './OutlookPanel.jsx';
import RevisionDiff from './RevisionDiff.jsx';
import RevisionRegister from './RevisionRegister.jsx';
import {blankAdviceDraft, slashDate} from './line-producer-view-model.mjs';
import './line-producer.css';

export function LineProducer({workId, request, onNavigate}) {
  const shell = useShell();
  const [list, setList] = useState({loading: true});
  const [setup, setSetup] = useState({status: 'loading'});
  const [revNo, setRevNo] = useState(null);
  const [versionNo, setVersionNo] = useState(null);
  const [registering, setRegistering] = useState(false);
  const [tab, setTab] = useState('kouban');
  const [tick, setTick] = useState(0);
  const [adviceDraftState, setAdviceDraftState] = useState(blankAdviceDraft);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  // 作品を替えたら、書きかけの進言・選んだ稿と予算書の版・読み込み済みの結果は捨てる（別の作品の番号や結果が混ざらないように）
  useEffect(() => {
    setAdviceDraftState(blankAdviceDraft());
    setRevNo(null);
    setVersionNo(null);
    setRegistering(false);
    setList({loading: true});
    setSetup({status: 'loading'});
  }, [workId]);

  useEffect(() => {
    if (!workId) return undefined;
    let alive = true;
    request(`/production/works/${workId}/script-revisions`).then((body) => { if (alive) setList({body}); }).catch((error) => { if (alive) setList({error}); });
    return () => { alive = false; };
  }, [workId, tick, request]);

  // 予算の材料。読めない人（403）にはタブごと出さない。予算書が無い（404）ときは、タブに次の行動を出す
  useEffect(() => {
    if (!workId) return undefined;
    let alive = true;
    request(`/production/works/${workId}/outlook-setup${versionNo ? `?budgetVersionNo=${versionNo}` : ''}`)
      .then((body) => { if (alive) setSetup({status: 'ok', body}); })
      .catch((error) => { if (alive) setSetup({status: error.status === 403 ? 'denied' : error.status === 404 ? 'none' : 'error', error}); });
    return () => { alive = false; };
  }, [workId, versionNo, tick, request]);

  const revisions = list.body?.revisions ?? [];
  const latest = revisions.at(-1)?.revisionNo ?? null;
  const current = revNo && revisions.some((r) => r.revisionNo === revNo) ? revNo : latest;

  const goTo = (id) => { setTab(id); shell?.setParam?.('lp', id, {replace: true}); };

  if (!workId) return <div className="lp"><div className="lp-empty">作品を選ぶと、その作品のロケ香盤を開きます。</div></div>;
  if (list.error) return <div className="lp"><Notice error={list.error} onRetry={reload} /></div>;
  if (!list.body) return <div className="lp"><p className="lp-sub" aria-busy="true">読み込み中…</p></div>;

  const {canRegister} = list.body;
  const tabs = [
    {id: 'kouban', label: '一覧'},
    {id: 'diff', label: '稿の比べ'},
    ...(setup.status === 'denied' ? [] : [{id: 'outlook', label: '見通し'}]),
    {id: 'advice', label: '進言'},
  ];
  const onRegistered = (result) => { setRegistering(false); setRevNo(result.revisionNo); reload(); };

  const outlookTab = () => {
    if (setup.status === 'loading') return <p className="lp-sub" aria-busy="true">読み込み中…</p>;
    if (setup.status === 'error') return <Notice error={setup.error} onRetry={reload} />;
    if (setup.status === 'none') {
      return <div className="lp-empty">この作品の案件に、予算書がまだありません。予算書を置くと、稿ごとの見通しを出せます。{onNavigate && <> <button type="button" className="lp-btn" onClick={() => onNavigate('予算書')}>予算書を開く</button></>}</div>;
    }
    return <OutlookPanel workId={workId} request={request} setup={setup.body} revisions={revisions} revNo={current} onVersion={setVersionNo} onSetupChanged={reload} onAdvise={() => goTo('advice')} />;
  };

  return (
    <div className="lp">
      {revisions.length === 0 ? (
        <>
          <div className="lp-empty">この作品の台本の稿は、まだ登録されていません。{canRegister ? '稿の JSON ファイルを登録すると、ロケ香盤と見通しが作られます。' : '稿を登録できるのは、管理者か、この作品でラインプロデューサー・制作部・プロデューサーの役目を持つ人です。'}</div>
          {canRegister && !registering && <button type="button" className="lp-btn" onClick={() => setRegistering(true)}>稿を登録する</button>}
        </>
      ) : (
        <div className="lp-fields" role="group" aria-label="稿">
          <label className="lp-field"><span>稿</span>
            <select value={current} onChange={(e) => setRevNo(Number(e.target.value))}>
              {revisions.map((r) => <option key={r.revisionNo} value={r.revisionNo}>第{r.revisionNo}稿 {r.label}{r.receivedOn ? `（${slashDate(r.receivedOn)}）` : ''}</option>)}
            </select></label>
          {canRegister && !registering && <button type="button" className="lp-btn ghost" onClick={() => setRegistering(true)}>稿を登録する</button>}
        </div>
      )}
      {registering && canRegister && <RevisionRegister workId={workId} request={request} revisions={revisions} onDone={onRegistered} onClose={() => setRegistering(false)} />}

      {revisions.length > 0 && (
        <Tabs label="ロケ香盤の表示" urlKey="lp" value={tab} onChange={setTab} tabs={tabs}>
          {(active) => (
            active === 'kouban' ? <KoubanSheet workId={workId} request={request} revisions={revisions} revNo={current} dayMinutes={setup.status === 'ok' ? setup.body.settings.dayMinutes : null} reloadKey={tick} />
            : active === 'diff' ? <RevisionDiff workId={workId} request={request} revisions={revisions} revNo={current} onChanged={reload} />
            : active === 'outlook' ? outlookTab()
            : <AdvicePanel workId={workId} request={request} revisions={revisions} revNo={current} setup={setup.status === 'ok' ? setup.body : null} draft={adviceDraftState} setDraft={setAdviceDraftState} />
          )}
        </Tabs>)}
    </div>
  );
}

export default LineProducer;
