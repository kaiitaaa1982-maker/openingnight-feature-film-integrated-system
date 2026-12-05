// 道路使用の線を引く地図（Google Maps JavaScript API）。地図を押すと、いまの線の最後に点が足され、点どうしを直線で結ぶ（道なりに吸い付けない）。
// 地点のピン（黒）を中心に開き（地点に座標が無ければロケ地の住所に寄る。上に「住所で探す」）、線は赤（使う範囲。見た目の決まり §2 の「いま確認すること」）、各線の始めに区間の番号を出す。
// 鍵が無い・読めないときは何も描かない（親がスクショの手書きを出す）。地図は灰色にし、店などの印を消す（見た目の決まり §1）
// 拡大縮小と移動は Ctrl（⌘）＋ホイールか2本指のときだけ（1本指・ホイールだけでは動かない。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順4）。
// 線の点は引っ張って動かせ、Enter かダブルクリックでいまの線を終える。hint はいまの道具で次にすること
import React, {useEffect, useRef, useState} from 'react';
import {loadGoogleMaps} from '../google-maps-loader.mjs';
import {lineLabel} from './road-use-model.mjs';
import {geocodeQuery} from '../map-search-model.mjs';
import {geocode} from '../map-geocode.mjs';
import MapSearch from '../MapSearch.jsx';

const INK = '#111111', PAPER = '#ffffff', RED = '#b3261e';
const MAP_STYLES = [{stylers: [{saturation: -100}]}, {featureType: 'poi', stylers: [{visibility: 'off'}]}, {featureType: 'transit', elementType: 'labels.icon', stylers: [{visibility: 'off'}]}];

// marks はカメラと被写体の印（決まり H）。カメラは向きの矢印（向きが無ければ四角）、被写体は白い丸で描く
export default function RoadUseMap({mapsKey, label, point, address = null, lines, marks = [], editable = false, hint = null, onAdd, onMove, onFinish, onFail}) {
  const box = useRef(null), map = useRef(null), drawn = useRef([]), handlers = useRef({}), moved = useRef(false), alive = useRef(true);
  const [maps, setMaps] = useState(null), [note, setNote] = useState(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  handlers.current = {onAdd, onMove, onFinish, editable};
  const signature = JSON.stringify([lines, marks]);

  useEffect(() => {
    let alive = true;
    loadGoogleMaps(mapsKey).then((loaded) => { if (alive) setMaps(loaded); }, () => { if (alive) onFail?.(); });
    return () => { alive = false; };
  }, [mapsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!maps || !box.current || map.current) return;
    const first = lines.flat()[0];
    const center = point?.lat != null ? {lat: point.lat, lng: point.lng} : first || {lat: 36, lng: 138};
    map.current = new maps.Map(box.current, {center, zoom: point?.lat != null || first ? 18 : 5, styles: MAP_STYLES, disableDefaultUI: true, zoomControl: true,
      gestureHandling: 'cooperative', clickableIcons: false, draggableCursor: 'crosshair', disableDoubleClickZoom: true});
    // ダブルクリックでいまの線を終える（拡大にしない）
    map.current.addListener('dblclick', () => { const {onFinish: finish, editable: canEdit} = handlers.current; if (canEdit) finish?.(); });
    // 人が地図を動かす・拡大する・押したあとは、遅れて返った住所へ寄せ直さない
    // （zoom_changed は作った直後にも出ることがあるので使わず、指やホイールの操作を見る）
    for (const name of ['dragstart', 'click']) map.current.addListener(name, () => { moved.current = true; });
    for (const name of ['wheel', 'touchstart']) box.current.addEventListener(name, () => { moved.current = true; }, {passive: true});
    // 地点にも線にも座標が無いときは、ロケ地の住所に寄る（利用者が先に地図を動かしたら動かさない）
    const query = point?.lat == null && !first ? geocodeQuery(address) : null;
    if (query) {
      geocode(maps, query).then((found) => {
        if (!alive.current || !map.current) return;
        if (!found.ok) { setNote(found.message); return; }
        if (!moved.current) { map.current.setCenter({lat: found.lat, lng: found.lng}); map.current.setZoom(18); }
      });
    }
    map.current.addListener('click', (event) => { const {onAdd: add, editable: canEdit} = handlers.current; if (canEdit && event.latLng) add(event.latLng.lat(), event.latLng.lng()); });
    if (point?.lat != null) {
      new maps.Marker({map: map.current, position: center, title: point.name || '地点', clickable: false,
        icon: {path: maps.SymbolPath.CIRCLE, scale: 9, fillColor: INK, fillOpacity: 1, strokeColor: PAPER, strokeWeight: 2}});
    }
  }, [maps]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!maps || !map.current) return;
    for (const item of drawn.current) item.setMap(null);
    drawn.current = [];
    lines.forEach((line, index) => {
      if (!line.length) return;
      if (line.length > 1) drawn.current.push(new maps.Polyline({map: map.current, path: line, strokeColor: RED, strokeOpacity: 0.85, strokeWeight: 8, clickable: false}));
      line.forEach((p, n) => {
        // 直せるときは点を引っ張って動かせる（離した所へ移す）
        const canDrag = handlers.current.editable && Boolean(handlers.current.onMove);
        const marker = new maps.Marker({map: map.current, position: p, clickable: canDrag, draggable: canDrag, cursor: canDrag ? 'move' : undefined,
          icon: {path: maps.SymbolPath.CIRCLE, scale: n === 0 ? 7 : 5, fillColor: n === 0 ? INK : PAPER, fillOpacity: 1, strokeColor: INK, strokeWeight: 2},
          ...(n === 0 ? {label: {text: lineLabel(index), color: PAPER, fontSize: '11px', fontWeight: '700'}} : {})});
        if (canDrag) marker.addListener('dragend', (event) => { if (event.latLng) handlers.current.onMove?.(index, n, event.latLng.lat(), event.latLng.lng()); });
        drawn.current.push(marker);
      });
    });
    for (const mark of marks) {
      const camera = mark.kind === 'camera', aimed = camera && mark.heading != null;
      const icon = aimed ? {path: maps.SymbolPath.FORWARD_CLOSED_ARROW, scale: 6, rotation: mark.heading, fillColor: INK, fillOpacity: 1, strokeColor: PAPER, strokeWeight: 2}
        : camera ? {path: 'M -6 -6 L 6 -6 L 6 6 L -6 6 Z', scale: 1, fillColor: INK, fillOpacity: 1, strokeColor: PAPER, strokeWeight: 2}
          : {path: maps.SymbolPath.CIRCLE, scale: 7, fillColor: PAPER, fillOpacity: 1, strokeColor: INK, strokeWeight: 3};
      drawn.current.push(new maps.Marker({map: map.current, position: {lat: mark.lat, lng: mark.lng}, clickable: false, icon, title: mark.label,
        label: {text: mark.label, color: INK, fontSize: '11px', fontWeight: '700', className: 'ru-mark-label'}}));
    }
  }, [maps, signature, editable]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!mapsKey) return null;
  return (
    <div className="lp-mapwrap">
      <MapSearch maps={maps} label={label} note={note} onFound={(found) => { moved.current = true; map.current?.setCenter(found); map.current?.setZoom(19); }} />
      {hint && editable && <p className="ru-map-hint" role="status">{hint}　｜　拡大縮小と移動は Ctrl（⌘）＋ホイールか2本指</p>}
      <div className="ru-map" ref={box} role="application" aria-label={label} tabIndex={editable ? 0 : undefined}
        onKeyDown={(event) => { if (event.key === 'Enter' && editable) { event.preventDefault(); onFinish?.(); } }} />
    </div>
  );
}
