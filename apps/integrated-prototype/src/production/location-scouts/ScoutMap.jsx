// ロケハンの順路の地図（Google Maps JavaScript API）。座標のある地点に順の番号のピンを立て、順に直線で結ぶ（道なりの線は持たない）。
// 鍵が無いときは地図を描かず、順の番号と地点名の一覧だけを出す。地図は灰色にし、店などの印を消す（見た目の決まり §1）。読むだけ（ピンは動かさない）
import React, {useEffect, useRef, useState} from 'react';
import {loadGoogleMaps} from '../google-maps-loader.mjs';

const INK = '#111111', PAPER = '#ffffff';
const MAP_STYLES = [{stylers: [{saturation: -100}]}, {featureType: 'poi', stylers: [{visibility: 'off'}]}, {featureType: 'transit', elementType: 'labels.icon', stylers: [{visibility: 'off'}]}];
const JAPAN = {center: {lat: 36, lng: 138}, zoom: 5};

export default function ScoutMap({mapsKey, label, points}) {
  const box = useRef(null), map = useRef(null), drawn = useRef([]);
  const [maps, setMaps] = useState(null), [failed, setFailed] = useState(false);
  // 描き直すのは地点の並び・座標が変わったときだけ（親は毎回新しい配列を渡す）
  const signature = JSON.stringify(points);

  useEffect(() => {
    let alive = true;
    loadGoogleMaps(mapsKey).then((loaded) => { if (alive) setMaps(loaded); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [mapsKey]);

  useEffect(() => {
    if (!maps || !box.current) return;
    if (!map.current) map.current = new maps.Map(box.current, {...JAPAN, styles: MAP_STYLES, disableDefaultUI: true, zoomControl: true, gestureHandling: 'cooperative', clickableIcons: false});
    for (const item of drawn.current) item.setMap(null);
    drawn.current = [];
    const placed = points.filter((p) => p.lat != null && p.lng != null);
    const path = placed.map((p) => ({lat: p.lat, lng: p.lng}));
    if (path.length > 1) drawn.current.push(new maps.Polyline({map: map.current, path, strokeColor: INK, strokeOpacity: 1, strokeWeight: 3, clickable: false}));
    for (const point of placed) {
      drawn.current.push(new maps.Marker({map: map.current, position: {lat: point.lat, lng: point.lng}, title: `${point.no} ${point.name}`,
        icon: {path: maps.SymbolPath.CIRCLE, scale: 11, fillColor: INK, fillOpacity: 1, strokeColor: PAPER, strokeWeight: 2},
        label: {text: String(point.no), color: PAPER, fontSize: '12px', fontWeight: '700'}}));
    }
    if (path.length === 1) { map.current.setCenter(path[0]); map.current.setZoom(16); }
    else if (path.length > 1) { const bounds = new maps.LatLngBounds(); for (const p of path) bounds.extend(p); map.current.fitBounds(bounds, 32); }
  }, [maps, signature]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!mapsKey || failed) {
    return (
      <div className="ls-route" aria-label={label}>
        {failed && <p className="ls-faint" role="status">地図を読み込めません</p>}
        <ol className="ls-route-list">{points.map((p) => <li key={p.no}><b>{p.no}</b> {p.name || '地点なし'}{p.lat == null ? <span className="ls-faint">（座標なし）</span> : null}</li>)}</ol>
      </div>
    );
  }
  return <div className="ls-map" ref={box} role="application" aria-label={label} />;
}
