// 「置き場」の画面（ページ ID `置き場`、`?p=storage`）。会社ルートの plans/2026-11-30-business-data-versions.md の Q4 案B（モック plans/_mocks/2026-11-30-business-data-versions/）。
// 要件 FR-CORE-DATA-085。いちばん上に同期の状態（揃っている／止まっている）、その下に原本・大きさ・前の版の数、フォルダ・種類の内訳、畳んだ同期の記録。読むだけ。
// 論理は純関数 storage-view-model.mjs。見た目の決まり: core の docs/design/integrated-system-visual.md・ui-guidelines.md §10
import React, {useCallback, useEffect, useState} from 'react';
import {Notice} from '../ui/Notice.jsx';
import {folderRows, kindRows, runRows, sizeText, syncBanner} from './storage-view-model.mjs';
import './business-data-storage.css';

export default function BusinessDataStorage({request}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    try {
      setData(await request('/source-documents/storage'));
      setError(null);
    } catch (failed) {
      setError(failed);
    }
  }, [request]);
  useEffect(() => { load(); }, [load]);
  if (error && !data) return <Notice error={error} onRetry={load} retryLabel="読み直す" />;
  if (!data) return <p aria-busy="true">読込中…</p>;

  const banner = syncBanner(data.sync, new Date());
  const folders = folderRows(data.folders);
  const kinds = kindRows(data.kinds);
  const runs = runRows(data.runs);
  return <section className="bds" data-page="business-data-storage">
    <div className={`bds-status is-${banner.tone}`} role="status">
      <span className="bds-tag">{banner.tag}</span>
      <span className="bds-big">{banner.big}</span>
      {banner.line && <span className="bds-line">{banner.line}</span>}
    </div>
    <dl className="bds-kpis">
      <div><dt>原本</dt><dd>{data.totals.documents.toLocaleString('ja-JP')}</dd></div>
      <div><dt>大きさ</dt><dd>{sizeText(data.totals.bytes)}</dd></div>
      <div><dt>前の版</dt><dd>{data.totals.versions.toLocaleString('ja-JP')}</dd></div>
    </dl>
    <h3 className="bds-h">フォルダ</h3>
    {folders.length === 0 ? <p className="bds-empty">置き場の原本はまだありません</p> : <div className="bds-scroll"><table className="bds-table">
      <thead><tr><th className="bds-no" aria-label="行"></th><th scope="col">フォルダ</th><th scope="col" className="bds-num">件数</th><th scope="col" className="bds-num">大きさ</th><th scope="col" className="bds-bar-col">割合</th><th scope="col" className="bds-num">前の版</th></tr></thead>
      <tbody>{folders.map((row, i) => <tr key={row.folder}>
        <td className="bds-no">{i + 1}</td><td>{row.label}</td><td className="bds-num">{row.documents.toLocaleString('ja-JP')}</td><td className="bds-num">{row.size}</td>
        <td className="bds-bar-col"><span className="bds-bar-bg"><span className="bds-bar" style={{width: `${row.width}%`}} /></span></td>
        <td className="bds-num">{row.versions.toLocaleString('ja-JP')}</td>
      </tr>)}</tbody>
      <tfoot><tr><th className="bds-no"></th><th scope="row">合計</th><th className="bds-num">{data.totals.documents.toLocaleString('ja-JP')}</th><th className="bds-num">{sizeText(data.totals.bytes)}</th><th className="bds-bar-col"></th><th className="bds-num">{data.totals.versions.toLocaleString('ja-JP')}</th></tr></tfoot>
    </table></div>}
    {kinds.length > 0 && <>
      <h3 className="bds-h">種類</h3>
      <div className="bds-scroll"><table className="bds-table">
        <thead><tr><th className="bds-no" aria-label="行"></th><th scope="col">種類</th><th scope="col" className="bds-num">件数</th><th scope="col" className="bds-num">大きさ</th></tr></thead>
        <tbody>{kinds.map((row, i) => <tr key={row.kind}><td className="bds-no">{i + 1}</td><td>{row.label}</td><td className="bds-num">{row.documents.toLocaleString('ja-JP')}</td><td className="bds-num">{row.size}</td></tr>)}</tbody>
      </table></div>
    </>}
    <details className="bds-runs">
      <summary>同期の記録</summary>
      {runs.length === 0 ? <p className="bds-empty">まだ同期していません</p> : <div className="bds-scroll"><table className="bds-table">
        <thead><tr><th className="bds-no" aria-label="行"></th><th scope="col">日時</th><th scope="col" className="bds-num">新しく</th><th scope="col" className="bds-num">置き換え</th><th scope="col" className="bds-num">取り込み</th><th scope="col" className="bds-num">前の版</th><th scope="col">結果</th></tr></thead>
        <tbody>{runs.map((row, i) => <tr key={row.id}><td className="bds-no">{i + 1}</td><td>{row.at}</td><td className="bds-num">{row.uploadedNew}</td><td className="bds-num">{row.replaced}</td>
          <td className="bds-num">{row.importedNew}</td><td className="bds-num">{row.versionsNew}</td><td className={row.failed ? 'bds-failed' : undefined}>{row.result}</td></tr>)}</tbody>
      </table></div>}
    </details>
  </section>;
}
