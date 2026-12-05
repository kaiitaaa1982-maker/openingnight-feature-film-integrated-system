// 道路使用の依頼の「いまどの段か」と、その段ですること（会社ルートの plans/2026-11-28-parking-map-and-road-use-flow.md の手順5。
// 代表 2026-11-28「住所を指定するとピンポイントでその地図が出てきて、道路を指定する？というような指示がほしい」）。純関数。試験は test/road-use-guide-model.test.mjs
export const GUIDE_STEPS = Object.freeze([
  Object.freeze({no: 1, label: '寄せる', text: '「住所で探す」に住所を入れて、使う道を地図に大きく出してください'}),
  Object.freeze({no: 2, label: '線を引く', text: '使う道に沿って、始まりから終わりまで順に地図を押してください。曲がり角も押します。点は引っ張ると動かせます。別の区間は「線を終えて次の区間」'}),
  Object.freeze({no: 3, label: '日と時刻', text: '「次へ」で、使う日と時刻を入れてください'}),
  Object.freeze({no: 4, label: '依頼する', text: '「依頼する」を押すと、次の段で申請の下書きを作れます'}),
  Object.freeze({no: 5, label: '申請書', text: '提出先と場所を確かめて「申請書を作る」を押してください。申請書と略図が付いた準備の版が許可申請に入ります'}),
  Object.freeze({no: 6, label: '寸法', text: '現地で歩道の幅・使う幅・長さを測って入れてください'}),
  Object.freeze({no: 7, label: '提出', text: '許可申請の画面で一式を印刷し、警察署へ出してください'}),
]);

const finite = (v) => v != null && v !== '' && Number.isFinite(Number(v));
const hasCoords = (p) => Boolean(p) && finite(p.lat) && finite(p.lng);
const pointsOf = (editor) => (editor?.lines || []).reduce((n, line) => n + (Array.isArray(line) ? line.length : 0), 0);
const hasSketch = (editor) => Boolean(editor?.sketchImage || editor?.sketchDocumentId || (editor?.sketchStrokes || []).length);
const blank = (v) => v == null || String(v).trim() === '';

// いまの段の番号（1〜7）。done は提出より先へ進んだ（許可・済み）。
// view は保存済みの依頼（受け口の requestView）、editor は画面で直している値、point は地点（座標の有無）
export function guideStep({view = null, editor = {}, point = null} = {}) {
  if (view && view.state !== 'withdrawn') {
    const app = view.application;
    if (app && ['permitted', 'done'].includes(app.state)) return {no: 7, done: true};
    if (app && app.state !== 'draft') return {no: 7, done: false};
    if (view.state === 'requested') return {no: 5, done: false};
    if ((view.unmeasured || []).length) return {no: 6, done: false};
    return {no: 7, done: false};
  }
  if (!pointsOf(editor) && !hasSketch(editor)) return {no: hasCoords(point) ? 2 : 1, done: false};
  if (blank(editor.startsOn)) return {no: 3, done: false};
  return {no: 4, done: false};
}

// 「次はここ」の印を付ける所（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順2）。
// line＝線の道具と地図、date＝使う日の行、submit＝「依頼する」、next＝保存した依頼の下の帯の主ボタン、null＝付けない（許可が出た・取り下げた）
export function hereTarget({view = null, editor = {}, point = null} = {}) {
  if (view) {
    if (view.state === 'withdrawn') return null;
    const {no, done} = guideStep({view, editor, point});
    return done || no === 7 ? null : 'next';
  }
  const {no} = guideStep({view, editor, point});
  if (no <= 2) return 'line';
  return no === 3 ? 'date' : 'submit';
}
