// ロケ地の地点の地図（Google Maps JavaScript API）。座標のある地点に番号のピンを立てる。
// 直せる表示では、選んだ地点のピンを地図を押して置く・ピンを引いて動かす（onPlace に地点の識別子と10進の緯度・経度を渡す）。
// 鍵が無い・読めないときは何も描かない（親が表だけを出す）。地図は灰色にし、店などの印を消す（見た目の決まり §1）
// 地図の上の「住所で探す」で、住所の場所へ寄る（Geocoding API）。地点の座標が無いときは、ロケ地の住所に寄った形で開く。
// 選んだ地点が無いときに地図を押すと、そこに新しい地点を足す（onAdd）。決まりは map-search-model.mjs（手順11）
import React, {useEffect, useRef, useState} from 'react';
import {loadGoogleMaps} from './google-maps-loader.mjs';
import {ADDRESS_ZOOM, SEARCH_ZOOM, initialMapView, tapAction} from './map-search-model.mjs';
import {geocode} from './map-geocode.mjs';
import MapSearch from './MapSearch.jsx';

const INK = '#111111', PAPER = '#ffffff';
const MAP_STYLES = [{stylers: [{saturation: -100}]}, {featureType: 'poi', stylers: [{visibility: 'off'}]}, {featureType: 'transit', elementType: 'labels.icon', stylers: [{visibility: 'off'}]}];
// 座標がまだ1つも無いときの見え方（日本の全体）。地点の座標には使わない
const JAPAN = {center: {lat: 36, lng: 138}, zoom: 5};

const pin = (maps, selected) => ({path: maps.SymbolPath.CIRCLE, scale: selected ? 14 : 11, fillColor: selected ? PAPER : INK, fillOpacity: 1, strokeColor: INK, strokeWeight: 2});


export default function PointsMap({mapsKey, label, points, selectedKey, editable = false, full = false, address = null, onPick, onPlace, onAdd}) {
  // fitted: ピン・探した住所・利用者の操作のどれかで地図の見え方が決まった（住所から開く答えが遅れて返っても動かさない）。alive: 部品が付いている間だけ答えを当てる
  const box = useRef(null), map = useRef(null), markers = useRef(new Map()), fitted = useRef(false), handlers = useRef({}), alive = useRef(true);
  const [maps, setMaps] = useState(null), [failed, setFailed] = useState(false);
  const [searchNote, setSearchNote] = useState(null);
  handlers.current = {onPick, onPlace, onAdd, selectedKey, editable, full};

  useEffect(() => {
    let alive = true;
    loadGoogleMaps(mapsKey).then((loaded) => { if (alive) setMaps(loaded); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [mapsKey]);

  useEffect(() => () => { alive.current = false; }, []);

  useEffect(() => {
    if (!maps || !box.current || map.current) return;
    // ダブルタップの拡大は使わない（1回目で地点を足し、2回目でその地点を動かしてしまうため）。拡大は2本指か Ctrl（⌘）＋ホイールか ＋ で（1本指・ホイールだけでは動かない。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順4）
    map.current = new maps.Map(box.current, {...JAPAN, styles: MAP_STYLES, disableDefaultUI: true, zoomControl: true, gestureHandling: 'cooperative', clickableIcons: false, disableDoubleClickZoom: true});
    map.current.addListener('dragstart', () => { fitted.current = true; });
    map.current.addListener('click', (event) => {
      const {onPlace: place, onAdd: add, selectedKey: key, editable: canEdit, full: isFull} = handlers.current;
      if (!event.latLng) return;
      const action = tapAction({editable: canEdit, selectedKey: key, full: isFull || !add});
      if (action === 'place') place(key, event.latLng.lat(), event.latLng.lng());
      else if (action === 'add') add(event.latLng.lat(), event.latLng.lng());
    });
    // 地点の座標が1つも無いときは、ロケ地の住所に寄った形で開く（読めなければ日本の全体のまま）
    const view = initialMapView({points, address});
    if (view.kind === 'address') {
      geocode(maps, view.query).then((found) => {
        if (!alive.current || !map.current) return;
        if (!found.ok) { setSearchNote(found.message); return; }
        if (!fitted.current) { map.current.setCenter({lat: found.lat, lng: found.lng}); map.current.setZoom(ADDRESS_ZOOM); }
      });
    }
  }, [maps]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!maps || !map.current) return;
    const seen = new Set();
    points.forEach((point, index) => {
      if (point.lat == null || point.lng == null) return;
      seen.add(point.key);
      const position = {lat: point.lat, lng: point.lng}, selected = point.key === selectedKey;
      let marker = markers.current.get(point.key);
      if (!marker) {
        marker = new maps.Marker({map: map.current});
        marker.addListener('click', () => handlers.current.onPick(marker.pointKey));
        marker.addListener('dragend', (event) => handlers.current.onPlace(marker.pointKey, event.latLng.lat(), event.latLng.lng()));
        markers.current.set(point.key, marker);
      }
      marker.pointKey = point.key;
      marker.setPosition(position);
      marker.setDraggable(Boolean(editable));
      marker.setIcon(pin(maps, selected));
      marker.setLabel({text: String(index + 1), color: selected ? INK : PAPER, fontSize: '12px', fontWeight: '700'});
      marker.setTitle(point.name || `地点${index + 1}`);
      marker.setZIndex(selected ? 2 : 1);
    });
    for (const [key, marker] of markers.current) if (!seen.has(key)) { marker.setMap(null); markers.current.delete(key); }
    // 最初に座標が揃ったときだけ、全部のピンが入るように合わせる（直している間に地図が動かないように）
    if (!fitted.current && seen.size) {
      fitted.current = true;
      if (seen.size === 1) { map.current.setCenter(markers.current.values().next().value.getPosition()); map.current.setZoom(17); }
      else { const bounds = new maps.LatLngBounds(); for (const marker of markers.current.values()) bounds.extend(marker.getPosition()); map.current.fitBounds(bounds, 32); }
    }
  }, [maps, points, selectedKey, editable]);

  function moveTo(found) {
    fitted.current = true;
    map.current?.setCenter({lat: found.lat, lng: found.lng});
    map.current?.setZoom(SEARCH_ZOOM);
  }

  if (!mapsKey) return null;
  if (failed) return <p className="lp-mapfail" role="status">地図を読み込めません</p>;
  return (
    <div className="lp-mapwrap">
      <MapSearch maps={maps} label={label} note={searchNote} onFound={moveTo} />
      <div className="lp-map" ref={box} role="application" aria-label={label} />
    </div>
  );
}
