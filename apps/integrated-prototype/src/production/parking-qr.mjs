// 駐車場マップの紙の QR コード（Google マップを開くリンク）を SVG の文字で作る。npm の qrcode（代表 2026-11-28 許可）。
// 中身は parking-map-model.mjs の行の href（https:// だけ）。作れない行は入れない（紙は「リンクなし」）
import QRCode from 'qrcode';

const OPTIONS = Object.freeze({type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: {dark: '#111111', light: '#ffffff'}});

// → {番号: SVG の文字}
export async function parkingQrSvgs(rows) {
  const out = {};
  for (const row of rows) {
    if (!row.href || !row.href.startsWith('https://')) continue;
    try { out[row.no] = await QRCode.toString(row.href, OPTIONS); } catch (error) { if (!(error instanceof Error)) throw error; }
  }
  return out;
}
