// 道路使用の依頼の線の図（許可申請の画面の「道路使用の依頼」で開いたとき）。
// 鍵があるときは Google の地図の絵（Maps Static API）の上に赤い線を描かせ、区間の番号・端の点・方位・縮尺の透明な SVG を重ねる。
// 鍵が無い・絵を作れない（線が長すぎる）・絵が読めないときは、白い地の線の図（書類へ出す line.svg と同じ）に戻す。
// 論理は road-use-model.mjs の lineStaticMapUrl・lineOverlaySvg・lineSvg（試験: test/road-use-model.test.mjs）。SVG は data: の URL にする（CSP は blob: を許さない）
import React, {useMemo, useState} from 'react';
import {lineOverlaySvg, lineStaticMapUrl, lineSvg} from './road-use-model.mjs';

const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export default function LineFigure({lines, title = '', label, mapsKey = null}) {
  // 読めなかった絵の URL。線が変われば URL も変わり、新しい絵を試す
  const [failedUrl, setFailedUrl] = useState(null);
  const map = useMemo(() => (mapsKey ? lineStaticMapUrl({key: mapsKey, lines}) : {url: null}), [mapsKey, lines]);
  const failed = Boolean(map.url) && failedUrl === map.url;
  const overlay = useMemo(() => (map.url ? lineOverlaySvg(lines, map.view) : null), [map, lines]);
  const plain = useMemo(() => (map.url && !failed ? null : lineSvg(lines, {title})), [map, failed, lines, title]);
  if (map.url && !failed) {
    return (
      <figure className="ru-linemap" aria-label={label}>
        <img className="ru-linemap-base" src={map.url} alt={`${label}（Google の地図）`} width={map.view.width} height={map.view.height}
          onError={() => setFailedUrl(map.url)} />
        <img className="ru-linemap-over" src={svgUrl(overlay)} alt="" aria-hidden="true" width={map.view.width} height={map.view.height} />
      </figure>
    );
  }
  return plain ? <img className="ru-line" src={svgUrl(plain)} alt={label} /> : null;
}
