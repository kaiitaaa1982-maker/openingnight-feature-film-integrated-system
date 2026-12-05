// 見る画面の Excel の読み（src/source-documents/xlsx-view-model.mjs）と表の形（xlsx-grid-model.mjs）。
// 期待は会社ルートの plans/2026-11-22-source-viewer.md の判断5・6 と手順5: 架空の xlsx（3シート・結合・列幅・円と日付の書式・式・太字・太い罫線・塗り）が、
// シートのタブつきで Excel と同じ値に見える。太字と太い罫線が出て、塗りは灰の面になる。セルを選ぶと式が見える。上限（20,000行×300列）を超えると「続きはアプリで」。
// セルはシートを開くときには解かず、行を読まれたときに解く（解いた行は上限の数まで持つ）。
// xlsx は試験の中で XML を手書きして fflate の zipSync で組み立てる。名前・金額・作品名はすべて架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync, strToU8} from 'fflate';
import {
  XLSX_VIEW_LIMITS, openXlsxBook, readXlsxSheet, cellAt, cellByRef, formatNumber, columnWidthPx, rowHeightPx,
} from '../src/source-documents/xlsx-view-model.mjs';
import {
  sheetLayout, windowCells, windowRange, cellRect, initialSelection, moveSelection, formulaBar, copyText, alignOf,
} from '../src/source-documents/xlsx-grid-model.mjs';
import {decodeXlsx} from '../src/xlsx.mjs';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc = (text) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// sheets: [{name, xml（<sheetData> などの中身）, state?, target?, external?, type?}]
function buildXlsx({sheets, styles = STYLES, shared = SHARED, workbookPr = '', extra = {}, workbookHead = ''}) {
  const files = {
    '[Content_Types].xml': strToU8(`${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`),
    '_rels/.rels': strToU8(`${head}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${head}${workbookHead}<workbook xmlns="${NS}" xmlns:r="${REL}">${workbookPr}<bookViews><workbookView activeTab="0"/></bookViews><sheets>${
      sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.state ? ` state="${s.state}"` : ''}/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${head}<Relationships xmlns="${PKG}">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${s.type || 'worksheet'}" Target="${s.target || `worksheets/sheet${i + 1}.xml`}"${s.external ? ' TargetMode="External"' : ''}/>`).join('')}<Relationship Id="rS" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rT" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(`${head}${styles}`),
    'xl/sharedStrings.xml': strToU8(`${head}<sst xmlns="${NS}">${shared}</sst>`),
    ...extra,
  };
  sheets.forEach((s, i) => {
    if (!s.target) files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`${head}<worksheet xmlns="${NS}" xmlns:r="${REL}">${s.xml}</worksheet>`);
  });
  return zipSync(files);
}

const STYLES = `<styleSheet xmlns="${NS}">
<numFmts>
 <numFmt numFmtId="164" formatCode="&quot;¥&quot;#,##0"/><numFmt numFmtId="165" formatCode="#,##0&quot;円&quot;"/><numFmt numFmtId="166" formatCode="yyyy/m/d"/>
 <numFmt numFmtId="167" formatCode="m&quot;月&quot;d&quot;日&quot;"/><numFmt numFmtId="168" formatCode="yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/><numFmt numFmtId="169" formatCode="yyyy\\-mm\\-dd"/>
 <numFmt numFmtId="170" formatCode="[$-411]ggge&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/><numFmt numFmtId="171" formatCode="0.0%"/><numFmt numFmtId="172" formatCode="#,##0;[Red]\\-#,##0"/>
</numFmts>
<fonts><font><sz val="11"/></font><font><b/><sz val="11"/></font><font><b val="0"/><sz val="11"/></font></fonts>
<fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills>
<borders>
 <border><left/><right/><top/><bottom/></border>
 <border><bottom style="thin"/></border>
 <border><bottom style="medium"/></border>
 <border><bottom style="double"/></border>
 <border><left style="thin"/><top style="thick"/></border>
 <border><bottom style="hair"/></border>
</borders>
<cellXfs>
 <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="0" fontId="1" fillId="0" borderId="0" applyFont="1"/>
 <xf numFmtId="3" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="164" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="165" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="14" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="166" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="167" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="168" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="169" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="170" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="171" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="0" fontId="1" fillId="2" borderId="0"/>
 <xf numFmtId="0" fontId="1" fillId="0" borderId="2"/>
 <xf numFmtId="0" fontId="0" fillId="0" borderId="3"/>
 <xf numFmtId="0" fontId="0" fillId="0" borderId="1"/>
 <xf numFmtId="0" fontId="0" fillId="0" borderId="0"><alignment horizontal="center"/></xf>
 <xf numFmtId="0" fontId="0" fillId="0" borderId="0"><alignment wrapText="1" vertical="top"/></xf>
 <xf numFmtId="0" fontId="2" fillId="0" borderId="0"/>
 <xf numFmtId="0" fontId="0" fillId="0" borderId="4"/>
 <xf numFmtId="20" fontId="0" fillId="0" borderId="0"/>
 <xf numFmtId="0" fontId="0" fillId="1" borderId="0"/>
 <xf numFmtId="172" fontId="0" fillId="0" borderId="5"/>
</cellXfs></styleSheet>`;

const SHARED = [
  '<si><t>予算書　架空の坂道（仮）</t></si>',
  '<si><t>大分類</t></si>',
  '<si><t>予算</t></si>',
  '<si><r><rPr><b/></rPr><t>小</t></r><r><t>計</t></r></si>',
  '<si><t>前提</t></si>',
  '<si><t>撮影費</t><rPh sb="0" eb="3"><t>サツエイヒ</t></rPh><phoneticPr fontId="1"/></si>',
].join('');

// 1枚目「総括」: 結合・列幅・隠れた行と列・円の書式・式・共有の式・太字・太い罫線・塗り・寄せ・折り返し
const SUMMARY = `<sheetViews><sheetView workbookViewId="0"><selection activeCell="B6" sqref="B6"/></sheetView></sheetViews>
<cols><col min="1" max="1" width="6" customWidth="1"/><col min="2" max="2" width="22" customWidth="1"/><col min="3" max="3" width="9" hidden="1"/><col min="4" max="4" width="16" customWidth="1"/></cols>
<sheetData>
 <row r="1" ht="33" customHeight="1"><c r="A1" s="1" t="s"><v>0</v></c></row>
 <row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" s="13" t="s"><v>2</v></c></row>
 <row r="3"><c r="A3" t="s"><v>5</v></c><c r="B3" s="3"><v>1200000</v></c><c r="D3" s="2"><f t="shared" ref="D3:D4" si="0">B3*2</f><v>2400000</v></c></row>
 <row r="4"><c r="A4" t="inlineStr"><is><t>出演費</t></is></c><c r="B4" s="4"><v>1800000</v></c><c r="D4" s="2"><f t="shared" si="0"/><v>3600000</v></c></row>
 <row r="5" hidden="1"><c r="A5" t="inlineStr"><is><t>隠れた行</t></is></c></row>
 <row r="6"><c r="A6" t="s"><v>3</v></c><c r="B6" s="2"><f>SUM(B3:B4)</f><v>3000000</v></c><c r="D6"><f>_xlfn.IFS(B3&gt;0,"_xlfn.x",TRUE,0)</f><v>1</v></c></row>
 <row r="7"><c r="B7" s="2"><f>B6*0.1</f></c></row>
 <row r="8"><c r="B8" s="11"><v>0.125</v></c><c r="C8" t="inlineStr"><is><t>隠れた列</t></is></c></row>
 <row r="9"><c r="A9" s="12" t="inlineStr"><is><t>塗り</t></is></c><c r="B9" s="14"><v>5</v></c></row>
 <row r="10"><c r="A10" s="19"/><c r="B10" s="15"><v>-1234</v></c></row>
 <row r="11"><c r="A11" t="b"><v>1</v></c><c r="B11" t="e"><v>#DIV/0!</v></c><c r="D11" s="22"><v>-5000</v></c></row>
 <row r="12"><c r="A12" s="17" t="s"><v>4</v></c><c r="B12" s="16" t="inlineStr"><is><t>中央</t></is></c></row>
 <row r="13"><c r="B13" t="inlineStr"><is><t>結合した欄</t></is></c></row>
</sheetData>
<mergeCells count="2"><mergeCell ref="A1:D1"/><mergeCell ref="B13:D14"/></mergeCells>`;

// 2枚目「明細」: 日付と時刻の書式・当てない書式・TRUE の太字でない太字・灰色の網・標準の小数
const DETAIL = `<sheetData>
 <row r="1"><c r="A1" s="5"><v>46323</v></c><c r="B1" s="6"><v>46323</v></c><c r="C1" s="7"><v>46323</v></c></row>
 <row r="2"><c r="A2" s="8"><v>46323</v></c><c r="B2" s="9"><v>46323</v></c><c r="C2" s="10"><v>46323</v></c></row>
 <row r="3"><c r="A3" s="20"><v>0.5</v></c><c r="B3" s="5"><v>60</v></c><c r="C3" s="5"><v>46323.75</v></c></row>
 <row r="4"><c r="A4" s="18" t="inlineStr"><is><t>太字でない</t></is></c><c r="B4" s="21"/><c r="C4"><v>0.30000000000000004</v></c></row>
</sheetData>`;

// 4枚目「キャスト」: はみ出す文字。図への参照がある（図は読まない）
const CAST = `<sheetData>
 <row r="1"><c r="A1" t="inlineStr"><is><t>架空のキャスト一覧（長い見出し）</t></is></c><c r="C1" t="inlineStr"><is><t>右</t></is></c></row>
 <row r="2"><c r="A2" t="inlineStr"><is><t>短い</t></is></c><c r="B2" t="inlineStr"><is><t>隣</t></is></c></row>
</sheetData><drawing r:id="rId9"/>`;

const BOOK = () => buildXlsx({
  sheets: [{name: '総括', xml: SUMMARY}, {name: '明細', xml: DETAIL}, {name: '隠し', xml: '<sheetData/>', state: 'hidden'}, {name: 'キャスト', xml: CAST}],
  extra: {
    // 図・マクロは読まない（読めば DOCTYPE で落ちる・ZIP の外の形）
    'xl/drawings/drawing1.xml': strToU8(`${head}<!DOCTYPE x [<!ENTITY a "b">]><wsDr/>`),
    'xl/worksheets/_rels/sheet4.xml.rels': strToU8(`${head}<Relationships xmlns="${PKG}"><Relationship Id="rId9" Type="${REL}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`),
    'xl/vbaProject.bin': new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]),
  },
});

const failsWith = (fn, code) => assert.throws(fn, (error) => error?.code === code, `code ${code}`);

test('シートのタブは見えるシートだけを並べ、非表示のシートは数だけ返す。図・マクロは読まない', () => {
  const book = openXlsxBook(BOOK());
  assert.deepEqual(book.sheets.map((s) => s.name), ['総括', '明細', 'キャスト']);
  assert.equal(book.hiddenSheets, 1);
  assert.equal(book.active, 0);
  const cast = readXlsxSheet(book, 2);
  assert.equal(cellByRef(cast, 'A1').text, '架空のキャスト一覧（長い見出し）');
});

test('値は Excel と同じ形に見える（共有の文字・ふりがなを除く・リッチな文字・円・桁区切り・パーセント・TRUE・誤り）', () => {
  const sheet = readXlsxSheet(openXlsxBook(BOOK()), 0);
  const text = (ref) => cellByRef(sheet, ref)?.text;
  assert.equal(text('A1'), '予算書　架空の坂道（仮）');
  assert.equal(text('A3'), '撮影費', 'ふりがな（rPh）は出さない');
  assert.equal(text('A4'), '出演費');
  assert.equal(text('A6'), '小計', 'リッチな文字はつなげる');
  assert.equal(text('B3'), '¥1,200,000');
  assert.equal(text('B4'), '1,800,000円');
  assert.equal(text('B6'), '3,000,000', '式のセルは保存された計算結果を出す');
  assert.equal(text('B8'), '12.5%');
  assert.equal(text('D11'), '-5,000', '負の数の [Red] は色を付けず、区画の文字で出す');
  assert.equal(text('A11'), 'TRUE');
  assert.equal(text('B11'), '#DIV/0!');
  assert.equal(alignOf(cellByRef(sheet, 'B3')), 'right', '数は右寄せ');
  assert.equal(alignOf(cellByRef(sheet, 'A3')), 'left', '文字は左寄せ');
  assert.equal(alignOf(cellByRef(sheet, 'A11')), 'center', 'TRUE は中央');
  assert.equal(alignOf(cellByRef(sheet, 'B12')), 'center', '書式の寄せが先');
  assert.equal(cellByRef(sheet, 'A12').wrap, true);
});

test('式は計算せず、選ぶと式が見える。結果が保存されていない式は空で、共有の式の子は式を作り直さず「式あり」', () => {
  const sheet = readXlsxSheet(openXlsxBook(BOOK()), 0);
  const at = (ref) => { const m = ref.match(/^([A-Z]+)(\d+)$/); return {r: Number(m[2]) - 1, c: m[1].charCodeAt(0) - 65}; };
  assert.deepEqual(formulaBar(sheet, at('B6')), {ref: 'B6', value: '=SUM(B3:B4)', note: false});
  assert.deepEqual(formulaBar(sheet, at('B7')), {ref: 'B7', value: '=B6*0.1', note: false});
  assert.equal(cellByRef(sheet, 'B7').text, '', '計算結果が無ければ空（計算しない）');
  assert.deepEqual(formulaBar(sheet, at('D3')), {ref: 'D3', value: '=B3*2', note: false}, '共有の式の親は式が見える');
  const child = formulaBar(sheet, at('D4'));
  assert.equal(child.note, true);
  assert.match(child.value, /^式あり（D3 /, '子は元の番地だけを示す');
  assert.doesNotMatch(child.value, /=/, '作り直した式（=B4*2 など）を出さない');
  assert.equal(cellByRef(sheet, 'D4').text, '3,600,000');
  assert.equal(formulaBar(sheet, at('D6')).value, '=IFS(B3>0,"_xlfn.x",TRUE,0)', '_xlfn. は外し、文字列の中は残す');
  assert.equal(formulaBar(sheet, at('B3')).value, '1200000', '式の無いセルは保存された値');
  assert.equal(formulaBar(sheet, at('B8')).value, '12.5%');
  assert.equal(copyText(sheet, at('B3')), '¥1,200,000', 'コピーは表示の文字');
});

test('日付は書式どおり（組み込みの 14 は yyyy/m/d）。和暦など当てない書式と、存在しない日付は保存された値のまま', () => {
  const sheet = readXlsxSheet(openXlsxBook(BOOK()), 1);
  const text = (ref) => cellByRef(sheet, ref)?.text;
  assert.equal(text('A1'), '2026/10/28');
  assert.equal(text('B1'), '2026/10/28');
  assert.equal(text('C1'), '10月28日');
  assert.equal(text('A2'), '2026年10月28日');
  assert.equal(text('B2'), '2026-10-28');
  assert.equal(text('C2'), '46323', '和暦は推測で作らず、保存された値');
  assert.equal(text('A3'), '12:00');
  assert.equal(text('B3'), '60', '1900年2月29日（Excel にしか無い日）は値のまま');
  assert.equal(text('C3'), '2026/10/28');
  assert.equal(text('C4'), '0.3', '標準の書式は2進の誤差を出さない');
  assert.equal(formulaBar(sheet, {r: 2, c: 2}).value, '2026/10/28 18:00:00', '数式の欄は日付と時刻');
  assert.equal(formulaBar(sheet, {r: 0, c: 0}).value, '2026/10/28');
  assert.equal(cellByRef(sheet, 'A4').bold, false, '<b val="0"/> は太字でない');
  assert.equal(cellByRef(sheet, 'B4').fill, true, '網（gray125）も塗りあり');
});

test('1904 日付形式のブックも拒まず、同じ日付に見える', () => {
  const bytes = buildXlsx({sheets: [{name: 'a', xml: '<sheetData><row r="1"><c r="A1" s="5"><v>44861</v></c><c r="B1" s="5"><v>0</v></c></row></sheetData>'}], workbookPr: '<workbookPr date1904="1"/>'});
  const sheet = readXlsxSheet(openXlsxBook(bytes), 0);
  assert.equal(cellByRef(sheet, 'A1').text, '2026/10/28');
  assert.equal(cellByRef(sheet, 'B1').text, '1904/1/1');
  assert.throws(() => decodeXlsx(bytes), /1904/, '取り込み（decodeXlsx）は今までどおり 1904 形式を断る');
});

test('太字・太い罫線（medium・thick・double）・細い罫線・塗りあり。罫線は隣のセルの側に書かれていても出る', () => {
  const sheet = readXlsxSheet(openXlsxBook(BOOK()), 0);
  assert.equal(cellByRef(sheet, 'A1').bold, true);
  assert.equal(cellByRef(sheet, 'A9').fill, true);
  assert.equal(cellByRef(sheet, 'A3').fill, false);
  assert.deepEqual(cellByRef(sheet, 'B2').border, {top: 0, right: 0, bottom: 2, left: 0}, 'medium は太い');
  assert.equal(cellByRef(sheet, 'B9').border.bottom, 2, 'double は太い');
  assert.equal(cellByRef(sheet, 'B10').border.bottom, 1, 'thin は細い');
  assert.equal(cellByRef(sheet, 'D11').border.bottom, 1, 'hair も細い');
  const layout = sheetLayout(sheet);
  const cells = windowCells(layout, sheet, {i1: 0, i2: layout.rows.length - 1, j1: 0, j2: layout.cols.length - 1});
  const drawn = (ref) => cells.find((x) => `${String.fromCharCode(65 + x.c)}${x.r + 1}` === ref);
  assert.equal(drawn('B2').bottom, 2);
  assert.equal(drawn('A9').bottom, 2, 'A10 の上の太い罫線は、A9 の下の線として描く');
  assert.equal(drawn('A3').bottom, 0, '罫線の無いところは升目だけ');
});

test('列幅・行の高さ・結合・隠れた行と列が表の形に出る', () => {
  const sheet = readXlsxSheet(openXlsxBook(BOOK()), 0);
  assert.deepEqual(sheet.hidden, {rows: 1, cols: 1});
  const layout = sheetLayout(sheet);
  assert.ok(!layout.rows.includes(4), '隠れた5行目は出さない');
  assert.ok(!layout.cols.includes(2), '隠れた C 列は出さない');
  const width = (c) => layout.lefts[layout.colPos[c] + 1] - layout.lefts[layout.colPos[c]];
  assert.equal(width(1), columnWidthPx(22));
  assert.equal(width(3), columnWidthPx(16));
  assert.ok(width(1) > width(3) && width(3) > width(0), '列幅は原本の大きさの順');
  assert.equal(layout.tops[1] - layout.tops[0], rowHeightPx(33), '1行目は 33pt の高さ');
  const cells = windowCells(layout, sheet, {i1: 0, i2: layout.rows.length - 1, j1: 0, j2: layout.cols.length - 1});
  const title = cells.find((x) => x.r === 0 && x.c === 0);
  assert.equal(title.merged, true);
  assert.equal(title.w, width(0) + width(1) + width(3), 'A1:D1 の結合は、隠れた C を除いた幅');
  assert.equal(cells.filter((x) => x.r === 0).length, 1, '結合に覆われたセルは描かない');
  const merged = cells.find((x) => x.r === 12 && x.c === 1);
  assert.equal(merged.h, layout.tops[layout.rowPos[13] + 1] - layout.tops[layout.rowPos[12]], 'B13:D14 は2行の高さ');
  assert.equal(merged.cell.text, '結合した欄');
  assert.equal(cells.some((x) => x.r === 13 && x.c === 3), false);
  // はみ出す文字: 右が空ならはみ出し、右に文字があればはみ出さない
  const cast = readXlsxSheet(openXlsxBook(BOOK()), 2);
  const castLayout = sheetLayout(cast);
  const castCells = windowCells(castLayout, cast, {i1: 0, i2: 1, j1: 0, j2: 2});
  assert.equal(castCells.find((x) => x.r === 0 && x.c === 0).spill, columnWidthPx(8.43), 'A1 は空いた B1 へはみ出す');
  assert.equal(castCells.find((x) => x.r === 1 && x.c === 0).spill, 0);
});

test('選んだセルは矢印で動き、隠れた行・列を飛ばし、結合を1つのセルとして扱い、端で止まる。最初は原本で選んでいたセル', () => {
  const sheet = readXlsxSheet(openXlsxBook(BOOK()), 0);
  const layout = sheetLayout(sheet);
  assert.deepEqual(initialSelection(layout, sheet), {r: 5, c: 1}, '原本が選んでいた B6');
  assert.deepEqual(moveSelection(layout, {r: 3, c: 1}, {dr: 1}), {r: 5, c: 1}, 'B4 の下は（隠れた5行目を飛ばして）B6');
  assert.deepEqual(moveSelection(layout, {r: 5, c: 1}, {dc: 1}), {r: 5, c: 3}, 'B6 の右は（隠れた C を飛ばして）D6');
  assert.deepEqual(moveSelection(layout, {r: 1, c: 0}, {dr: -1}), {r: 0, c: 0}, 'A2 の上は結合 A1:D1');
  assert.deepEqual(moveSelection(layout, {r: 0, c: 0}, {dr: 1}), {r: 1, c: 0});
  assert.deepEqual(moveSelection(layout, {r: 11, c: 3}, {dr: 1}), {r: 12, c: 1}, 'D12 の下は結合 B13:D14 の左上');
  assert.deepEqual(moveSelection(layout, {r: 12, c: 1}, {dr: 1}), {r: 12, c: 1}, '最後の行で止まる');
  assert.deepEqual(moveSelection(layout, {r: 0, c: 0}, {dc: -1}), {r: 0, c: 0}, '左端で止まる');
  const rect = cellRect(layout, 12, 1);
  assert.equal(rect.h, layout.tops[layout.rowPos[13] + 1] - layout.tops[layout.rowPos[12]], '結合を選ぶと枠は結合全体');
});

test('上限: 1シート 20,000行×300列までを描き、超えた値があれば切ったことを返す。値の無い先の行だけなら切ったとは言わない', () => {
  const {maxRows, maxCols} = XLSX_VIEW_LIMITS;
  assert.deepEqual([maxRows, maxCols], [20000, 300]);
  const rows = [];
  for (let r = 1; r <= maxRows + 1; r += 1) rows.push(`<row r="${r}"><c r="A${r}"><v>${r}</v></c></row>`);
  const big = buildXlsx({sheets: [{name: '大', xml: `<sheetData>${rows.join('')}</sheetData>`}, {name: '広', xml: '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="KN1"><v>300</v></c><c r="KO1"><v>301</v></c></row></sheetData>'},
    {name: '書式だけ', xml: `<sheetData>${rows.slice(0, 10).join('')}<row r="25000" ht="20" customHeight="1"/></sheetData>`}]});
  const book = openXlsxBook(big);
  const tall = readXlsxSheet(book, 0);
  assert.equal(tall.rowCount, maxRows);
  assert.equal(cellByRef(tall, 'A20000').text, '20000');
  assert.equal(cellByRef(tall, 'A20001'), null);
  assert.deepEqual(tall.truncated, {rows: true, cols: false});
  const wide = readXlsxSheet(book, 1);
  assert.equal(wide.colCount, maxCols, '300列目（KN）までを描く');
  assert.equal(cellByRef(wide, 'KN1').text, '300');
  assert.equal(cellByRef(wide, 'KO1'), null);
  assert.deepEqual(wide.truncated, {rows: false, cols: true});
  assert.deepEqual(readXlsxSheet(book, 2).truncated, {rows: false, cols: false});
  // 20,000行でも、描くのは見えている範囲だけ
  const layout = sheetLayout(tall);
  const range = windowRange(layout, {top: 300000, left: 0, width: 800, height: 600});
  const cells = windowCells(layout, tall, range);
  assert.ok(cells.length > 0 && cells.length < 200, `見えている範囲だけ（${cells.length}）`);
  assert.ok(cells.every((x) => x.y + x.h >= 300000 - 400 && x.y <= 300600 + 400));
  assert.ok(cells.some((x) => x.cell?.text === String(x.r + 1)), '見えている行の値が読める');
});

test('20,000行×300列の内側の端（KN20000）の値と式が読める。外（20,001行目・301列目）に値か式があれば切ったことを返し、外のセルは読まない', () => {
  const edge = '<row r="1"><c r="A1"><v>1</v></c></row><row r="20000"><c r="KN20000" s="2"><f>SUM(A1:A1)*1000</f><v>1000</v></c></row>';
  const book = openXlsxBook(buildXlsx({sheets: [
    {name: '端', xml: `<sheetData>${edge}</sheetData>`},
    {name: '下の外', xml: `<sheetData>${edge}<row r="20001"><c r="A20001"><f>A1*2</f></c></row></sheetData>`},
    {name: '右の外', xml: '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="KO1" t="inlineStr"><is><t>外</t></is></c></row><row r="20000"><c r="KN20000"><v>9</v></c></row></sheetData>'},
  ]}));
  const sheet = readXlsxSheet(book, 0);
  assert.equal(sheet.rowCount, 20000);
  assert.equal(sheet.colCount, 300);
  assert.deepEqual(sheet.truncated, {rows: false, cols: false});
  assert.equal(cellByRef(sheet, 'KN20000').text, '1,000');
  assert.deepEqual(formulaBar(sheet, {r: 19999, c: 299}), {ref: 'KN20000', value: '=SUM(A1:A1)*1000', note: false});
  // 表の右下の端まで動かしても、そのセルが描ける
  const layout = sheetLayout(sheet);
  const range = windowRange(layout, {top: layout.height - 600, left: layout.width - 800, width: 800, height: 600});
  const corner = windowCells(layout, sheet, range).find((x) => x.r === 19999 && x.c === 299);
  assert.equal(corner?.cell?.text, '1,000');
  const below = readXlsxSheet(book, 1);
  assert.deepEqual(below.truncated, {rows: true, cols: false}, '外の行は式だけでも切ったことになる');
  assert.equal(below.rowCount, 20000);
  assert.equal(cellByRef(below, 'A20001'), null);
  const right = readXlsxSheet(book, 2);
  assert.deepEqual(right.truncated, {rows: false, cols: true});
  assert.equal(right.colCount, 300);
  assert.equal(cellByRef(right, 'KO1'), null);
  assert.equal(cellByRef(right, 'KN20000').text, '9');
});

test('解いた行は上限の数まで持ち、捨てた行を読み直しても同じ値になる', () => {
  const rows = Array.from({length: 6}, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>架空の行${i + 1}</t></is></c><c r="B${i + 1}" s="3"><v>${(i + 1) * 1000}</v></c></row>`).join('');
  const book = openXlsxBook(buildXlsx({sheets: [{name: 'a', xml: `<sheetData>${rows}</sheetData>`}]}), {...XLSX_VIEW_LIMITS, cacheRows: 2});
  const sheet = readXlsxSheet(book, 0);
  const first = cellByRef(sheet, 'B1');
  assert.equal(first.text, '¥1,000');
  assert.equal(cellByRef(sheet, 'B1'), first, '持っている行は解き直さない');
  for (let r = 2; r <= 6; r += 1) assert.equal(cellByRef(sheet, `A${r}`).text, `架空の行${r}`);
  const again = cellByRef(sheet, 'B1');
  assert.notEqual(again, first, '1行目は捨てられて、解き直した');
  assert.equal(again.text, '¥1,000');
  assert.equal(again.input, '1000');
  assert.equal(cellByRef(sheet, 'A1').text, '架空の行1');
  assert.equal(cellByRef(sheet, 'A6').text, '架空の行6');
});

test('共有の式の子は、親の行を一度も読まずに読んでも元の番地が出る', () => {
  const sheet = readXlsxSheet(openXlsxBook(BOOK(), {...XLSX_VIEW_LIMITS, cacheRows: 1}), 0);
  assert.deepEqual(formulaBar(sheet, {r: 3, c: 3}), {ref: 'D4', value: '式あり（D3 の式を写したもの）', note: true});
  assert.equal(cellByRef(sheet, 'D4').sharedFrom, 'D3');
  // 親と子が遠く離れていても
  const rows = ['<row r="2"><c r="B2"><f t="shared" ref="B2:B19000" si="7">A2*3</f><v>0</v></c></row>'];
  for (let r = 3; r <= 19000; r += 1) rows.push(`<row r="${r}"><c r="A${r}"><v>${r}</v></c><c r="B${r}"><f t="shared" si="7"/><v>${r * 3}</v></c></row>`);
  const far = readXlsxSheet(openXlsxBook(buildXlsx({sheets: [{name: 'a', xml: `<sheetData>${rows.join('')}</sheetData>`}]})), 0);
  assert.equal(formulaBar(far, {r: 18999, c: 1}).value, '式あり（B2 の式を写したもの）');
  assert.equal(cellByRef(far, 'B19000').text, '57000');
  assert.equal(formulaBar(far, {r: 1, c: 1}).value, '=A2*3');
});

test('行の番号（r）の無い行・番地の無いセル・飛んだ行（空の行）・接頭辞つきのタグも、Excel と同じ番地に置く', () => {
  const book = openXlsxBook(buildXlsx({sheets: [{name: 'a', xml: `<sheetData>
 <row><c><v>1</v></c><c t="inlineStr"><is><t>二</t></is></c></row>
 <row><c r="C2"><v>3</v></c><c><f t="shared" ref="D2:D6" si="0">C2*2</f><v>6</v></c></row>
 <row r="5"><c r="A5"><v>5</v></c><c r="D5"><f t="shared" si="0"/><v>10</v></c></row>
 <row><c><v>6</v></c><c r="E6" s="1"/></row>
</sheetData>`}, {name: 'b', xml: `<x:sheetData xmlns:x="${NS}"><x:row r="2"><x:c r="B2" t="inlineStr"><x:is><x:t>架空</x:t></x:is></x:c><x:c r="C2"><x:v>7</x:v></x:c></x:row></x:sheetData>`}]}));
  const sheet = readXlsxSheet(book, 0);
  const text = (ref) => cellByRef(sheet, ref)?.text ?? null;
  assert.deepEqual(['A1', 'B1', 'C2', 'D2', 'A5', 'D5', 'A6'].map(text), ['1', '二', '3', '6', '5', '10', '6']);
  assert.equal(text('A3'), null, '3行目・4行目は空');
  assert.equal(text('E6'), null, '書式だけの空のセル');
  assert.equal(formulaBar(sheet, {r: 1, c: 3}).value, '=C2*2', '番地の無いセルの共有の式の親');
  assert.equal(formulaBar(sheet, {r: 4, c: 3}).value, '式あり（D2 の式を写したもの）');
  assert.equal(sheet.rowCount, 6);
  assert.equal(sheet.colCount, 4, '書式だけの E6 では伸ばさない');
  const prefixed = readXlsxSheet(book, 1);
  assert.equal(cellByRef(prefixed, 'B2').text, '架空');
  assert.equal(cellByRef(prefixed, 'C2').text, '7');
  assert.deepEqual([prefixed.rowCount, prefixed.colCount], [2, 3]);
});

test('行と列の数は、値・式・塗り・罫線のあるセルと結合の最後まで（書式だけの空のセルでは伸ばさない。上限の外の書式だけのセルは切ったと言わない）', () => {
  const book = openXlsxBook(buildXlsx({sheets: [
    {name: '書式だけ', xml: '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="Z1" s="1"/></row><row r="30" s="1" customFormat="1"><c r="B30" s="1"/></row></sheetData>'},
    {name: '塗りと罫線', xml: '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="F1" s="12"/><c r="H1" s="1"/></row><row r="4"><c r="C4" s="15"/></row></sheetData>'},
    {name: '外は書式だけ', xml: '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="KO1" s="12"/></row></sheetData>'},
    {name: '結合', xml: '<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="B2:C3"/></mergeCells>'},
  ]}));
  const size = (i) => { const s = readXlsxSheet(book, i); return [s.rowCount, s.colCount, s.truncated.rows, s.truncated.cols]; };
  assert.deepEqual(size(0), [1, 1, false, false]);
  assert.deepEqual(size(1), [4, 6, false, false], '塗りの F1 と罫線の C4 まで');
  assert.deepEqual(size(2), [1, 1, false, false]);
  assert.deepEqual(size(3), [3, 3, false, false]);
});

test('下調べは行の区切りで少しずつ文字にする。区切りの大きさを変えても（日本語の文字・区切りより長い行があっても）同じセルになる', () => {
  const rows = [];
  for (let r = 1; r <= 40; r += 1) {
    const long = r % 7 === 0 ? '長'.repeat(200) : '';
    const shared = r === 13 ? '<c r="C13"><f t="shared" ref="C13:C40" si="1">B13*2</f><v>0</v></c>' : r > 13 ? `<c r="C${r}"><f t="shared" si="1"/><v>${r}</v></c>` : '';
    rows.push(`<row r="${r}"${r % 5 === 0 ? ' ht="30" customHeight="1"' : ''}><c r="A${r}" t="inlineStr"><is><t>架空の撮影費${r}${long}</t></is></c><c r="B${r}" s="3"><v>${r * 1234}</v></c>${shared}</row>`);
  }
  const bytes = buildXlsx({sheets: [{name: 'a', xml: `<sheetData>\n${rows.join('\n')}\n</sheetData>`}]});
  const dump = (limits) => {
    const sheet = readXlsxSheet(openXlsxBook(bytes, limits), 0);
    const cells = [];
    for (let r = 0; r < sheet.rowCount; r += 1) for (let c = 0; c < sheet.colCount; c += 1) { const x = cellAt(sheet, r, c); if (x) cells.push([r, c, x.text, x.input]); }
    return {rowCount: sheet.rowCount, colCount: sheet.colCount, heights: [...sheet.rowHeights], cells};
  };
  const whole = dump(XLSX_VIEW_LIMITS);
  assert.equal(whole.cells.length, 40 * 2 + 28);
  assert.equal(whole.cells.find(([r, c]) => r === 39 && c === 2)[3], '式あり（C13 の式を写したもの）');
  assert.equal(whole.cells.find(([r, c]) => r === 13 && c === 0)[2], `架空の撮影費14${'長'.repeat(200)}`);
  for (const scanBytes of [64, 100, 333]) assert.deepEqual(dump({...XLSX_VIEW_LIMITS, scanBytes}), whole, `区切り ${scanBytes} バイト`);
});

test('守り: 50MB を超えるファイル・展開して読むファイルが大きすぎるもの・壊れたファイルは描かない。展開しない図・画像は大きくても数えない', () => {
  assert.equal(XLSX_VIEW_LIMITS.maxBytes, 50 * 1024 * 1024);
  failsWith(() => openXlsxBook(new Uint8Array(XLSX_VIEW_LIMITS.maxBytes + 1)), 'size');
  // 共有の文字（64MB まで）が展開すると 70MB
  const bomb = buildXlsx({sheets: [{name: 'a', xml: '<sheetData/>'}], extra: {'xl/sharedStrings.xml': [new Uint8Array(70 * 1024 * 1024), {level: 1}]}});
  assert.ok(bomb.length < XLSX_VIEW_LIMITS.maxBytes);
  failsWith(() => openXlsxBook(bomb), 'unzipped');
  // 小さい上限を渡して: シートの XML は選んだときに断り、ほかのシートは読める。共有の文字・書式は開くときに断る
  const two = buildXlsx({sheets: [{name: '大', xml: `<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${'架空'.repeat(200)}</t></is></c></row></sheetData>`}, {name: '小', xml: '<sheetData/>'}]});
  const book = openXlsxBook(two, {...XLSX_VIEW_LIMITS, maxSheetXml: 600});
  failsWith(() => readXlsxSheet(book, 0), 'unzipped');
  assert.equal(readXlsxSheet(book, 1).rowCount, 0);
  failsWith(() => openXlsxBook(two, {...XLSX_VIEW_LIMITS, maxPartXml: 200}), 'unzipped');
  // 図・画像は展開しないので、60MB の画像があっても開ける
  const image = buildXlsx({sheets: [{name: 'a', xml: '<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>'}], extra: {'xl/media/image1.png': [new Uint8Array(60 * 1024 * 1024), {level: 1}]}});
  assert.equal(cellByRef(readXlsxSheet(openXlsxBook(image), 0), 'A1').text, '1');
  failsWith(() => openXlsxBook(strToU8('PK\u0003\u0004 架空の壊れた表')), 'broken');
  failsWith(() => openXlsxBook(zipSync({'a.txt': strToU8('x')})), 'broken');
});

test('守り: DOCTYPE・ENTITY を含む XML・外部への参照・.. を含むパスは読まない。ほかのシートは読める', () => {
  failsWith(() => openXlsxBook(buildXlsx({sheets: [{name: 'a', xml: '<sheetData/>'}], workbookHead: '<!DOCTYPE workbook [<!ENTITY x SYSTEM "file:///etc/passwd">]>'})), 'doctype');
  const book = openXlsxBook(buildXlsx({sheets: [
    {name: '外', xml: '', target: 'https://example.invalid/sheet.xml', external: true},
    {name: '上', xml: '', target: '../../secret.xml'},
    {name: '定義', xml: '<!DOCTYPE x [<!ENTITY a "b">]><sheetData/>'},
    {name: 'ふつう', xml: '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>読める</t></is></c></row></sheetData>'},
  ]}));
  failsWith(() => readXlsxSheet(book, 0), 'external');
  failsWith(() => readXlsxSheet(book, 1), 'path');
  failsWith(() => readXlsxSheet(book, 2), 'doctype');
  assert.equal(cellByRef(readXlsxSheet(book, 3), 'A1').text, '読める', 'シートは選んだときに解くので、ほかのシートの不備に引きずられない');
});

test('数の書式: 当てられる形と、当てない形（指数・分数・条件・電話番号の形）', () => {
  assert.equal(formatNumber(1234.5, '#,##0.00'), '1,234.50');
  assert.equal(formatNumber(1234567, '#,##0,'), '1,235', '末尾の , は千で割る');
  assert.equal(formatNumber(1.005, '0.00'), '1.01', '四捨五入は10進で');
  assert.equal(formatNumber(-1200, '"¥"#,##0'), '-¥1,200');
  assert.equal(formatNumber(46323, 'yyyy/mm/dd(aaa)'), '2026/10/28(水)');
  assert.equal(formatNumber(1.5, '[h]:mm'), '36:00');
  assert.equal(formatNumber(0, '_ * #,##0_ ;_ * \\-#,##0_ ;_ * "-"_ ;_ @_ ').trim(), '-', '会計の書式の 0 は「-」');
  for (const code of ['0.00E+00', '# ?/?', '[>100]0', '000-0000', '[DBNum1]0']) assert.equal(formatNumber(12, code), null, code);
});
