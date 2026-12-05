// 取引先別の配信・販売リストのタブ「取引先とサービス」。取引先 → サービス → 流通ID（流通名）→ 販売方式 → 並び順 を並び順で並べ、Excel で出す（読み取りだけ）。
// サービスは取引先別のリストの1件（名前の頭が「流通ID｜」）。取引先の区分（代理店・放送局）は取引先の情報の最新の版から出す。
import React, {useEffect, useMemo, useState} from 'react';
import {DataGrid} from '../ui/DataGrid.jsx';
import {Notice} from '../ui/Notice.jsx';
import {int} from '../ui/format.mjs';

export function PartnerServicesTab({request}) {
  const [state, setState] = useState({loading: true});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    setState((previous) => ({...previous, loading: true, error: null}));
    request('/partner-services').then((body) => { if (live) setState({body}); }).catch((error) => { if (live) setState({error}); });
    return () => { live = false; };
  }, [request, revision]);
  const body = state.body;
  const columns = useMemo(() => (body?.columns || []).map((column) => ({...column, sticky: column.key === 'partner_code' || column.key === 'partner_name', total: 'none'})), [body]);
  return (
    <section className="card rp-report" aria-label="取引先とサービス">
      <header className="so-head">
        <div>
          <h2>取引先とサービスの一覧</h2>
          <p className="rp-muted">取引先（代理店・放送局など）ごとに、売っている先のサービスと流通ID・販売方式を並び順で並べます。サービスは取引先別リストの1件（名前が「流通ID｜サービス名」のもの）で、販売方式は流通マスタから引きます。流通ID の無いリストは並び順を空欄にして後ろに出します。</p>
        </div>
        <div className="so-actions">
          <a className="bc-link-button rw-link-button" href="/api/partner-services/export.xlsx" download>Excelで出力</a>
        </div>
      </header>
      {state.error && <Notice error={state.error} onRetry={() => setRevision((n) => n + 1)} />}
      {body && (
        <p className="rp-meta" aria-live="polite">
          <span>取引先 {int(body.counts.partners)}社</span><span>サービス {int(body.counts.services)}件</span>
          <span>代理店 {int(body.counts.agencies)}社</span><span>放送局 {int(body.counts.broadcasters)}社</span>
          {body.counts.withoutCode > 0 && <span className="rp-warn">流通ID の無いリスト {int(body.counts.withoutCode)}件</span>}
        </p>
      )}
      {state.loading && !body && <p className="rp-muted" aria-busy="true">読み込み中…</p>}
      {body && (
        <DataGrid columns={columns} rows={body.rows} rowKey="list_id" ariaLabel="取引先とサービスの一覧" showTotals={false} maxHeight="60vh" persistKey="partner-services"
          emptyText="サービスがまだありません。取引先別リストで「流通ID｜サービス名」の名前のリストを作ると、ここに並びます。" />
      )}
    </section>
  );
}

export default PartnerServicesTab;
