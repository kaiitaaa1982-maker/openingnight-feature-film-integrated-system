// ロケハンの画面の段「3 道路使用」。作品の道路使用の依頼を1つの表で読む（取り下げを除く）。直すのは地点の詳細の「道路使用」
import React from 'react';
import './scout-steps.css';
import RoadTag from './RoadTag.jsx';
import {Notice} from '../../ui/Notice.jsx';
import {roadTag} from './scout-steps-model.mjs';

const mmdd = (iso) => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : '—');

export default function RoadUseSummary({requests, error = null, onRetry, canWrite = true, onOpen}) {
  if (error) return <Notice tone="warn" message="道路使用の依頼を読めませんでした。" error={error} onRetry={onRetry} />;
  if (requests == null) return <p className="empty">道路使用の依頼を読み込んでいます。</p>;
  const rows = requests.filter((r) => r.state !== 'withdrawn');
  if (!rows.length) return <p className="empty">{canWrite ? '道路使用の依頼はまだありません。地点の札「＋ 依頼」から出せます。' : '道路使用の依頼はまだありません。'}</p>;
  return (
    <div className="ss-wrap">
      <table className="ss-roadlist" aria-label="この作品の道路使用の依頼">
        <thead><tr><th scope="col">地点</th><th scope="col">使う日</th><th scope="col">寸法</th><th scope="col">最終日</th><th scope="col">状態</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.point?.name || <span className="ss-miss">地点なし</span>}{r.location?.name && <small> {r.location.name}</small>}</td>
              <td className="is-num">{mmdd(r.startsOn)}{r.endsOn && r.endsOn !== r.startsOn ? `〜${mmdd(r.endsOn)}` : ''}</td>
              <td>{r.unmeasured?.length ? <span className="ss-miss">未確認</span> : '測った'}</td>
              <td className="is-num">{mmdd(r.applyBy)}</td>
              <td>{r.pointMissing && !r.application ? <span className="ss-road is-none is-text">{r.stateLabel}</span> : <RoadTag tag={roadTag([r])} pointName={r.point?.name || ''} canWrite={canWrite} onOpen={(tag) => onOpen?.(tag, r)} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
