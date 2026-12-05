// 道路使用の申請書と略図の中身を、依頼から組み立てる純関数（brain の D-070。会社ルートの plans/2026-12-01-road-use-ai-in-system.md の手順2）。
// 期待値は brain の wiki/10_manual/road-use-permit.md の窓口の指示と決まり A・D・F・H、D-070 の「推し量って埋めない」から持ってくる。地点・住所・警察署は架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {lineMapView} from '../src/production/road-use/road-use-model.mjs';
import {
  ATTACH_TEXT, STOP_WORDS, aiInput, applicationChecks, checkAiTexts, japanDay, applicationFields, checkTexts, documentFileNames, hasStreetNumber, hourOf, normalizeApplicationInput, pdfBytesFrom, reiwaDate, sketchDrawing,
  stationName, stopWordsIn, templateTexts,
} from '../src/production/road-use/road-use-application-model.mjs';

const LINE_A = [{lat: 35.0, lng: 139.0}, {lat: 35.001, lng: 139.0}];
const LINE_B = [{lat: 35.0012, lng: 139.0002}, {lat: 35.0015, lng: 139.0009}];
const view = (patch = {}) => ({lines: [LINE_A], startsOn: '2026-12-14', endsOn: '2026-12-15', startTime: '07:00', endTime: '18:30',
  sidewalkWidthCm: 350, useWidthCm: 150, lengthCm: 2000, mapLengthM: 112, marks: [{kind: 'camera', label: 'C1', lat: 35.0005, lng: 139.0, heading: 45}, {kind: 'subject', label: 'S1', lat: 35.0006, lng: 139.0001, heading: null}],
  vehicles: {use: 'none', count: null, note: null}, scenes: ['12'], lead: {name: '架空 次郎', address: '架空県架空市1-2-3', tel: '090-0000-0000'}, ...patch});
const PLACE = '架空県架空市架空町1丁目2番3号（架空商店街の角）';

test('FR-PROD-SCOUT-010 FR-PROD-SCOUT-022 決まった欄は依頼から組み立てる: 申請の日と期間は和暦、提出先は「警察署」を除いた名前、添付は略図、申請者は組織の設定・現場責任者は依頼から（無ければ空欄）', () => {
  const texts = checkTexts(templateTexts(view()));
  const fields = applicationFields(view(), {officeName: '架空警察署', place: ` ${PLACE} `, texts, today: '2026-12-01'});
  assert.deepEqual(fields.date, ['8', '12', '1']);
  assert.equal(fields.station, '架空');
  assert.equal(fields.place, PLACE);
  assert.deepEqual(fields.period, {from: ['8', '12', '14', '7'], to: ['8', '12', '15', '19'], note: ''}, '18:30 に終わるので「19時まで」（使う時間を短く書かない）');
  assert.equal(fields.attach, ATTACH_TEXT);
  // 申請者は組織の設定、現場責任者は依頼の欄から（FR-PROD-SCOUT-022）。無ければ空（推し量らない）
  assert.deepEqual([fields.address, fields.applicant, fields.name, fields.lead_address, fields.lead_name, fields.lead_tel], ['', '', '', '架空県架空市1-2-3', '架空 次郎', '090-0000-0000']);
  const blank = applicationFields(view({lead: undefined}), {officeName: '架空警察署', place: PLACE, texts, today: '2026-12-01'});
  assert.deepEqual([blank.address, blank.applicant, blank.name, blank.lead_address, blank.lead_name, blank.lead_tel], ['', '', '', '', '', ''], '申請者と現場責任者は推し量らない');
  const withApplicant = applicationFields(view(), {officeName: '架空警察署', place: PLACE, texts, today: '2026-12-01',
    applicant: {address: '架空県架空市4-5-6', company: '架空映像株式会社', representative: '代表取締役 架空 太郎', tel: null}});
  assert.deepEqual([withApplicant.address, withApplicant.applicant, withApplicant.name], ['架空県架空市4-5-6', '架空映像株式会社', '代表取締役 架空 太郎']);
  assert.deepEqual([fields.purpose, fields.method], [texts.purpose, texts.method]);
  // 終わりの日が無ければ始めの日、時刻が無ければ時は空（人が書く）
  const one = applicationFields(view({endsOn: null, startTime: null, endTime: null}), {officeName: '架空警察署', place: PLACE, texts, today: '2026-12-01'});
  assert.deepEqual(one.period, {from: ['8', '12', '14', ''], to: ['8', '12', '14', ''], note: ''});
  // 始めは切り捨て、終わりはちょうどの時ならそのまま・1分でもあれば切り上げ
  assert.deepEqual([hourOf('07:59'), hourOf('17:00', {end: true}), hourOf('17:01', {end: true}), hourOf('7:00'), hourOf(null, {end: true})], ['7', '17', '18', '', '']);
});

test('FR-PROD-SCOUT-010 和暦は令和の年の数字（2019 年が 1）。令和より前・形の違う日付は断り、警察署で終わらない名前はそのまま返す', () => {
  assert.deepEqual(reiwaDate('2019-05-01'), ['1', '5', '1']);
  assert.deepEqual(reiwaDate('2026-01-09'), ['8', '1', '9']);
  assert.throws(() => reiwaDate('2019-04-30'), /令和より前/, '平成31年');
  assert.throws(() => reiwaDate('2018-12-31'), /令和より前/);
  assert.throws(() => reiwaDate('2026-02-31'), /日付を確認/, '無い日付');
  assert.deepEqual(reiwaDate('2028-02-29'), ['10', '2', '29'], 'うるう日');
  assert.throws(() => reiwaDate('2026/12/01'), /日付を確認/);
  assert.equal(stationName('架空警察署'), '架空');
  assert.equal(stationName('架空署'), '架空署', '言い切れない名前は人が確かめる');
});

test('FR-PROD-SCOUT-010 FR-PROD-SCOUT-018 FR-PROD-SCOUT-022 人が確かめる所: 申請者は必ず、番地の無い場所・時刻の無い期間・測っていない寸法・カメラと被写体の印の無い略図・未確認の車両・使うシーンの無い依頼を挙げる', () => {
  assert.deepEqual(applicationChecks(view(), {place: PLACE}), ['申請者（住所・会社名・代表者）を許可申請の画面の「申請者」に入れる']);
  assert.deepEqual(applicationChecks(view({endTime: null, useWidthCm: null, marks: []}), {place: '架空町地内'}), [
    '申請者（住所・会社名・代表者）を許可申請の画面の「申請者」に入れる', '場所に番地（〇番〇号）までの住所を書く', '期間の時刻を書く', '略図の「使う幅」を現地で測って書く',
    '略図にカメラの位置・向きと被写体の位置を描く']);
  // 申請者がそろえば出さない。現場責任者が欠ければ出す（FR-PROD-SCOUT-022）
  const applicant = {address: '架空県架空市4-5-6', company: '架空映像株式会社', representative: '代表取締役 架空 太郎'};
  assert.deepEqual(applicationChecks(view(), {place: PLACE, applicant}), []);
  assert.deepEqual(applicationChecks(view(), {place: PLACE, applicant: {...applicant, representative: null}}), ['申請者（住所・会社名・代表者）を許可申請の画面の「申請者」に入れる']);
  assert.deepEqual(applicationChecks(view({lead: {name: '架空 次郎', address: null, tel: '090'}}), {place: PLACE, applicant}), ['現場責任者（住所・名前・電話）を依頼に入れる']);
  // 車両が未確認・使うシーンが無い（FR-PROD-SCOUT-018）
  assert.deepEqual(applicationChecks(view({vehicles: {use: 'unverified', count: null, note: null}, scenes: []}), {place: PLACE}).slice(1),
    ['撮影で車両を使うかを確かめる', '使うシーンを選ぶ（台本の抜粋に使う）']);
  // 番地の形（決まり F）: 〇番〇号・〇番地・〇-〇-〇（全角も）は番地あり、丁目だけ・地内は無し
  assert.deepEqual(['1丁目2番3号', '12番地', '1-2-3', '１－２－３', '1丁目地内', '架空公園前'].map(hasStreetNumber), [true, true, true, true, false, false]);
});

test('FR-PROD-SCOUT-011 決まった文は決まり A の語を含まず、三脚と誘導と路上に停めないことを書く。線が2本以上なら区間の番号を目的に付ける', () => {
  const one = templateTexts(view(), {workTitle: '架空の作品'});
  assert.equal(one.purpose, '映画「架空の作品」の撮影のため');
  assert.match(one.method, /三脚/);
  assert.match(one.method, /誘導/);
  assert.match(one.method, /停めない/);
  for (const text of [one.purpose, one.method, ...one.notes]) assert.deepEqual(stopWordsIn(text), [], text);
  assert.equal(templateTexts(view({lines: [LINE_A, LINE_B]})).purpose, '映画の撮影のため（撮影区間 ①②）');
  assert.equal(templateTexts(view({lines: [LINE_A, []]})).purpose, '映画の撮影のため', '空の線は区間に数えない（略図の番号とそろえる）');
  // 作品名に決まり A の語があるとき・長すぎるときは作品名を入れない（押す人が作品名を直せないため）
  assert.equal(templateTexts(view(), {workTitle: '止まらない夜'}).purpose, '映画の撮影のため');
  assert.equal(templateTexts(view(), {workTitle: 'あ'.repeat(41)}).purpose, '映画の撮影のため');
  assert.equal(templateTexts(view(), {workTitle: 'あ'.repeat(40)}).purpose, `映画「${'あ'.repeat(40)}」の撮影のため`);
  assert.deepEqual(checkTexts(templateTexts(view({lines: Array(10).fill(LINE_A)}), {workTitle: 'あ'.repeat(40)})).purpose.length <= 100, true, '作品名と区間10本でも目的の上限に収まる');
  assert.deepEqual(checkTexts(one), one);
});

test('FR-PROD-SCOUT-011 文章の検査: 決まり A の語（止め・止ま・中断・中止・停止・待機・見合わせ）があれば断り、長さ・欄・注意事項の数・制御文字も断る', () => {
  const ok = {purpose: '撮影のため', method: '誘導員が誘導する', notes: ['寸法は現地で測った値']};
  assert.deepEqual(STOP_WORDS, ['止め', '止ま', '中断', '中止', '停止', '待機', '見合わせ']);
  for (const word of STOP_WORDS) {
    assert.throws(() => checkTexts({...ok, method: `撮影中は車両を${word}る`}), new RegExp(`方法に窓口が嫌う書き方（${word}）`));
    assert.throws(() => checkTexts({...ok, notes: ['a', `通行を${word}`]}), new RegExp(`注意事項2に窓口が嫌う書き方（${word}）`));
  }
  assert.throws(() => checkTexts({...ok, purpose: 'あ'.repeat(101)}), /目的は100字まで/);
  assert.equal(checkTexts({...ok, purpose: 'あ'.repeat(100)}).purpose.length, 100);
  assert.throws(() => checkTexts({...ok, notes: Array(7).fill('a')}), /6つまで/);
  assert.equal(checkTexts({...ok, notes: Array(6).fill('a')}).notes.length, 6);
  assert.throws(() => checkTexts({...ok, extra: 'x'}), /文章の欄は purpose・method・notes だけです（extra）/);
  assert.throws(() => checkTexts({...ok, method: '誘導\u0007'}), /方法に読めない文字/);
  assert.throws(() => checkTexts({...ok, purpose: '  '}), /目的がありません/);
});

test('FR-PROD-SCOUT-012 略図: 地図の絵があれば線は絵に任せて番号・端・縮尺・出典を重ね、無ければ同じ投影で白い地に線を描く。カメラの印は人が置いたものだけ', () => {
  const lines = [LINE_A, LINE_B];
  const mapView = lineMapView(lines);
  const texts = checkTexts(templateTexts(view({lines})));
  const image = {mimeType: 'image/png', base64: 'iVBORw0KGgo='};
  const aerial = sketchDrawing(view({lines}), {mapView, image, title: PLACE, texts, attribution: '地図・画像 ©Google'});
  assert.deepEqual(aerial.frame, {width: 640, height: 448});
  assert.deepEqual(aerial.image, image);
  assert.deepEqual(aerial.polylines, [], '絵があれば線は描かない（Google が path で描く）');
  assert.deepEqual(aerial.sections.map((s) => s.label), ['①', '②']);
  const [sx, sy] = mapView.toPx(LINE_A[0]);
  assert.deepEqual(aerial.sections[0].start, [Math.round(sx * 10) / 10, Math.round(sy * 10) / 10], '番号は地図の絵と同じ投影の画素');
  assert.equal(aerial.attribution, '地図・画像 ©Google');
  assert.equal(aerial.title, PLACE);
  assert.deepEqual(aerial.marks.map((m) => [m.kind, m.label, m.heading, m.text]), [['camera', 'C1', 45, 'カメラ C1（北東向き）'], ['subject', 'S1', null, '被写体 S1']]);
  assert.deepEqual(aerial.dimensions, [{label: '歩道の幅', value: '3.5 m'}, {label: '使う幅', value: '1.5 m'}, {label: '長さ', value: '20 m'}, {label: '地図からの長さ（目安）', value: '約 112 m'}]);
  assert.deepEqual(aerial.notes, texts.notes);
  const plain = sketchDrawing(view({lines, sidewalkWidthCm: null, marks: undefined}), {mapView, title: PLACE, texts, attribution: '地図・画像 ©Google'});
  assert.equal(plain.image, null);
  assert.equal(plain.attribution, null, '地図の絵を使わなければ出典を書かない');
  assert.deepEqual(plain.polylines.map((line) => line.length), [2, 2]);
  assert.deepEqual(plain.marks, [], '印は推し量らない');
  assert.equal(plain.dimensions[0].value, '', '測っていない寸法は空欄');
  assert.ok(plain.checks.includes('略図にカメラの位置・向きと被写体の位置を描く'));
  assert.ok(plain.checks.includes('略図の「歩道の幅」を現地で測って書く'));
  assert.throws(() => sketchDrawing(view(), {mapView: null, texts}), /線がありません/);
});

test('FR-PROD-SCOUT-009 FR-PROD-SCOUT-017 「申請書を作る」の本文は提出先の id と場所と選んだ定型文だけ。知らない欄は欄の名前つきで断る', () => {
  assert.deepEqual(normalizeApplicationInput({officeId: '3', place: ` ${PLACE} `}), {officeId: 3, place: PLACE, phrases: null});
  assert.deepEqual(normalizeApplicationInput({officeId: 3, place: PLACE, phrases: {purpose: 1}}).phrases, {purpose: 1}, '定型文の番号は受け口が組織の定型文と照らす');
  assert.throws(() => normalizeApplicationInput({officeId: 0, place: PLACE}), /提出先を選んで/);
  assert.throws(() => normalizeApplicationInput({officeId: 3, place: ''}), /場所を入れて/);
  assert.throws(() => normalizeApplicationInput({officeId: 3, place: 'あ'.repeat(121)}), /120字まで/);
  assert.equal(normalizeApplicationInput({officeId: 3, place: 'あ'.repeat(120)}).place.length, 120);
  assert.throws(() => normalizeApplicationInput({officeId: 3, place: '架空町1-2-3\n裏'}), /改行は使えません/);
  assert.throws(() => normalizeApplicationInput({officeId: 3, place: '架空町1-2-3（通行止め区間）'}), /場所に窓口が嫌う書き方（止め）/);
  let error;
  try { normalizeApplicationInput({officeId: 3, place: PLACE, texts: {}}); } catch (caught) { error = caught; }
  assert.deepEqual(error.unknownFields, ['texts']);
  assert.deepEqual(documentFileNames({startsOn: '2026-12-14'}, '架空県/架空市*架空町'), {application: '申請書_2026-12-14_架空県架空市架空町.pdf', sketch: '略図_2026-12-14_架空県架空市架空町.pdf', package: '申請一式_2026-12-14_架空県架空市架空町.pdf'});
});

test('FR-PROD-SCOUT-009 書類を作る部品が返した PDF は、形の合う base64・上限以下・%PDF- で始まり %%EOF で終わるものだけを受ける', () => {
  const pdf = (text) => Buffer.from(text).toString('base64');
  const good = '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n';
  assert.deepEqual(Buffer.from(pdfBytesFrom(pdf(good))).toString(), good);
  assert.equal(pdfBytesFrom(pdf('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n')), null, '途中で切れた PDF');
  assert.equal(pdfBytesFrom(pdf('not a pdf at all %%EOF')), null);
  assert.equal(pdfBytesFrom(pdf(good).slice(0, -1)), null, '4の倍数でない長さ');
  assert.equal(pdfBytesFrom('@@@@'), null);
  assert.equal(pdfBytesFrom(pdf(good), {maxBytes: good.length - 1}), null, '上限を1バイト超える');
  assert.equal(pdfBytesFrom(pdf(good), {maxBytes: good.length}).length, good.length, 'ちょうど上限');
  assert.equal(pdfBytesFrom(undefined), null);
});

test('FR-PROD-SCOUT-014 AI の文には URL・@・数字（作品名の中を除く）を書かせず、方法に「誘導」と「三脚」が無ければ断る。改行と見えない文字はどの文章にも使わせない', () => {
  const ok = {purpose: '映画「架空2046」の撮影のため', method: 'カメラ・三脚を使い、誘導員が誘導する', notes: ['路上に車両を停めない']};
  assert.deepEqual(checkAiTexts(ok, {workTitle: '架空2046'}), ok, '作品名の中の数字は許す');
  assert.throws(() => checkAiTexts(ok), /目的に数字があります/);
  assert.throws(() => checkAiTexts({...ok, notes: ['詳しくは www.example.invalid']}, {workTitle: '架空2046'}), /注意事項1にURLがあります/);
  assert.throws(() => checkAiTexts({...ok, notes: ['問い合わせ a@example.invalid']}, {workTitle: '架空2046'}), /注意事項1に@があります/);
  assert.throws(() => checkAiTexts({...ok, notes: ['電話は０３へ']}, {workTitle: '架空2046'}), /注意事項1に数字があります/, '全角の数字');
  assert.throws(() => checkAiTexts({...ok, method: 'カメラを使い、誘導員が誘導する'}, {workTitle: '架空2046'}), /方法に「三脚」がありません/);
  assert.throws(() => checkAiTexts({...ok, method: 'カメラ・三脚を使う'}, {workTitle: '架空2046'}), /方法に「誘導」がありません/);
  assert.throws(() => checkTexts({...ok, method: '誘導\n三脚'}), /方法に読めない文字があります（改行は使えません）/);
  assert.throws(() => checkTexts({...ok, purpose: '撮影\u200bのため'}), /目的に読めない文字/);
});

test('FR-PROD-SCOUT-014 AI への入力の記録にはメモの本文を残さず字数だけを残し、回数を数える日は日本時間の日付', () => {
  const input = aiInput(view({note: '架空太郎が歩く'}), {place: PLACE, workTitle: '架空の作品'});
  assert.equal(input.note, '架空太郎が歩く');
  assert.equal(input.facts.workTitle, '架空の作品');
  assert.deepEqual(input.facts.sectionLabels, ['①']);
  assert.equal(JSON.stringify(input.log).includes('架空太郎'), false);
  assert.equal(input.log.noteLength, 7);
  assert.equal(aiInput(view(), {place: PLACE, workTitle: '止まらない夜'}).facts.workTitle, null, '決まり A の語のある作品名は渡さない');
  assert.equal(japanDay(new Date('2026-12-01T14:59:59Z')), '2026-12-01');
  assert.equal(japanDay(new Date('2026-12-01T15:00:00Z')), '2026-12-02', '日本時間の0時で日が変わる');
});

test('FR-PROD-SCOUT-015 カメラと被写体の印: 片方しか無い・カメラの向きが無いときは人が確かめる所に挙げる', () => {
  const camera = {kind: 'camera', label: 'C1', lat: 35, lng: 139, heading: null};
  const subject = {kind: 'subject', label: 'S1', lat: 35, lng: 139, heading: null};
  const checks = (marks) => applicationChecks(view({marks}), {place: PLACE}).slice(1);
  assert.deepEqual(checks([camera]), ['略図に被写体の位置を描く', 'カメラの向きを入れる']);
  assert.deepEqual(checks([subject]), ['略図にカメラの位置と向きを描く']);
  assert.deepEqual(checks([{...camera, heading: 0}, subject]), []);
  assert.deepEqual(checks([]), ['略図にカメラの位置・向きと被写体の位置を描く']);
});
