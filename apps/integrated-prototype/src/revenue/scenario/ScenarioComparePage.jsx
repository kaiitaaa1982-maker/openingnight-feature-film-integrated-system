// F01 企画 › シナリオの比較 の画面の枠。上の tablist で「作品ごと」（試算と予算書から比べる。src/planning/trial-compare/TrialCompare.jsx。
// 会社ルートの plans/2026-11-27-work-scenario-compare.md）と「営業の見込み」（会社全体の営業の見込み。ScenarioCompare.jsx）を切り替える。
// 既定は作品ごと。選んだ方は URL の scenarioView に持つ（company のときだけ書く）。目標額などの入力はここに持たない
import React, {useState} from 'react';
import {useShell} from '../../shell/context.mjs';
import ScenarioCompare from './ScenarioCompare.jsx';
import TrialCompare from '../../planning/trial-compare/TrialCompare.jsx';

export const SCENARIO_VIEWS = Object.freeze([['works', '作品ごと'], ['company', '営業の見込み']]);

export default function ScenarioComparePage({request}) {
  const shell = useShell();
  const [localView, setLocalView] = useState('works');
  const view = shell.isFallback ? localView : (shell.getParam('scenarioView', 'works') === 'company' ? 'company' : 'works');
  const choose = (next) => {
    if (shell.isFallback) setLocalView(next);
    else shell.setParam('scenarioView', next === 'company' ? 'company' : null);
  };
  return (
    <div className="sc-views">
      <div className="sc-view-tabs" role="tablist" aria-label="比べる範囲">
        {SCENARIO_VIEWS.map(([key, label]) => (
          <button key={key} type="button" role="tab" id={`sc-view-${key}`} aria-selected={view === key} aria-controls="sc-view-panel"
            className={view === key ? 'is-on' : undefined} onClick={() => choose(key)}>{label}</button>
        ))}
      </div>
      <div id="sc-view-panel" role="tabpanel" aria-labelledby={`sc-view-${view}`}>
        {view === 'company' ? <ScenarioCompare request={request} /> : <TrialCompare request={request} />}
      </div>
    </div>
  );
}
