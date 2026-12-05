// ロケ地の下の駐車場の表（ロケハン › 地点）。番号・地点名・住所・地図・メモ。並び順が番号。
// 論理は location-parkings-model.mjs（試験: test/location-parkings-model.test.mjs）。この部品は描画だけを持つ。
// 見た目の決まり: core の docs/design/integrated-system-visual.md（色7つ・赤は止まっている印だけ・角丸0・影なし・§7 の表の見た目）
import React, {useId, useState} from 'react';
import {
  PARKING_LIMITS, addParking, editParking, moveParking, parkingMapHref, parkingProblems, removeParking,
} from './location-parkings-model.mjs';
import {readMapsKey} from './google-maps-loader.mjs';
import {parkingMapPrintHtml, parkingMapRows, staticMapUrl} from './parking-map-model.mjs';
import {parkingQrSvgs} from './parking-qr.mjs';
import './location-parkings.css';

const FIELDS = [['name', '地点名'], ['address', '住所'], ['mapUrl', '地図'], ['note', 'メモ']];

// 「地図」のセル。QR コードは「駐車場マップ」の紙に出す（parking-map-model.mjs）
function MapLink({parking}) {
  const href = parkingMapHref(parking);
  return href ? <a className="pk-map" href={href} target="_blank" rel="noopener noreferrer">地図</a> : null;
}

export default function LocationParkings({location, workTitle = '', request, locationName = location?.name, parkings = [], editable = false, disabled = false, onChange}) {
  const [printError, setPrintError] = useState(null);
  const [printing, setPrinting] = useState(false);
  // 駐車場マップの紙（parking-map-model.mjs）。窓は押したときにすぐ開き（ポップアップの止めを避ける）、鍵と QR を待ってから書く
  async function printMap() {
    if (printing) return;
    setPrintError(null);
    const popup = window.open('', '_blank');
    if (!popup) { setPrintError('印刷画面を開けませんでした。ポップアップを許可してください'); return; }
    setPrinting(true);
    try {
      const place = {...location, name: locationName, parkings};
      const rows = parkingMapRows(place);
      const key = request ? await readMapsKey(request) : null;
      const qr = await parkingQrSvgs(rows);
      popup.document.open();
      popup.document.write(parkingMapPrintHtml({title: `${workTitle} ${locationName} 駐車場マップ`.trim(), location: place, rows, map: staticMapUrl({key, location: place, rows}), qr}));
      popup.document.close();
      // CSP がインラインの onclick を止めるので、開いた側でボタンに結ぶ
      popup.document.getElementById('print-paper')?.addEventListener('click', () => popup.print());
    } catch (error) {
      popup.close();
      setPrintError('駐車場マップを作れませんでした。もう一度押してください');
      throw error;
    } finally {
      setPrinting(false);
    }
  }
  const idBase = `pk${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const problems = editable ? parkingProblems(parkings) : [];
  const problemOf = (index, field) => problems.find((p) => p.index === index && p.field === field);
  const full = parkings.length >= PARKING_LIMITS.perLocation;
  const label = `${locationName}の駐車場`;
  if (!editable && !parkings.length) return null;
  return (
    <section className="pk" aria-label={label}>
      <header className="pk-head">
        <h4>駐車場</h4>
        <span className="pk-count">{parkings.length}件</span>
        {editable && <button type="button" disabled={disabled || full} onClick={() => onChange(addParking(parkings))}>＋ 駐車場</button>}
        {editable && full && <span className="pk-count">{PARKING_LIMITS.perLocation}件まで</span>}
        {parkings.length > 0 && <button type="button" className="pk-print" disabled={printing} onClick={printMap}>駐車場マップ</button>}
        {printError && <span className="pk-bad-text" role="alert">{printError}</span>}
      </header>
      {parkings.length > 0 && (
        <div className="pk-wrap">
          <table className={editable ? 'pk-table is-edit' : 'pk-table'} aria-label={label}>
            <colgroup><col className="pk-no-col" /><col /><col /><col className="pk-map-col" /><col />{editable && <col className="pk-op-col" />}</colgroup>
            <thead><tr><th scope="col" className="pk-no">番号</th>{FIELDS.map(([, text]) => <th scope="col" key={text}>{text}</th>)}{editable && <th scope="col"><span className="pk-hide">操作</span></th>}</tr></thead>
            <tbody>
              {parkings.map((parking, index) => {
                const no = index + 1;
                const rowProblem = problemOf(index, 'row');
                return (
                  <tr key={index} className={rowProblem ? 'is-bad' : ''}>
                    <th scope="row" className="pk-no">{no}{rowProblem && <small className="pk-bad-text">{rowProblem.message}</small>}</th>
                    {FIELDS.map(([field, text]) => {
                      if (!editable) return <td key={field}>{field === 'mapUrl' ? <MapLink parking={parking} /> : parking[field] || ''}</td>;
                      const problem = problemOf(index, field);
                      const id = `${idBase}-${no}-${field}`;
                      return (
                        <td key={field} className={problem ? 'is-bad' : ''}>
                          <input aria-label={`駐車場${no}の${text}`} value={parking[field] ?? ''} disabled={disabled} inputMode={field === 'mapUrl' ? 'url' : undefined}
                            placeholder={field === 'mapUrl' ? 'https://' : undefined} aria-invalid={problem ? 'true' : undefined} aria-describedby={problem ? id : undefined}
                            onChange={(event) => onChange(editParking(parkings, index, {[field]: event.target.value}))} />
                          {problem && <small id={id} className="pk-bad-text">{problem.message}</small>}
                          {field === 'mapUrl' && <MapLink parking={parking} />}
                        </td>
                      );
                    })}
                    {editable && (
                      <td className="pk-ops">
                        <button type="button" aria-label={`駐車場${no}を上へ`} disabled={disabled || index === 0} onClick={() => onChange(moveParking(parkings, index, -1))}>↑</button>
                        <button type="button" aria-label={`駐車場${no}を下へ`} disabled={disabled || index === parkings.length - 1} onClick={() => onChange(moveParking(parkings, index, 1))}>↓</button>
                        <button type="button" aria-label={`駐車場${no}を削除`} disabled={disabled} onClick={() => onChange(removeParking(parkings, index))}>削除</button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
