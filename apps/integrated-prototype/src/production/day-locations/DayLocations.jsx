// 撮影日の詳細に出すロケ地（制作 › 日々スケの撮影日。会社ルートの plans/2026-11-23-location-scout.md の手順7）。読むだけ。
// その日に使うロケ地ごとに、配置図（手順5a の案C の図を読むだけで。区画を押すと中身と写真）とその日の部屋割り（誰がどの部屋か・確定か・要確認の数）、
// 地点と写真（手順3）とその日の道路使用（手順6）、駐車場、喫煙を出す。直すのは「ロケハンの地点」（ロケハンの画面の段「地点」）から。
// 「印刷」は日々スケに添える紙（A4 縦・白黒。ロケ地ごとに配置図と部屋の表）。論理は day-locations-model.mjs（試験: test/day-locations-model.test.mjs）
// 見た目の決まり: core の docs/design/integrated-system-visual.md（§5 レイアウトに説明させる・赤は要確認だけ）
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import LocationLayout from '../location-layouts/LocationLayout.jsx';
import {PointPhoto} from '../LocationPoints.jsx';
import {SMOKING} from '../location-layouts/layout-model.mjs';
import {addressMapHref, parkingMapHref} from '../location-parkings-model.mjs';
import {pointMapHref} from '../location-points-model.mjs';
import {dayLocationsPrintHtml, roomStatus} from './day-locations-model.mjs';
import './day-locations.css';

const md = (date) => (date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : '');
const span = (a, b) => (b && b !== a ? `${md(a)}〜${md(b)}` : md(a));
const clock = (value) => (value ? String(value).replace(/^0/, '') : '');

function RoadUseCell({list}) {
  if (!list.length) return '—';
  return list.map((r) => (
    <span key={r.key} className="dl-road">
      <span>{span(r.startsOn, r.endsOn)} {clock(r.startTime)}〜{clock(r.endTime)}</span>
      <span className="dl-tag">{r.stateLabel}</span>
      {r.application && <span className="dl-tag">申請 {r.application.stateLabel}</span>}
      {r.unmeasured.length > 0 && <span className="dl-tag is-red">寸法 未確認 {r.unmeasured.length}</span>}
    </span>
  ));
}

function Location({workId, request, location, dayId, onOpenLocation}) {
  const status = roomStatus(location.rooms.days[0]);
  const preset = {layout: location.layout, rooms: location.rooms};
  const orphan = location.roadUse.filter((r) => !location.points.some((p) => p.key === r.pointKey));
  const map = addressMapHref(location.address);
  const [opened, setOpened] = useState(null);
  return (
    <article className="dl-loc" aria-label={location.name} data-location={location.key}>
      <header className="dl-head">
        <h5>{location.name}</h5>
        <span className="dl-faint">S#{location.scenes.map((s) => s.sceneNo).join('・')}</span>
        <span className="dl-tag">喫煙 {SMOKING[location.smoking]}</span>
        <span className="dl-tag">部屋割り {status.label}</span>
        {onOpenLocation && <button type="button" className="dl-go" onClick={() => onOpenLocation(location.key)}>ロケハンの地点</button>}
      </header>
      <dl className="dl-info">
        <dt>住所</dt><dd>{location.address || '—'}{location.floor ? ` ${location.floor}` : ''}{map && <> <a href={map} target="_blank" rel="noopener noreferrer">地図</a></>}</dd>
        <dt>駐車場</dt>
        <dd>{location.parkings.length ? location.parkings.map((p) => (
          <span key={p.no} className="dl-park">{p.name || '駐車場'}{p.address ? ` ${p.address}` : ''}{p.note ? `（${p.note}）` : ''}
            {parkingMapHref(p) && <> <a href={parkingMapHref(p)} target="_blank" rel="noopener noreferrer">地図</a></>}</span>
        )) : '—'}</dd>
      </dl>
      {location.problems.map((text) => <p key={text} className="dl-problem" role="status">要確認 {text}</p>)}
      <LocationLayout workId={workId} request={request} location={{key: location.key, name: location.name}} preset={preset} dayId={dayId} plan={location.plan} initialMode="rooms" />
      {location.points.length > 0 && (
        <div className="dl-wrap">
          <table className="dl-table" aria-label={`${location.name}の地点`}>
            <thead><tr><th scope="col" className="dl-no">番号</th><th scope="col">地点</th><th scope="col">写真</th><th scope="col">道路使用</th></tr></thead>
            <tbody>
              {location.points.map((point, index) => (
                <React.Fragment key={point.key}>
                <tr>
                  <th scope="row" className="dl-no">{index + 1}</th>
                  <td>{point.name || '—'}{pointMapHref(point) && <> <a href={pointMapHref(point)} target="_blank" rel="noopener noreferrer">地図</a></>}</td>
                  <td>{point.photos.length > 0 && (
                    <button type="button" className="dl-photos lp-photos" aria-expanded={opened === point.key} aria-label={`${location.name} 地点${index + 1}の写真${point.photos.length}枚を${opened === point.key ? '閉じる' : '開く'}`}
                      onClick={() => setOpened(opened === point.key ? null : point.key)}>
                      {point.photos.slice(0, 3).map((photo, n) => <PointPhoto key={photo.documentId} request={request} workId={workId} photo={photo} label={`${location.name} 地点${index + 1}の写真${n + 1}`} />)}
                      {point.photos.length > 3 && <span className="dl-faint">＋{point.photos.length - 3}</span>}
                    </button>
                  )}</td>
                  <td><RoadUseCell list={location.roadUse.filter((r) => r.pointKey === point.key)} /></td>
                </tr>
                {opened === point.key && (
                  <tr><td colSpan={4}><div className="lp-gallery" aria-label={`${location.name} 地点${index + 1}の写真`}>
                    {point.photos.map((photo, n) => <figure key={photo.documentId}><PointPhoto request={request} workId={workId} photo={photo} large label={`${location.name} 地点${index + 1}の大きい写真${n + 1}`} /></figure>)}
                  </div></td></tr>
                )}
                </React.Fragment>
              ))}
              {orphan.length > 0 && <tr><th scope="row" className="dl-no">—</th><td>地点なし</td><td /><td><RoadUseCell list={orphan} /></td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}

export default function DayLocations({workId, dayId, workTitle = '', request, refreshKey = '', onOpenLocation}) {
  const [data, setData] = useState(null), [error, setError] = useState(null), [printError, setPrintError] = useState(null);
  const loadNo = useRef(0);
  const load = useCallback(async () => {
    const n = ++loadNo.current;
    setError(null);
    try {
      const result = await request(`/production/${workId}/shooting-days/${dayId}/locations`);
      if (n === loadNo.current) setData(result);
    } catch (failure) { if (n === loadNo.current) setError(failure); }
  }, [request, workId, dayId]);
  useEffect(() => { setData(null); load(); }, [load, refreshKey]);

  function print() {
    setPrintError(null);
    const popup = window.open('', '_blank');
    if (!popup) { setPrintError(Error('印刷画面を開けませんでした。ポップアップを許可してください')); return; }
    popup.document.open();
    popup.document.write(dayLocationsPrintHtml({title: `${workTitle} ロケ地 ${data.day.date}`.trim(), ...data}));
    popup.document.close();
  }

  if (error) return <section className="dl" aria-label="この日のロケ地"><Notice error={error} onRetry={load} retryLabel="読み直す" compact /></section>;
  if (!data) return <section className="dl" aria-label="この日のロケ地"><p aria-busy="true">読込中…</p></section>;
  return (
    <section className="dl" aria-label="この日のロケ地">
      <header className="dl-top">
        <h4>ロケ地</h4>
        <span className="dl-faint">{data.locations.length}か所</span>
        {data.locations.length > 0 && <button type="button" onClick={print}>印刷</button>}
      </header>
      {printError && <Notice error={printError} compact onDismiss={() => setPrintError(null)} />}
      {data.unplaced.length > 0 && <p className="dl-faint">ロケ地なし S#{data.unplaced.map((s) => s.sceneNo).join('・')}</p>}
      {data.locations.map((location) => (
        <Location key={location.key} workId={workId} request={request} location={location} dayId={data.day.id} onOpenLocation={onOpenLocation} />
      ))}
    </section>
  );
}
