// 地図の上の「住所で探す」の欄。見つかれば onFound({lat, lng}) を呼ぶ。見つからない・鍵・上限は欄の下に直し方つきの知らせ。
// 地点の地図（PointsMap.jsx）と道路使用の地図（road-use/RoadUseMap.jsx）が使う。決まりは map-search-model.mjs
import React, {useEffect, useRef, useState} from 'react';
import {SEARCH_LIMIT, geocodeQuery} from './map-search-model.mjs';
import {geocode} from './map-geocode.mjs';
import './location-points.css';

export default function MapSearch({maps, label, note = null, onFound}) {
  const [query, setQuery] = useState(''), [searching, setSearching] = useState(false), [searchNote, setSearchNote] = useState(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (note) setSearchNote(note); }, [note]);
  async function search(event) {
    event.preventDefault();
    const text = geocodeQuery(query);
    if (!maps || !text || searching) return;
    setSearching(true); setSearchNote(null);
    let result;
    try { result = await geocode(maps, text); } finally { if (alive.current) setSearching(false); }
    if (!alive.current) return;
    if (!result.ok) { setSearchNote(result.message); return; }
    onFound({lat: result.lat, lng: result.lng});
  }
  return (
    <>
      <form className="lp-search" role="search" aria-label={`${label}で住所を探す`} onSubmit={search}>
        <input type="search" aria-label="住所で探す" placeholder="住所・地名" value={query} enterKeyHint="search" maxLength={SEARCH_LIMIT}
          onChange={(event) => { setQuery(event.target.value); setSearchNote(null); }} />
        <button type="submit" disabled={!maps || searching || !geocodeQuery(query)}>{searching ? '探しています…' : '探す'}</button>
      </form>
      {searchNote && <p className="lp-bad-text" role="status">{searchNote}</p>}
    </>
  );
}
