// 道路使用の申請書と略図の PDF を、本物の Python（python/road_use_documents.py。本番は Container）で作る（brain の D-070。会社ルートの plans/2026-12-01-road-use-ai-in-system.md の手順2）。
// 期待値は brain の wiki/10_manual/road-use-permit.md の窓口の指示 1（警視庁の様式そのもの）・2（正本と副本の2部）・3（略図の寸法の欄）から持ってくる。地点・住所・警察署は架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {lineMapView} from '../src/production/road-use/road-use-model.mjs';
import {applicationFields, checkTexts, sketchDrawing, templateTexts} from '../src/production/road-use/road-use-application-model.mjs';
import {renderRoadUseDocumentsLocally} from '../src/production/road-use/road-use-documents-local.mjs';

const python = process.env.ON_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const ready = spawnSync(python, ['-c', 'import pypdf, reportlab'], {encoding: 'utf8'}).status === 0;
const skip = ready ? false : 'Python の pypdf と reportlab が無い（requirements-test.txt を入れる）';
const FORM_SHA256 = 'c4cdf13e05e88aac83fd2f018820e335c7ec232385ca356a899ce118953956f5';
const LINES = [[{lat: 35.0, lng: 139.0}, {lat: 35.001, lng: 139.0}], [{lat: 35.0012, lng: 139.0002}, {lat: 35.0015, lng: 139.0009}]];
const PLACE = '架空県架空市架空町1丁目2番3号（架空商店街の角）';
const view = {lines: LINES, startsOn: '2026-12-14', endsOn: '2026-12-14', startTime: '07:00', endTime: '18:00', sidewalkWidthCm: 350, useWidthCm: null, lengthCm: null, mapLengthM: 180};

// PDF のページ数・大きさ・文字を Python の pypdf で読む（作った側と別の道で確かめる）
function readPdf(base64) {
  const result = spawnSync(python, ['-I', '-c', `import base64,io,json,sys
from pypdf import PdfReader
r=PdfReader(io.BytesIO(base64.b64decode(sys.stdin.read())))
print(json.dumps([{'w':float(p.mediabox.width),'h':float(p.mediabox.height),'text':p.extract_text()} for p in r.pages],ensure_ascii=False))`], {input: base64, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024});
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
const squeeze = (text) => text.replace(/\s+/g, '');

test('FR-PROD-SCOUT-013 様式のファイルは警視庁が配るバーコード入りの空の様式（指紋が一致する）', () => {
  const raw = readFileSync(new URL('../python/forms/road-use-application-style.pdf', import.meta.url));
  assert.equal(createHash('sha256').update(raw).digest('hex'), FORM_SHA256);
});

test('FR-PROD-SCOUT-013 申請書は様式の上に欄を重ねた正本と副本の2ページ（A4 縦）、略図は A4 横の1ページで、区間の番号・寸法の欄・人が確かめる所が入る', {skip}, async () => {
  const texts = checkTexts(templateTexts(view, {workTitle: '架空の作品'}));
  const fields = applicationFields(view, {officeName: '架空警察署', place: PLACE, texts, today: '2026-12-01'});
  const drawing = sketchDrawing(view, {mapView: lineMapView(LINES), title: PLACE, texts});
  const out = await renderRoadUseDocumentsLocally({fields, drawing}, {pythonPath: python});
  assert.ok(['embedded', 'cid'].includes(out.font), out.font);
  const application = readPdf(out.application);
  assert.equal(application.length, 2, '正本と副本');
  for (const page of application) {
    assert.deepEqual([page.w, page.h], [595.22, 842]);
    const text = squeeze(page.text);
    assert.match(text, /道路使用許可申請書/, '様式そのもの');
    assert.match(text, /別記様式第六/);
    assert.match(text, /架空商店街の角/);
    assert.match(text, /映画「架空の作品」の撮影のため（撮影区間①②）/);
    assert.match(text, /三脚/);
    assert.match(text, /令和8/);
  }
  assert.equal(application[0].text, application[1].text, '2部は同じ内容');
  const sketch = readPdf(out.sketch);
  assert.equal(sketch.length, 1);
  assert.deepEqual([sketch[0].w, sketch[0].h], [842, 595]);
  const text = squeeze(sketch[0].text);
  for (const word of ['略図', '①', '②', '寸法（現地で測る）', '歩道の幅', '3.5m', '使う幅', '長さ', '約180m', '未確認', '出す前に人が確かめる所',
    '略図の「使う幅」を現地で測って書く', '通行人・車両は誘導員が誘導する']) assert.ok(text.includes(squeeze(word)), word);
});

test('FR-PROD-SCOUT-013 様式の枠に収まらない文は、切らずに書類を作らない（理由を日本語で返す）', {skip}, async () => {
  const texts = {purpose: 'あ'.repeat(120), method: 'い'.repeat(390), notes: []};
  const fields = applicationFields(view, {officeName: '架空警察署', place: PLACE, texts, today: '2026-12-01'});
  const drawing = sketchDrawing(view, {mapView: lineMapView(LINES), title: PLACE, texts});
  await assert.rejects(renderRoadUseDocumentsLocally({fields, drawing}, {pythonPath: python}), /文字が多すぎて様式の枠に収まりません/);
});

test('FR-PROD-SCOUT-013 上限いっぱい（120字）の場所でも略図の題は2行に収まって作れ、同じ中身からは毎回同じ PDF になる（作り直しで原本が増えない）', {skip}, async () => {
  const place = '架空県架空市架空町'.repeat(13).slice(0, 120);
  const texts = checkTexts(templateTexts(view, {workTitle: 'あ'.repeat(40)}));
  const fields = applicationFields(view, {officeName: '架空警察署', place, texts, today: '2026-12-01'});
  const drawing = sketchDrawing(view, {mapView: lineMapView(LINES), title: place, texts});
  const first = await renderRoadUseDocumentsLocally({fields, drawing}, {pythonPath: python});
  const again = await renderRoadUseDocumentsLocally({fields, drawing}, {pythonPath: python});
  assert.deepEqual([again.application === first.application, again.sketch === first.sketch], [true, true]);
  assert.ok(squeeze(readPdf(first.sketch)[0].text).includes(place.slice(-20)), '題の終わりまで描く');
});

test('FR-PROD-SCOUT-015 略図に人が置いたカメラと被写体の印を描き、右の欄にカメラの向きを書く', {skip}, async () => {
  const marked = {...view, marks: [{kind: 'camera', label: 'S12', lat: 35.0004, lng: 139.0, heading: 90}, {kind: 'subject', label: 'S12', lat: 35.0005, lng: 139.0001, heading: null}]};
  const texts = checkTexts(templateTexts(marked));
  const fields = applicationFields(marked, {officeName: '架空警察署', place: PLACE, texts, today: '2026-12-01'});
  const drawing = sketchDrawing(marked, {mapView: lineMapView(LINES), title: PLACE, texts});
  const out = await renderRoadUseDocumentsLocally({fields, drawing}, {pythonPath: python});
  const text = squeeze(readPdf(out.sketch)[0].text);
  for (const word of ['カメラS12（東向き）', '被写体S12', '□カメラ（矢印は向き）']) assert.ok(text.includes(word), word);
  assert.ok(!text.includes('未確認（人が依頼の地図に印を置くか'), '印があれば「未確認」と書かない');
});

test('FR-PROD-SCOUT-018 略図の右の欄の頭に撮影の概要（目的・車両・使うシーン）。上限いっぱい（使うシーン30×20字・注意事項6×80字）でも文字を小さくして1ページに収まる', {skip}, async () => {
  const one = {...view, vehicles: {use: 'use', count: 1, note: '劇用車1台が走る'}, scenes: ['12', '13']};
  const texts = checkTexts(templateTexts(one));
  const fields = applicationFields(one, {officeName: '架空警察署', place: PLACE, texts, today: '2026-12-01'});
  const out = await renderRoadUseDocumentsLocally({fields, drawing: sketchDrawing(one, {mapView: lineMapView(LINES), title: PLACE, texts})}, {pythonPath: python});
  const text = squeeze(readPdf(out.sketch)[0].text);
  for (const word of ['撮影の概要', '撮影で車両を使う（1台。劇用車1台が走る）', '使うシーン：12・13']) assert.ok(text.includes(word), word);
  const full = {...view, vehicles: {use: 'use', count: 50, note: 'あ'.repeat(40)}, scenes: Array.from({length: 30}, (_, i) => `${'い'.repeat(18)}${String(i).padStart(2, '0')}`)};
  const fullTexts = {...checkTexts(templateTexts(full)), notes: Array.from({length: 6}, () => 'う'.repeat(80))};
  const big = await renderRoadUseDocumentsLocally({fields, drawing: sketchDrawing(full, {mapView: lineMapView(LINES), title: PLACE, texts: fullTexts})}, {pythonPath: python});
  const pages = readPdf(big.sketch);
  assert.equal(pages.length, 1);
  const bigText = squeeze(pages[0].text);
  assert.ok(bigText.includes('出す前に人が確かめる所'), '一番下の欄まで紙に入る');
  assert.ok(bigText.includes('ほか18'), '使うシーンは12まで並べ、残りは数で書く');
});

// 架空の台本の PDF（各頁に「SCRIPT PAGE n」）を reportlab で作る
function scriptPdf(pages) {
  const result = spawnSync(python, ['-I', '-c', `import base64,io,sys
from reportlab.pdfgen import canvas
b=io.BytesIO();c=canvas.Canvas(b,invariant=1)
for i in range(1,${pages}+1):
    c.drawString(72,720,'SCRIPT PAGE %d'%i);c.showPage()
c.save();sys.stdout.write(base64.b64encode(b.getvalue()).decode())`], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('FR-PROD-SCOUT-019 4部の一式は1つの PDF: 1 申請書の表紙（様式1ページ）・2 航空写真とメインの地点の住所・3 略図・4 台本の抜粋（使うシーンの頁）の順。原本に無い頁は抜かずに返し、PDF でない台本は理由を返す', {skip}, async () => {
  const texts = checkTexts(templateTexts(view));
  const fields = applicationFields(view, {officeName: '架空警察署', place: PLACE, texts, today: '2026-12-01'});
  const drawing = sketchDrawing({...view, marks: [{kind: 'camera', label: 'S12', lat: 35.0004, lng: 139.0, heading: 90}]}, {mapView: lineMapView(LINES), title: PLACE, texts});
  const out = await renderRoadUseDocumentsLocally({fields, drawing, package: {address: PLACE, scripts: [{base64: scriptPdf(5), pages: [2, 3, 9]}], attachWithScript: '航空写真・略図・台本の抜粋', attachPlain: '航空写真・略図'}}, {pythonPath: python});
  const pages = readPdf(out.package);
  assert.equal(pages.length, 5, '表紙1・航空写真1・略図1・台本2');
  assert.deepEqual(pages.slice(0, 3).map((p) => p.w > p.h ? '横' : '縦'), ['縦', '横', '横']);
  const text = pages.map((p) => squeeze(p.text));
  assert.ok(text[1].includes(squeeze(`メインの地点：${PLACE}`)), '2 は住所を大きく書いた航空写真のページ');
  assert.ok(!text[1].includes('S12'), 'カメラと被写体の印は略図にだけ描く');
  assert.ok(text[2].includes('略図'));
  assert.deepEqual([text[3].includes('SCRIPTPAGE2'), text[4].includes('SCRIPTPAGE3')], [true, true]);
  assert.deepEqual(out.skippedPages, [{page: 9}]);
  assert.ok(text[2].includes(squeeze('台本の原本に無い頁があった（9）。抜粋の頁を確かめる')), '略図の確かめる所にも書く');
  const cover = squeeze(readPdf(out.package)[0].text);
  assert.ok(cover.includes('航空写真・略図・台本の抜粋'), '表紙の添付書類は入れた書類');
  assert.equal(readPdf(out.application).length, 2, '様式だけの申請書は今までどおり正本・副本の2ページ');
  // 台本の無い一式は3ページ
  const plain = await renderRoadUseDocumentsLocally({fields, drawing, package: {address: PLACE, scripts: []}}, {pythonPath: python});
  assert.equal(readPdf(plain.package).length, 3);
  // 読めない台本は抜粋だけを諦めて一式を作る（表紙の添付書類から台本の抜粋を外し、略図の確かめる所に書く）
  const broken = await renderRoadUseDocumentsLocally({fields, drawing, package: {address: PLACE, scripts: [{base64: Buffer.from('not a pdf').toString('base64'), pages: [1]}],
    attachWithScript: '航空写真・略図・台本の抜粋', attachPlain: '航空写真・略図'}}, {pythonPath: python});
  const brokenPages = readPdf(broken.package);
  assert.equal(brokenPages.length, 3);
  assert.deepEqual(broken.skippedPages, [{unreadable: true}]);
  assert.ok(!squeeze(brokenPages[0].text).includes('台本の抜粋'));
  assert.ok(squeeze(brokenPages[2].text).includes(squeeze('台本の原本を読めなかった（鍵が掛かっているか、PDF でない）。頁を手で付ける')));
});

test('FR-PROD-SCOUT-019 所有者のパスワードだけが掛かった台本（開くのにパスワードの要らない PDF）は、そのまま抜粋に使う', {skip}, async () => {
  const result = spawnSync(python, ['-I', '-c', `import base64,io,sys
from pypdf import PdfReader, PdfWriter
r=PdfReader(io.BytesIO(base64.b64decode(sys.stdin.read())));w=PdfWriter()
for p in r.pages: w.add_page(p)
w.encrypt('', owner_password='kakuu');b=io.BytesIO();w.write(b);sys.stdout.write(base64.b64encode(b.getvalue()).decode())`], {input: scriptPdf(3), encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  const texts = checkTexts(templateTexts(view));
  const fields = applicationFields(view, {officeName: '架空警察署', place: PLACE, texts, today: '2026-12-01'});
  const drawing = sketchDrawing(view, {mapView: lineMapView(LINES), title: PLACE, texts});
  const out = await renderRoadUseDocumentsLocally({fields, drawing, package: {address: PLACE, scripts: [{base64: result.stdout, pages: [2]}]}}, {pythonPath: python});
  assert.deepEqual([readPdf(out.package).length, out.skippedPages], [4, []]);
});
