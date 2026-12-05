// 香盤の上に出す「台本の確かめていない印」の知らせ。原本ごとに件数と、台本の取込でその原本を開くボタンを出す（FR-PROD-STRUCT-016）
import React from 'react';
import {marksByScript} from './script-marks-model.mjs';

export function ScriptMarksNotice({marks, onOpen}) {
  if (marks?.error) return <p className="production-note">台本の確かめていない印を読めませんでした（{marks.error}）。台本の取込で確かめてください。</p>;
  if (!marks?.count) return null;
  return (
    <div className="production-script-marks" role="status">
      <strong>台本の確かめていない印 {marks.count}件</strong>
      <span>補った値・読めない値を確かめずに登録しています。S# の横の「要確認」の行を、台本の原本と見比べてください。</span>
      {marksByScript(marks.marks).map((script) => (
        <button key={script.artifactId} type="button" className="text" onClick={() => onOpen(script.artifactId)}>{script.fileName}（{script.count}件）を台本の取込で確かめる ↗</button>
      ))}
    </div>
  );
}

export default ScriptMarksNotice;
