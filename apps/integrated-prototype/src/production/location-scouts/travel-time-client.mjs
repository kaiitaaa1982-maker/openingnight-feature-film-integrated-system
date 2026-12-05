// 地点の間の車の移動の時間を Routes API に1区間ずつ頼む（画面から呼ぶ）。頼み方と読み方は travel-time-model.mjs。
// 通信できない・誤りの応答は理由の語で返し、投げない（画面は出せた区間だけを入れる）。鍵はログに書かない
import {routeMinutes, routeRequest} from './travel-time-model.mjs';

export async function legMinutes({key, from, to, fetchImpl = globalThis.fetch}) {
  const {url, init} = routeRequest({key, from, to});
  let response;
  try { response = await fetchImpl(url, init); } catch { return {minutes: null, reason: 'failed'}; }
  let json = null;
  try { json = await response.json(); } catch { json = null; }
  if (!response.ok && !json?.error) return {minutes: null, reason: 'failed'};
  return routeMinutes(json);
}
