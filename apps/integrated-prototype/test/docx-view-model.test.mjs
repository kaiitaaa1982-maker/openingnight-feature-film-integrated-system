// 見る画面の Word の読み（src/source-documents/docx-view-model.mjs）と描く側（DocxView.jsx）。
// 期待は会社ルートの plans/2026-11-22-source-viewer.md の手順6: 架空の docx（見出し・表・画像）が紙面に近い形で出る。
// 読んだ結果は素の値の木で、原本の文字はただの文字。押せる先（ハイパーリンクの先）を持たず、URL は data:image の画像だけ。
// 外を指す画像・SVG・EMF は枠だけ、altChunk・OLE・マクロは読まない。上限を超えたら切って印を立て、壊れた入力は決まった code で断る。
// docx は試験の中で XML を手書きして fflate の zipSync で組み立てる。文字・名前はすべて架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {zipSync, strToU8} from 'fflate';
import {DOCX_VIEW_LIMITS, DocxViewError, openDocx, omittedLine, formatListNumber} from '../src/source-documents/docx-view-model.mjs';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS = [
  `xmlns:w="${W}"`, `xmlns:r="${R}"`,
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:v="urn:schemas-microsoft-com:vml"', 'xmlns:o="urn:schemas-microsoft-com:office:office"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
].join(' ');
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const A4 = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1200" w:bottom="1440" w:left="1500" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>';
// 8 バイトの PNG の頭（描くのはブラウザで、ここでは種類を頭で見るだけ）
const PNG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4, 5, 6, 7, 8]);
const SVG = strToU8('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const EMF = new Uint8Array([1, 0, 0, 0, 0x6C, 0, 0, 0, 9, 9, 9, 9]);

const relType = (type) => `${R}/${type}`;
// body: <w:body> の中身。rels: [{id, type, target, external}]。files: そのほかのファイル（道 → 中身）
function buildDocx({body, sect = A4, styles = '', numbering = null, rels = [], files = {}, settings = null, mainHead = ''}) {
  const allRels = [{id: 'rSty', type: 'styles', target: 'styles.xml'}, ...rels];
  if (numbering) allRels.push({id: 'rNum', type: 'numbering', target: 'numbering.xml'});
  if (settings) allRels.push({id: 'rSet', type: 'settings', target: 'settings.xml'});
  const out = {
    '[Content_Types].xml': strToU8(`${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`),
    '_rels/.rels': strToU8(`${head}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${relType('officeDocument')}" Target="word/document.xml"/></Relationships>`),
    'word/_rels/document.xml.rels': strToU8(`${head}<Relationships xmlns="${PKG}">${allRels.map((rel) =>
      `<Relationship Id="${rel.id}" Type="${relType(rel.type)}" Target="${rel.target}"${rel.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`),
    'word/document.xml': strToU8(`${head}${mainHead}<w:document ${NS}><w:body>${body}${sect}</w:body></w:document>`),
    'word/styles.xml': strToU8(`${head}<w:styles ${NS}>${styles}</w:styles>`),
    ...files,
  };
  if (numbering) out['word/numbering.xml'] = strToU8(`${head}<w:numbering ${NS}>${numbering}</w:numbering>`);
  if (settings) out['word/settings.xml'] = strToU8(`${head}<w:settings ${NS}>${settings}</w:settings>`);
  return zipSync(out);
}
const p = (inner, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`;
const r = (text, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const textOf = (block) => (block.items || []).map((item) => item.t === 'text' ? item.text : item.t === 'ruby' ? item.items.map((x) => x.text).join('') : '').join('');
const paragraphs = (doc) => doc.blocks.filter((b) => b.type === 'p');
// 木を全部たどって、文字列を集める（キーも）
function allStrings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) allStrings(v, out);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.push(k); allStrings(v, out); }
  return out;
}
const codeOf = (fn) => { try { fn(); } catch (error) { return error instanceof DocxViewError ? error.code : `other: ${error.message}`; } return null; };

const STYLES = `
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Century" w:eastAsia="ＭＳ 明朝"/><w:sz w:val="21"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/><w:pPr><w:jc w:val="both"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:basedOn w:val="a"/><w:pPr><w:outlineLvl w:val="0"/><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:rFonts w:eastAsia="ＭＳ ゴシック"/><w:b/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Midashi2"><w:name w:val="見出し 2"/><w:basedOn w:val="a"/><w:rPr><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Base"><w:name w:val="架空の元"/><w:basedOn w:val="a"/><w:pPr><w:ind w:left="420"/></w:pPr><w:rPr><w:i/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Child"><w:name w:val="架空の子"/><w:basedOn w:val="Base"/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Strong"><w:name w:val="架空の強調"/><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>
 <w:top w:val="single" w:sz="4" w:color="auto"/><w:left w:val="single" w:sz="4" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:color="auto"/><w:right w:val="single" w:sz="4" w:color="auto"/>
 <w:insideH w:val="single" w:sz="4" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:color="auto"/></w:tblBorders></w:tblPr></w:style>`;

test('見出し・本文・太字や下線・寄せ・字下げがモデルに出て、スタイルの basedOn の連なりが重なる', () => {
  const doc = openDocx(buildDocx({styles: STYLES, body: [
    p(r('架空の申請書'), '<w:pStyle w:val="1"/>'),
    p(r('架空の小見出し'), '<w:pStyle w:val="Midashi2"/>'),
    p(r('本文の') + r('太字', '<w:b/>') + r('と') + r('下線', '<w:u w:val="single"/>') + r('と') + r('二重線', '<w:dstrike/>') + r('上付き', '<w:vertAlign w:val="superscript"/>')),
    p(r('右に寄せる'), '<w:jc w:val="right"/>'),
    p(r('均等に割り付ける'), '<w:jc w:val="distribute"/>'),
    p(r('字下げ'), '<w:ind w:left="840" w:right="420" w:hanging="210"/>'),
    p(r('一字下げ'), '<w:ind w:firstLineChars="100" w:firstLine="210"/>'),
    p(r('子のスタイル'), '<w:pStyle w:val="Child"/>'),
    p(r('文字のスタイル', '<w:rStyle w:val="Strong"/>')),
  ].join('')}));
  const [h1, h2, body, right, distribute, indent, first, child, strong] = paragraphs(doc);
  assert.equal(h1.level, 1, 'outlineLvl 0 は h1');
  assert.equal(textOf(h1), '架空の申請書');
  assert.equal(h1.items[0].f.b, true, '見出しのスタイルの太字');
  assert.equal(h1.items[0].f.size, 32 * 2 / 3, '16pt は約 21.3px（半ポイント ×2/3）');
  assert.equal(h1.items[0].f.serif, false, '見出しの東アジアのフォントはゴシック');
  assert.equal(h1.before, 16, '前の間隔 240twip = 16px');
  assert.equal(h1.after, 8);
  assert.equal(h2.level, 2, 'outlineLvl の無いスタイルは名前（見出し 2）で h2');
  assert.equal(body.level, 0);
  assert.equal(body.align, 'justify', '既定の段落スタイル（Normal）の両端揃え');
  const fmt = Object.fromEntries(body.items.map((item) => [item.text, item.f]));
  assert.equal(fmt['本文の'].serif, true, '既定のフォントは明朝 → serif');
  assert.equal(fmt['本文の'].size, 14, '10.5pt = 14px');
  assert.equal(fmt['太字'].b, true);
  assert.equal(fmt['下線'].u, 1);
  assert.equal(fmt['二重線'].s, 2);
  assert.equal(fmt['上付き'].va, 'sup');
  assert.equal(fmt['本文の'].b, false);
  assert.equal(right.align, 'right');
  assert.equal(distribute.align, 'distribute');
  assert.deepEqual([indent.left, indent.right, indent.indent], [56, 28, -14], '左 840・右 420・ぶら下げ 210（twip ÷15）');
  assert.equal(first.indent, 14, 'firstLineChars 100 は1字（14px）');
  assert.equal(child.align, 'center', '子のスタイルの寄せ');
  assert.equal(child.left, 28, '元のスタイルの字下げを受け継ぐ');
  assert.equal(child.items[0].f.i, true, '元のスタイルの斜体');
  assert.equal(child.items[0].f.u, 1, '子のスタイルの下線');
  assert.equal(child.items[0].f.size, 16, '元のスタイルの 12pt');
  assert.equal(strong.items[0].f.b, true, '文字のスタイル（rStyle）の太字');
  assert.deepEqual(doc.page, {width: 11906 / 15, height: 16838 / 15, margin: {top: 96, right: 80, bottom: 96, left: 100}});
});

const NUMBERING = `
<w:abstractNum w:abstractNumId="0">
 <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="420" w:hanging="420"/></w:pPr></w:lvl>
 <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="(%2)"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="840" w:hanging="420"/></w:pPr></w:lvl>
</w:abstractNum>
<w:abstractNum w:abstractNumId="1">
 <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val=""/><w:lvlJc w:val="left"/><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr></w:lvl>
 <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="l"/><w:rPr><w:rFonts w:ascii="Wingdings" w:hAnsi="Wingdings"/></w:rPr></w:lvl>
</w:abstractNum>
<w:abstractNum w:abstractNumId="2">
 <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimalEnclosedCircle"/><w:lvlText w:val="%1"/><w:suff w:val="space"/></w:lvl>
 <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="aiueoFullWidth"/><w:lvlText w:val="%1-%2"/></w:lvl>
</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
<w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num>
<w:num w:numId="4"><w:abstractNumId w:val="2"/></w:num>`;
const li = (text, numId, ilvl = 0) => p(r(text), `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`);

test('番号つき（2段・上の段が進むと下の段は振り直す）と箇条書きの札が正しい', () => {
  const doc = openDocx(buildDocx({styles: STYLES, numbering: NUMBERING, body: [
    li('一つめ', 1), li('下の一', 1, 1), li('下の二', 1, 1), li('二つめ', 1), li('下の一（振り直し）', 1, 1),
    p(r('番号の無い段落')), li('三つめ', 1),
    li('点', 2), li('黒丸', 2, 1),
    li('五から', 3), li('六', 3),
    li('丸数字', 4), li('子', 4, 1), li('丸数字2', 4),
  ].join('')}));
  const marks = paragraphs(doc).map((b) => b.marker?.text ?? null);
  assert.deepEqual(marks, ['1.', '(a)', '(b)', '2.', '(a)', null, '3.', '•', '●', '5.', '6.', '①', '①-ア', '②']);
  const first = paragraphs(doc)[0];
  assert.equal(first.left, 28, '段の字下げ（左 420）');
  assert.equal(first.indent, -28, '段のぶら下げ（420）');
  assert.equal(first.marker.width, 28, '札の幅はぶら下げの幅（タブの区切り）');
  assert.equal(paragraphs(doc)[11].marker.suff, 'space');
  assert.equal(textOf(paragraphs(doc)[0]), '一つめ', '札は文字に混ぜない');
});

test('番号の書式（漢数字・ローマ数字・いろは・全角・知らない書式は decimal）', () => {
  assert.equal(formatListNumber(3, 'japaneseCounting'), '三');
  assert.equal(formatListNumber(15, 'japaneseCounting'), '十五');
  assert.equal(formatListNumber(120, 'japaneseCounting'), '百二十');
  assert.equal(formatListNumber(14, 'upperRoman'), 'XIV');
  assert.equal(formatListNumber(4, 'lowerRoman'), 'iv');
  assert.equal(formatListNumber(27, 'lowerLetter'), 'aa', 'Word と同じく z の次は aa');
  assert.equal(formatListNumber(3, 'irohaFullWidth'), 'ハ');
  assert.equal(formatListNumber(12, 'decimalFullWidth'), '１２');
  assert.equal(formatListNumber(21, 'decimalEnclosedCircle'), '㉑');
  assert.equal(formatListNumber(7, 'ordinalTextUnknown'), '7');
});

const tc = (inner, tcPr = '') => `<w:tc>${tcPr ? `<w:tcPr>${tcPr}</w:tcPr>` : ''}${inner || p('')}</w:tc>`;

test('表: 列幅・横の結合（gridSpan）・縦の結合（vMerge → rowSpan）・罫線・塗りは灰・縦位置・行の高さ・入れ子', () => {
  const inner = `<w:tbl><w:tblPr><w:tblStyle w:val="Grid"/></w:tblPr><w:tblGrid><w:gridCol w:w="900"/><w:gridCol w:w="900"/></w:tblGrid>
    <w:tr>${tc(p(r('入れ子の左')))}${tc(p(r('入れ子の右')))}</w:tr></w:tbl>`;
  const doc = openDocx(buildDocx({styles: STYLES, body: `<w:tbl>
    <w:tblPr><w:tblStyle w:val="Grid"/><w:jc w:val="center"/></w:tblPr>
    <w:tblGrid><w:gridCol w:w="1500"/><w:gridCol w:w="3000"/><w:gridCol w:w="4500"/></w:tblGrid>
    <w:tr><w:trPr><w:trHeight w:val="600" w:hRule="exact"/></w:trPr>
      ${tc(p(r('申請者')), '<w:vMerge w:val="restart"/><w:shd w:val="clear" w:color="auto" w:fill="D9D9D9"/><w:vAlign w:val="center"/>')}
      ${tc(p(r('住所と氏名')), '<w:gridSpan w:val="2"/><w:tcBorders><w:bottom w:val="double" w:sz="4" w:color="auto"/></w:tcBorders>')}</w:tr>
    <w:tr>${tc('', '<w:vMerge/>')}${tc(p(r('架空の町')))}${tc(p(r('架空 太郎')) + inner, '<w:tcBorders><w:right w:val="nil"/></w:tcBorders><w:tcMar><w:left w:w="0" w:type="dxa"/></w:tcMar>')}</w:tr>
    <w:tr>${tc(p(r('下')), '<w:shd w:val="clear" w:color="auto" w:fill="FFFFFF"/>')}${tc(p(r('薄い線')), '<w:tcBorders><w:top w:val="single" w:sz="4" w:color="C0C0C0"/></w:tcBorders>')}${tc(p(r('白い線')), '<w:tcBorders><w:left w:val="single" w:sz="12" w:color="FFFFFF"/></w:tcBorders>')}</w:tr>
  </w:tbl>`}));
  const table = doc.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.cols, [100, 200, 300], 'tblGrid の列幅（twip ÷15）');
  assert.equal(table.width, 600);
  assert.equal(table.fixed, true);
  assert.equal(table.align, 'center');
  const [row1, row2, row3] = table.rows;
  assert.deepEqual([row1.height, row1.exact], [40, true], '行の高さ 600twip（固定）');
  assert.deepEqual(row1.cells.map((c) => [c.span, c.rowSpan]), [[1, 2], [2, 1]], '1列目は2行の縦結合、2つめは2列の横結合');
  assert.equal(row1.cells[0].shade, true, '塗り（色は持たない）');
  assert.equal(row1.cells[0].vAlign, 'middle');
  assert.deepEqual(row1.cells[0].borders.top, {w: 1, style: 'solid', tone: 'ink'}, '表のスタイルの外枠');
  assert.deepEqual(row1.cells[1].borders.bottom, {w: 3, style: 'double', tone: 'ink'}, 'セルの二重線');
  assert.equal(row2.cells.length, 2, '縦結合の続きのセルは消える');
  assert.equal(row2.cells[1].borders.right, undefined, 'nil の罫線は引かない');
  assert.equal(row2.cells[1].pad.left, 0, 'セルの余白');
  assert.equal(row2.cells[0].pad.left, 108 / 15, '表の既定の余白');
  const nested = row2.cells[1].blocks.find((b) => b.type === 'table');
  assert.ok(nested, '入れ子の表');
  assert.equal(nested.rows[0].cells.map((c) => textOf(c.blocks[0])).join('|'), '入れ子の左|入れ子の右');
  assert.equal(row3.cells[0].shade, false, '白の塗りは塗りなし');
  assert.equal(row3.cells[1].borders.top.tone, 'rule', '薄い色の線は灰');
  assert.equal(row3.cells[2].borders.left, undefined, '白い線は引かない');
  assert.ok(!JSON.stringify(doc).includes('D9D9D9'), '色の値はモデルに残さない');
});

const drawing = (rid, cx, cy, descr = '', anchor = false, attrs = 'r:embed') => `<w:r><w:drawing><wp:${anchor ? 'anchor' : 'inline'}><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="図 1"${descr ? ` descr="${descr}"` : ''}/>
  <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip ${attrs}="${rid}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
  </wp:${anchor ? 'anchor' : 'inline'}></w:drawing></w:r>`;

test('画像: 埋め込みの png は data:image/png の URL で extent の大きさ。外を指す・SVG・EMF・中に無いものは URL を持たない枠だけ', () => {
  const doc = openDocx(buildDocx({styles: STYLES, rels: [
    {id: 'rPng', type: 'image', target: 'media/image1.png'},
    {id: 'rExt', type: 'image', target: 'https://example.invalid/tracker.png', external: true},
    {id: 'rSvg', type: 'image', target: 'media/image2.png'},
    {id: 'rEmf', type: 'image', target: 'media/image3.emf'},
    {id: 'rUp', type: 'image', target: '../outside.png'},
    {id: 'rVml', type: 'image', target: 'media/image1.png'},
  ], files: {'word/media/image1.png': PNG, 'word/media/image2.png': SVG, 'word/media/image3.emf': EMF, 'outside.png': PNG}, body: [
    p(drawing('rPng', 1905000, 952500, '架空の略図')),
    p(drawing('rExt', 952500, 952500)),
    p(drawing('rLink', 952500, 952500, '', false, 'r:link')),
    p(drawing('rSvg', 952500, 952500, '', true)),
    p(drawing('rEmf', 952500, 476250)),
    p(drawing('rUp', 952500, 952500)),
    p('<w:r><w:pict><v:shape style="width:75pt;height:30pt"><v:imagedata r:id="rVml" o:title=""/></v:shape></w:pict></w:r>'),
  ].join('')}));
  const images = paragraphs(doc).map((b) => b.items.find((item) => item.t === 'img'));
  assert.equal(images.length, 7);
  assert.match(images[0].src, /^data:image\/png;base64,/);
  assert.deepEqual([images[0].width, images[0].height, images[0].alt], [200, 100, '架空の略図'], 'EMU ÷9525 と docPr の descr');
  for (const [i, why] of [[1, '外を指す関連'], [2, 'r:link'], [3, '中身が SVG（拡張子は png）'], [4, 'EMF'], [5, '.. を含む道']]) {
    assert.equal(images[i].src, null, why);
    assert.equal(images[i].alt, '図', why);
  }
  assert.deepEqual([images[4].width, images[4].height], [100, 50], '描かない画像も同じ大きさの枠');
  assert.match(images[6].src, /^data:image\/png;base64,/, '古い形（VML）の画像');
  assert.deepEqual([images[6].width, images[6].height], [100, 40], 'VML の style の大きさ（pt）');
  assert.equal(doc.omitted.image, 5, '描かなかった画像の数');
  assert.equal(doc.stats.imagesShown, 2);
});

test('安全: 本文のタグの形の文字はただの文字。ハイパーリンクの先は押せる先として残らず、altChunk は読まない。URL は data:image だけ', () => {
  const doc = openDocx(buildDocx({styles: STYLES, rels: [
    {id: 'rLink', type: 'hyperlink', target: 'javascript:alert(1)', external: true},
    {id: 'rWeb', type: 'hyperlink', target: 'https://example.invalid/phish', external: true},
    {id: 'rAlt', type: 'aFChunk', target: 'afchunk.htm'},
    {id: 'rImg', type: 'image', target: 'media/image1.png'},
  ], files: {'word/afchunk.htm': strToU8('<html><body><script>alert(2)</script>埋め込みの文字</body></html>'), 'word/media/image1.png': PNG, 'word/vbaProject.bin': strToU8('マクロの中身')}, body: [
    p(r('&lt;script&gt;alert(1)&lt;/script&gt;') + r(' &lt;img src=x onerror=alert(1)&gt;')),
    p(`<w:hyperlink r:id="rLink">${r('架空のリンク')}</w:hyperlink><w:hyperlink r:id="rWeb" w:history="1">${r('もう一つ')}</w:hyperlink><w:hyperlink w:anchor="_Toc1">${r('文書内')}</w:hyperlink>`),
    '<w:altChunk r:id="rAlt"/>',
    p(drawing('rImg', 952500, 952500)),
  ].join('')}));
  const [first, links] = paragraphs(doc);
  assert.equal(textOf(first), '<script>alert(1)</script> <img src=x onerror=alert(1)>', '実体参照を戻した文字のまま');
  assert.equal(textOf(links), '架空のリンクもう一つ文書内');
  assert.ok(links.items.every((item) => item.f.u >= 1), 'リンクの文字は下線');
  const strings = allStrings(doc);
  for (const banned of ['javascript:alert(1)', 'https://example.invalid/phish', 'rLink', 'rWeb', '_Toc1', 'afchunk', '埋め込みの文字', 'alert(2)', 'マクロ', 'href', 'onClick']) {
    assert.ok(!strings.some((s) => s.includes(banned)), `${banned} がモデルに無い`);
  }
  const urls = strings.filter((s) => /^[a-z][a-z0-9+.-]*:/i.test(s) || s.includes('://'));
  assert.ok(urls.length >= 1);
  for (const url of urls) assert.match(url, /^data:image\/(?:png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/=]+$/, 'モデルの中の URL は data:image だけ');
  assert.equal(doc.omitted.altChunk, 1, '埋め込みの文書は数だけ');
});

test('mc:AlternateContent は片方だけ使い、同じ文字を2回出さない。変更履歴は挿入だけ出し、フィールドは結果だけ出す', () => {
  const box = (text) => `<w:txbxContent>${p(r(text))}</w:txbxContent>`;
  const doc = openDocx(buildDocx({styles: STYLES, body: [
    p(`<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:extent cx="1905000" cy="952500"/><wp:docPr id="2" name="テキスト ボックス 2"/>
      <a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:txbx>${box('枠の中の文字')}</wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice>
      <mc:Fallback><w:pict><v:shape style="width:150pt;height:75pt"><v:textbox>${box('枠の中の文字')}</v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>${r('本文')}`),
    p(`<w:r><mc:AlternateContent><mc:Choice Requires="w16se"><w16se:symEx xmlns:w16se="x" w16se:font="Segoe UI Emoji" w16se:char="2705"/></mc:Choice><mc:Fallback><w:t>済</w:t></mc:Fallback></mc:AlternateContent></w:r>`),
    p(`${r('残る')}<w:del w:id="1" w:author="架空"><w:r><w:delText>消した</w:delText></w:r></w:del><w:ins w:id="2" w:author="架空">${r('足した')}</w:ins><w:moveFrom w:id="3">${r('移す前')}</w:moveFrom>`),
    p(`${r('頁 ')}<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE \\* MERGEFORMAT </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r('3')}<w:r><w:fldChar w:fldCharType="end"/></w:r>${r(' 了')}`),
    p(`<w:fldSimple w:instr=" DATE ">${r('2030年1月1日')}</w:fldSimple>`),
    p('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>壊れたフィールド</w:instrText></w:r>'),
    p(r('次の段落は出る')),
  ].join('')}));
  const texts = doc.blocks.map((b) => b.type === 'p' ? textOf(b) : b.type === 'box' ? `[枠:${b.blocks.map(textOf).join('')}]` : b.type);
  assert.deepEqual(texts, ['本文', '[枠:枠の中の文字]', '済', '残る足した', '頁 3 了', '2030年1月1日', '', '次の段落は出る']);
  const box1 = doc.blocks[1];
  assert.deepEqual([box1.width, box1.height, box1.border], [200, 100, true], 'テキストボックスは extent の大きさの枠');
  assert.equal(JSON.stringify(doc).split('枠の中の文字').length - 1, 1, '同じ中身は1回だけ');
});

test('ルビ・記号・タブ・改行・改ページ（区切り）・用紙の向き', () => {
  const doc = openDocx(buildDocx({styles: STYLES, sect: '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr>',
    settings: '<w:defaultTabStop w:val="840"/>', body: [
      p(`<w:r><w:ruby><w:rubyPr><w:hps w:val="10"/></w:rubyPr><w:rt><w:r><w:t>かくう</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>架空</w:t></w:r></w:rubyBase></w:ruby></w:r>`),
      p(`<w:r><w:t>氏名</w:t><w:tab/><w:t>印</w:t><w:br/><w:t>二行目</w:t><w:sym w:font="Wingdings" w:char="F0FE"/></w:r>`),
      p(`${r('前のページ')}<w:r><w:br w:type="page"/></w:r>${r('次のページ')}`),
      p(r('前で改ページ'), '<w:pageBreakBefore/>'),
      p('<w:r><w:t>  前後の空白は落とす　</w:t></w:r><w:r><w:t xml:space="preserve">  残す </w:t></w:r>'),
    ].join('')}));
  assert.equal(textOf(doc.blocks.at(-1)), '前後の空白は落とす　  残す ', 'xml:space="preserve" の無い w:t は前後の半角の空白を落とす（全角は残す）');
  doc.blocks.pop();
  assert.deepEqual([doc.page.width, doc.page.height], [16838 / 15, 11906 / 15], '横向きは用紙の幅に従う');
  assert.equal(doc.tab, 56, '既定のタブ位置 840twip');
  const ruby = doc.blocks[0].items[0];
  assert.deepEqual([ruby.t, ruby.rt, ruby.items[0].text, ruby.rtSize], ['ruby', 'かくう', '架空', 10 * 2 / 3]);
  assert.equal(textOf(doc.blocks[1]), '氏名\t印\n二行目☑', 'タブと改行は文字（画面は pre-wrap と tab-size で出す）、Wingdings の記号は近い文字');
  assert.deepEqual(doc.blocks.slice(2).map((b) => b.type === 'p' ? textOf(b) : b.type), ['前のページ', 'break', '次のページ', 'break', '前で改ページ']);
});

test('出していないもの（ヘッダー・フッター・脚注・コメント・図形・グラフ・数式・段組み・縦書き）は種類と数を返し、1行の札にする', () => {
  const doc = openDocx(buildDocx({styles: STYLES, rels: [
    {id: 'rH1', type: 'header', target: 'header1.xml'}, {id: 'rF1', type: 'footer', target: 'footer1.xml'}, {id: 'rF2', type: 'footer', target: 'footer2.xml'},
    {id: 'rFn', type: 'footnotes', target: 'footnotes.xml'},
  ], files: {'word/header1.xml': strToU8('<w:hdr/>')}, sect: '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:cols w:num="2" w:space="425"/><w:textDirection w:val="tbRl"/></w:sectPr>', body: [
    p(`${r('脚注の参照')}<w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:commentReference w:id="0"/></w:r>`),
    p(`<w:r><w:drawing><wp:anchor><wp:extent cx="952500" cy="952500"/><wp:docPr id="3" name="直線"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:spPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`),
    p('<w:r><w:pict><v:line from="0,0" to="100,0"/></w:pict></w:r>'),
    p(`<w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="952500"/><wp:docPr id="4" name="グラフ"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="x" r:id="rC"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`),
    p('<m:oMathPara><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></m:oMathPara>'),
  ].join('')}));
  assert.deepEqual(doc.omitted, {header: 1, footer: 2, footnote: 1, comment: 1, shape: 2, chart: 1, math: 1, columns: 1, vertical: 1});
  assert.equal(omittedLine(doc.omitted), 'ヘッダー 1・フッター 2・脚注 1・コメント 1・図形 2・グラフ 1・数式 1・段組み 1・縦書き 1');
  assert.equal(omittedLine({}), '');
  assert.equal(textOf(doc.blocks[0]), '脚注の参照');
});

test('続く段落の間隔: 前の段落の「後」と次の段落の「前」は大きい方だけを空ける（互換の設定があるときだけ足す）', () => {
  const body = [
    p(r('前の段落'), '<w:spacing w:before="0" w:after="150"/>'),
    p(r('次の段落'), '<w:spacing w:before="240" w:after="0"/>'),
    p(r('その次'), '<w:spacing w:before="120" w:after="300"/>'),
    p(r('前が小さい'), '<w:spacing w:before="150" w:after="0"/>'),
  ].join('');
  const gaps = (doc) => paragraphs(doc).map((b) => [b.before, b.after]);
  // 150 と 240 → 240（次の前は 240 − 150 = 90twip = 6px）。0 と 120 → 120。300 と 150 → 300（次の前は 0）
  assert.deepEqual(gaps(openDocx(buildDocx({styles: STYLES, body}))), [[0, 10], [6, 0], [8, 20], [0, 0]]);
  assert.deepEqual(gaps(openDocx(buildDocx({styles: STYLES, body, settings: '<w:compat><w:doNotUseHTMLParagraphAutoSpacing/></w:compat>'}))),
    [[0, 10], [16, 0], [8, 20], [10, 0]], '互換の設定があるときは足す（そのまま）');
});

test('表のセルの縦書き: 上から下（tbRl・tbRlV）は縦に描く印を持ち、出していないものに数えない。下から上（btLr）は横のまま出して数える', () => {
  const doc = openDocx(buildDocx({styles: STYLES, body: `<w:tbl><w:tblGrid><w:gridCol w:w="600"/><w:gridCol w:w="600"/><w:gridCol w:w="600"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr>${[
    tc(p(r('申請者')), '<w:textDirection w:val="tbRlV"/><w:vAlign w:val="center"/>'),
    tc(p(r('架空の欄')), '<w:textDirection w:val="tbRl"/>'),
    tc(p(r('下から上')), '<w:textDirection w:val="btLr"/>'),
    tc(p(r('横書き')), '<w:textDirection w:val="lrTb"/>'),
  ].join('')}</w:tr></w:tbl>`}));
  const cells = doc.blocks[0].rows[0].cells;
  assert.deepEqual(cells.map((c) => c.vertical), [true, true, false, false]);
  assert.equal(cells[0].vAlign, 'middle');
  assert.equal(textOf(cells[0].blocks[0]), '申請者');
  assert.deepEqual(doc.omitted, {vertical: 1}, '縦に描いたセルは数えず、描けない向きだけ数える');
});

test('上限: ブロック数を超えたら切って印を立て（最後の節の用紙は残す）、展開後・ファイル・画像の上限で断るか描かない', () => {
  const many = Array.from({length: 30}, (_, i) => p(r(`段落${i + 1}`))).join('');
  const sect = '<w:sectPr><w:pgSz w:w="16838" w:h="11906"/></w:sectPr>';
  const cut = openDocx(buildDocx({styles: STYLES, sect, body: many}), {...DOCX_VIEW_LIMITS, maxBlocks: 10});
  assert.equal(cut.truncated, true);
  assert.equal(paragraphs(cut).length, 10);
  assert.equal(textOf(paragraphs(cut).at(-1)), '段落10');
  assert.equal(cut.page.width, 16838 / 15, '切っても本文の最後の節（用紙）は読む');
  const whole = openDocx(buildDocx({styles: STYLES, body: many}), {...DOCX_VIEW_LIMITS, maxBlocks: 30});
  assert.equal(whole.truncated, false);
  // 表の途中で切れても、そこまでの行は出る
  const rows = `<w:tbl><w:tblGrid><w:gridCol w:w="1000"/></w:tblGrid>${Array.from({length: 20}, (_, i) => `<w:tr>${tc(p(r(`行${i}`)))}</w:tr>`).join('')}</w:tbl>`;
  const table = openDocx(buildDocx({styles: STYLES, body: rows}), {...DOCX_VIEW_LIMITS, maxBlocks: 9});
  assert.equal(table.truncated, true);
  assert.ok(table.blocks[0].rows.length >= 4 && table.blocks[0].rows.length <= 5, '行とセルの段落を数える');
  // 文字数の上限でも切る
  const chars = openDocx(buildDocx({styles: STYLES, body: many}), {...DOCX_VIEW_LIMITS, maxParseChars: 2000});
  assert.equal(chars.truncated, true);
  assert.ok(paragraphs(chars).length < 30);

  const small = buildDocx({styles: STYLES, body: p(r('架空'))});
  assert.equal(codeOf(() => openDocx(small, {...DOCX_VIEW_LIMITS, maxBytes: small.length - 1})), 'size');
  assert.equal(codeOf(() => openDocx(small, {...DOCX_VIEW_LIMITS, maxDocumentXml: 100})), 'unzipped', '本文の XML の展開後の大きさ');
  assert.equal(codeOf(() => openDocx(small, {...DOCX_VIEW_LIMITS, maxPartXml: 100})), 'unzipped', 'スタイルの XML の展開後の大きさ');
  assert.equal(codeOf(() => openDocx(small)), null);

  // 縮まない中身の PNG（1,008 バイト。zip の中の大きさもほぼ同じ）
  let seed = 7;
  const noisy = () => new Uint8Array([...PNG.slice(0, 8), ...Array.from({length: 1000}, () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % 256; })]);
  const pics = buildDocx({styles: STYLES, rels: [1, 2, 3].map((n) => ({id: `rI${n}`, type: 'image', target: `media/image${n}.png`})),
    files: {'word/media/image1.png': noisy(), 'word/media/image2.png': noisy(), 'word/media/image3.png': noisy()},
    body: p([1, 2, 3, 1].map((n) => drawing(`rI${n}`, 952500, 952500)).join(''))});
  const two = openDocx(pics, {...DOCX_VIEW_LIMITS, maxImages: 2});
  assert.deepEqual(paragraphs(two)[0].items.map((item) => Boolean(item.src)), [true, true, false, true], '枚数の上限（同じ画像の2回目は数えない）');
  assert.equal(two.omitted.image, 1);
  const tiny = openDocx(pics, {...DOCX_VIEW_LIMITS, maxImageBytes: 1000});
  assert.equal(tiny.stats.imagesShown, 0, '1枚の上限');
  const sum = openDocx(pics, {...DOCX_VIEW_LIMITS, maxImagesBytes: 2500});
  assert.equal(sum.stats.imagesShown, 3, '合計の上限（1 と 2 と、1 の2回目）');
});

test('壊れた入力は決まった code で断る（zip でない・document.xml 無し・XML 壊れ・OLE の頭・DOCTYPE・深すぎる入れ子）', () => {
  assert.equal(codeOf(() => openDocx(strToU8('これは Word ではない'))), 'broken');
  assert.equal(codeOf(() => openDocx(new Uint8Array([0x50, 0x4B, 3, 4, 9, 9, 9]))), 'broken', 'PK で始まるが zip として読めない');
  assert.equal(codeOf(() => openDocx(new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0, 0]))), 'encrypted', '暗号つきの docx と古い doc の入れ物');
  assert.equal(codeOf(() => openDocx(zipSync({'word/styles.xml': strToU8('<w:styles/>')}))), 'missing');
  const broken = (xml) => zipSync({'word/document.xml': strToU8(xml)});
  assert.equal(codeOf(() => openDocx(broken(`<w:document ${NS}><w:body><w:p><w:r><w:t>閉じない</w:r></w:p></w:body></w:document>`))), 'xml');
  assert.equal(codeOf(() => openDocx(broken(`<w:document ${NS}><w:body><w:p>`))), 'xml', '途中で終わる');
  assert.equal(codeOf(() => openDocx(broken(`<w:document ${NS}><w:body><w:p a="1></w:p></w:body></w:document>`))), 'xml', '属性が閉じない');
  assert.equal(codeOf(() => openDocx(broken(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "架空">]><w:document ${NS}><w:body/></w:document>`))), 'doctype');
  assert.equal(codeOf(() => openDocx(broken(`<w:document ${NS}><w:body>${'<w:sdt><w:sdtContent>'.repeat(200)}${'</w:sdtContent></w:sdt>'.repeat(200)}</w:body></w:document>`))), 'deep');
  assert.equal(codeOf(() => openDocx(broken(`<w:document ${NS}><w:body>${p(r('styles も rels も無い最小の文書'))}</w:body></w:document>`))), null, 'styles・関連の無い docx も読める');
});

test('1つの段落が読めなくても文書全体は断らない（読めない所は印だけ）', () => {
  const doc = openDocx(buildDocx({styles: STYLES, numbering: '<w:abstractNum w:abstractNumId="9"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1)"/></w:lvl></w:abstractNum><w:num w:numId="9"><w:abstractNumId w:val="9"/></w:num>',
    body: [p(r('前')), li('番号', 9), li('定義の無い番号', 77), p(r('後'))].join('')}));
  assert.deepEqual(paragraphs(doc).map(textOf), ['前', '番号', '定義の無い番号', '後']);
  assert.equal(paragraphs(doc)[1].marker.text, '0)', 'start の無い段は 0 から（仕様の既定）');
  assert.equal(paragraphs(doc)[2].marker, null);
});

test('描く側（DocxView.jsx）は HTML の文字列を差し込まず、押せるリンクを作らない', () => {
  const source = readFileSync(new URL('../src/source-documents/DocxView.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|DOMParser|createContextualFragment/);
  assert.doesNotMatch(source, /<a\s(?![^>]*className="sv-app")/, '「アプリで開く」のほかに <a を作らない');
  assert.doesNotMatch(source, /\bhref=\{(?!itemDownloadHref\(item\))/, 'href は原本の受け口（アプリで開く）だけ');
});
