// 見る画面の PowerPoint の読み（src/source-documents/pptx-view-model.mjs）。
// 期待は会社ルートの plans/2026-11-22-source-viewer.md の手順6b: 架空の pptx（題名・箇条書き・表・画像・図形の5枚）をスライドの形でめくれる。
// 読んだ結果は素の値の木で、原本の文字はただの文字。押せる先（ハイパーリンクの先）を持たず、URL は data:image の画像だけ。
// 外を指す画像・SVG・EMF・動画・音声は枠だけ、OLE・マクロは読まない。上限を超えたら切って印を立て、壊れた入力は決まった code で断る。
// pptx は試験の中で XML を手書きして fflate の zipSync で組み立てる。文字・名前はすべて架空。
//
// 上限の数（PPTX_VIEW_LIMITS）は、代表の Windows の PC（4 コア）の node 24 で、文字つきの四角を並べた架空の大きな pptx を読んだ時間から決めた
// （読みは画面の主の流れで動くので、読み終えるまで画面が止まる。図形1つ約 0.1ms、展開した XML 1MB 約 0.2 秒）:
//   上限なしで 500 枚 × 40 図形（2万図形・XML 9.8MB）2.2 秒、500 枚 × 80 図形（4万図形・XML 19.4MB）4.2 秒、1 枚 2,000 図形 0.2 秒、1 枚 5,000 図形 0.7 秒。
//   → 全部の図形 2万（約 2.2 秒で止める）、1 枚 2,000（描くのは今のスライドだけなので、描く重さはこれで決まる）、展開した XML の合計 20MB、スライド 500 枚。
//   決めた上限のままで 4万図形の pptx は 2.0〜2.4 秒で「途中まで」になる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync, unzipSync, strToU8} from 'fflate';
import {PPTX_VIEW_LIMITS, PptxViewError, openPptx, omittedLine, autoNumberText, geometryPath, roughSlides, PPTX_ROUGH_SHARE, copyPagesAligned, copyPageMap, copyPageOfSlide, copyNoteText} from '../src/source-documents/pptx-view-model.mjs';

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS = `xmlns:a="${A}" xmlns:p="${P}" xmlns:r="${R}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"`;
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const PNG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4, 5, 6, 7, 8]);
const SVG = strToU8('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const EMF = new Uint8Array([1, 0, 0, 0, 0x6C, 0, 0, 0, 9, 9, 9, 9]);
const E = 9525; // 1px の EMU
const relType = (type) => `${R}/${type}`;
const rels = (list) => strToU8(`${head}<Relationships xmlns="${PKG}">${list.map((rel) =>
  `<Relationship Id="${rel.id}" Type="${rel.type.startsWith('http') ? rel.type : relType(rel.type)}" Target="${rel.target}"${rel.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`);
const xfrm = (x, y, w, h, extra = '') => `<a:xfrm${extra}><a:off x="${x * E}" y="${y * E}"/><a:ext cx="${w * E}" cy="${h * E}"/></a:xfrm>`;
const tree = (inner) => `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree></p:cSld>`;
const lvl = (n, attrs, inner = '') => `<a:lvl${n}pPr ${attrs}>${inner}</a:lvl${n}pPr>`;

const THEME = `${head}<a:theme ${NS} name="架空"><a:themeElements>
<a:clrScheme name="架空"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="DDDDDD"/></a:accent2></a:clrScheme>
<a:fontScheme name="架空"><a:majorFont><a:latin typeface="Georgia"/><a:ea typeface="游明朝"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="游ゴシック"/></a:minorFont></a:fontScheme>
</a:themeElements></a:theme>`;
// マスター: 題名・本文・日付のプレースホルダーと、飾りの線1本（プレースホルダーでない図形はすべてのスライドの後ろに敷く）
const MASTER = `${head}<p:sldMaster ${NS}>${tree(`
<p:sp><p:nvSpPr><p:cNvPr id="2" name="題名"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(40, 20, 880, 100)}</p:spPr>
 <p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:r><a:t>マスターの題名の見本</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="本文"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(40, 140, 880, 360)}</p:spPr>
 <p:txBody><a:bodyPr lIns="182880"/><a:lstStyle/><a:p><a:r><a:t>マスターの本文の見本</a:t></a:r></a:p></p:txBody></p:sp>
<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="4" name="飾りの線"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(40, 520, 880, 0)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="19050"><a:solidFill><a:srgbClr val="666666"/></a:solidFill></a:ln></p:spPr></p:cxnSp>
`)}<p:txStyles>
<p:titleStyle>${lvl(1, 'algn="ctr"', '<a:defRPr sz="4400" b="1"><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/></a:defRPr>')}</p:titleStyle>
<p:bodyStyle>${lvl(1, 'marL="342900" indent="-342900"', '<a:spcBef><a:spcPct val="20000"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="3200"/>')}${lvl(2, 'marL="742950" indent="-285750"', '<a:buChar char="–"/><a:defRPr sz="2800"/>')}</p:bodyStyle>
<p:otherStyle>${lvl(1, 'marL="0"', '<a:defRPr sz="1800"/>')}</p:otherStyle>
</p:txStyles></p:sldMaster>`;
// レイアウト: 題名の位置を変え、副題（idx=1）を足す
const LAYOUT = (showMasterSp = true) => `${head}<p:sldLayout ${NS}${showMasterSp ? '' : ' showMasterSp="0"'}>${tree(`
<p:sp><p:nvSpPr><p:cNvPr id="2" name="題名"/><p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(80, 200, 800, 120)}</p:spPr><p:txBody><a:bodyPr anchor="b"/><a:lstStyle/><a:p/></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="副題"/><p:cNvSpPr/><p:nvPr><p:ph type="subTitle" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(160, 340, 640, 100)}</p:spPr>
 <p:txBody><a:bodyPr/><a:lstStyle>${lvl(1, 'marL="0" indent="0" algn="ctr"', '<a:buNone/><a:defRPr sz="2400"/>')}</a:lstStyle><a:p/></p:txBody></p:sp>
`)}</p:sldLayout>`;
// 2つ目のレイアウト（題名と本文）: 位置を書かず、マスターの位置を受け継ぐ
const LAYOUT2 = `${head}<p:sldLayout ${NS}>${tree(`
<p:sp><p:nvSpPr><p:cNvPr id="2" name="題名"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="本文"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>
`)}</p:sldLayout>`;

const sp = (name, inner, {ph = '', geom = 'rect', spPr = null, txBox = false} = {}) => `<p:sp><p:nvSpPr><p:cNvPr id="9" name="${name}"/><p:cNvSpPr${txBox ? ' txBox="1"' : ''}/><p:nvPr>${ph}</p:nvPr></p:nvSpPr>
<p:spPr>${spPr ?? `<a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>`}</p:spPr>${inner}</p:sp>`;
const body = (paragraphs, bodyPr = '<a:bodyPr/>') => `<p:txBody>${bodyPr}<a:lstStyle/>${paragraphs}</p:txBody>`;
const para = (runs, pPr = '') => `<a:p>${pPr ? `<a:pPr ${pPr}/>` : ''}${runs}</a:p>`;
const run = (text, rPr = '') => `<a:r><a:rPr lang="ja-JP" ${rPr}/><a:t>${text}</a:t></a:r>`;

// slides: [{xml: spTree の中身, rels: [], root: p:sld の属性, after: cSld の後ろ（timing など）, name}]。files: そのほかのファイル
function buildPptx({slides, files = {}, size = [960 * E, 540 * E], order = null, layout = LAYOUT(), master = MASTER}) {
  const names = slides.map((s, i) => s.name || `slide${i + 1}.xml`);
  const ids = (order || names.map((_, i) => i)).map((i) => `<p:sldId id="${256 + i}" r:id="rIdS${i}"/>`).join('');
  const out = {
    '[Content_Types].xml': strToU8(`${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`),
    '_rels/.rels': rels([{id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml'}]),
    'ppt/presentation.xml': strToU8(`${head}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst>${ids}</p:sldIdLst>
<p:sldSz cx="${size[0]}" cy="${size[1]}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle>${lvl(1, 'marL="0"', '<a:defRPr sz="1800"/>')}</p:defaultTextStyle></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': rels([{id: 'rIdM', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml'},
      ...names.map((name, i) => ({id: `rIdS${i}`, type: 'slide', target: `slides/${name}`}))]),
    'ppt/slideMasters/slideMaster1.xml': strToU8(master),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([{id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml'}, {id: 'rId2', type: 'theme', target: '../theme/theme1.xml'}]),
    'ppt/slideLayouts/slideLayout1.xml': strToU8(layout),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([{id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml'}]),
    'ppt/slideLayouts/slideLayout2.xml': strToU8(LAYOUT2),
    'ppt/slideLayouts/_rels/slideLayout2.xml.rels': rels([{id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml'}]),
    'ppt/theme/theme1.xml': strToU8(THEME),
    ...files,
  };
  slides.forEach((s, i) => {
    out[`ppt/slides/${names[i]}`] = strToU8(`${head}<p:sld ${NS}${s.root ? ` ${s.root}` : ''}>${tree(s.xml)}${s.after || ''}</p:sld>`);
    out[`ppt/slides/_rels/${names[i]}.rels`] = rels([{id: 'rIdL', type: 'slideLayout', target: `../slideLayouts/slideLayout${s.layout || 1}.xml`}, ...(s.rels || [])]);
  });
  return zipSync(out);
}
const textOf = (shape) => (shape.text?.paragraphs || []).map((p) => p.runs.map((r) => r.text).join('')).join('|');
const own = (slide) => slide.shapes.filter((s) => !(s.t === 'shape' && s.geom === 'line' && s.y === 520)); // マスターの飾りの線を除く
// 木を全部たどって、文字列を集める（キーも）
function allStrings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) allStrings(v, out);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.push(k); allStrings(v, out); }
  return out;
}
const codeOf = (fn) => { try { fn(); } catch (error) { return error instanceof PptxViewError ? error.code : `other: ${error.message}`; } return null; };

/* ---------- 架空の5枚 ---------- */

const TITLE_SLIDE = {xml: [
  sp('題名', body(para(run('架空映画「夜の灯台」配給計画'))), {ph: '<p:ph type="ctrTitle"/>', spPr: ''}),
  sp('副題', body(para(run('架空配給　2026年11月'))), {ph: '<p:ph type="subTitle" idx="1"/>', spPr: ''}),
].join('')};
const BULLET_SLIDE = {layout: 2, xml: [
  sp('題名', body(para(run('公開までの段取り'))), {ph: '<p:ph type="title"/>', spPr: ''}),
  sp('本文', body([
    para(run('試写会を3回ひらく')),
    para(run('業界向け 1回'), 'lvl="1"'),
    para(run('一般向け 2回'), 'lvl="1"'),
    `<a:p><a:pPr><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/></a:pPr>${run('劇場をおさえる')}</a:p>`,
    `<a:p><a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr>${run('宣伝を始める')}</a:p>`,
    `<a:p><a:pPr lvl="1"><a:buAutoNum type="alphaLcParenR"/></a:pPr>${run('SNS は30日前')}</a:p>`,
    `<a:p><a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr>${run('初日を迎える')}</a:p>`,
    `<a:p><a:pPr><a:buNone/></a:pPr>${run('札の無い段落')}</a:p>`,
    para(''),
  ].join('')), {ph: '<p:ph idx="1"/>', spPr: ''}),
].join('')};
const cell = (text, tcPr = '', attrs = '') => `<a:tc${attrs ? ` ${attrs}` : ''}><a:txBody><a:bodyPr/><a:lstStyle/>${para(text ? run(text) : '')}</a:txBody><a:tcPr ${tcPr}/></a:tc>`;
const TABLE_SLIDE = {xml: `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="表"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
<p:xfrm><a:off x="${60 * E}" y="${100 * E}"/><a:ext cx="${600 * E}" cy="${160 * E}"/></p:xfrm>
<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr>
<a:tblGrid><a:gridCol w="${200 * E}"/><a:gridCol w="${200 * E}"/><a:gridCol w="${200 * E}"/></a:tblGrid>
<a:tr h="${40 * E}">${cell('館')}${cell('席数')}${cell('見込み')}</a:tr>
<a:tr h="${40 * E}">${cell('架空シネマ東', 'anchor="ctr"', 'rowSpan="2"')}${cell('120')}${cell('1,200', '', '')}</a:tr>
<a:tr h="${40 * E}">${cell('', '', 'vMerge="1"')}${cell('80')}<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(run('600'))}</a:txBody><a:tcPr><a:lnB w="${2 * E}"><a:noFill/></a:lnB><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:tcPr></a:tc></a:tr>
<a:tr h="${40 * E}">${cell('合計', '', 'gridSpan="2"')}${cell('', '', 'hMerge="1"')}<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(run('1,800'))}</a:txBody><a:tcPr><a:solidFill><a:srgbClr val="333333"/></a:solidFill></a:tcPr></a:tc></a:tr>
</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`};
const pic = (rid, x, extra = '', link = false) => `<p:pic><p:nvPicPr><p:cNvPr id="5" name="写真" descr="架空の写真"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
<p:blipFill><a:blip ${link ? 'r:link' : 'r:embed'}="${rid}"/>${extra}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(x, 100, 200, 150)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
const IMAGE_SLIDE = {
  xml: [pic('rImg', 20, '<a:srcRect l="20000" r="10000"/>'), pic('rImg', 240), pic('rExt', 460, '', true), pic('rSvg', 680), pic('rEmf', 20), pic('rOut', 240)].join(''),
  rels: [
    {id: 'rImg', type: 'image', target: '../media/image1.png'}, {id: 'rExt', type: 'image', target: 'https://example.invalid/x.png', external: true},
    {id: 'rSvg', type: 'image', target: '../media/image2.png'}, {id: 'rEmf', type: 'image', target: '../media/image3.emf'},
    {id: 'rOut', type: 'image', target: '../../../outside.png'},
  ],
};
const GROUP = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="20" name="組"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr><a:xfrm><a:off x="${100 * E}" y="${300 * E}"/><a:ext cx="${200 * E}" cy="${100 * E}"/><a:chOff x="0" y="0"/><a:chExt cx="${400 * E}" cy="${200 * E}"/></a:xfrm></p:grpSpPr>
${sp('組の子', body(para(run('組A'))), {spPr: `${xfrm(200, 0, 100, 100)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="DDDDDD"/></a:solidFill>`})}
</p:grpSp>
<p:grpSp><p:nvGrpSpPr><p:cNvPr id="21" name="回した組"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr><a:xfrm rot="5400000"><a:off x="${400 * E}" y="${300 * E}"/><a:ext cx="${200 * E}" cy="${100 * E}"/><a:chOff x="${400 * E}" y="${300 * E}"/><a:chExt cx="${200 * E}" cy="${100 * E}"/></a:xfrm></p:grpSpPr>
${sp('回した子', '', {spPr: `${xfrm(400, 300, 100, 100)}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:ln><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln>`})}
</p:grpSp>`;
const SHAPE_SLIDE = {xml: [
  sp('四角', body(para(run('企画'))), {spPr: `${xfrm(20, 20, 160, 80)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`}).replace('</p:spPr>', '</p:spPr><p:style><a:lnRef idx="1"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="3"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>'),
  sp('角丸', '', {spPr: `${xfrm(200, 20, 160, 80, ' rot="1800000" flipH="1"')}<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 25000"/></a:avLst></a:prstGeom><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:ln w="${3 * E}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:prstDash val="dash"/></a:ln>`}),
  sp('楕円', '', {spPr: `${xfrm(380, 20, 160, 80)}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFFFFF"><a:lumMod val="75000"/></a:srgbClr></a:solidFill><a:ln><a:solidFill><a:srgbClr val="BBBBBB"/></a:solidFill></a:ln>`}),
  `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="7" name="矢印の線"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(20, 150, 300, 50)}<a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom><a:ln w="${2 * E}"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>`,
  sp('右矢印', '', {spPr: `${xfrm(360, 150, 160, 60)}<a:prstGeom prst="rightArrow"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln>`}),
  sp('星', '', {spPr: `${xfrm(560, 150, 60, 60)}<a:prstGeom prst="star5"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="000000"/></a:solidFill>`}),
  GROUP,
].join('')};
const FIVE = () => buildPptx({
  slides: [TITLE_SLIDE, BULLET_SLIDE, TABLE_SLIDE, IMAGE_SLIDE, SHAPE_SLIDE],
  files: {'ppt/media/image1.png': PNG, 'ppt/media/image2.png': SVG, 'ppt/media/image3.emf': EMF, 'outside.png': PNG},
});

test('題名のスライド: 位置と大きさはレイアウトから、文字の書式はマスターの題名のスタイルから引き、テーマのフォントを解く', () => {
  const deck = openPptx(FIVE());
  assert.deepEqual(deck.size, {width: 960, height: 540});
  assert.equal(deck.slides.length, 5);
  assert.deepEqual(deck.stats.slidesTotal, 5);
  const [line, title, sub] = deck.slides[0].shapes;
  assert.equal(line.geom, 'line', 'マスターの飾りの線（プレースホルダーでない図形）が一番後ろに敷かれる');
  assert.deepEqual(line.line, {w: 2, tone: 'ink', dash: 'solid', head: null, tail: null});
  assert.equal(textOf(title), '架空映画「夜の灯台」配給計画');
  assert.deepEqual([title.x, title.y, title.w, title.h], [80, 200, 800, 120], 'spPr に位置が無いので、レイアウトの ctrTitle の位置');
  assert.equal(title.text.anchor, 'bottom', 'レイアウトの bodyPr anchor="b"（マスターの ctr より後ろが勝つ）');
  const t = title.text.paragraphs[0];
  assert.equal(t.align, 'center', 'マスターの titleStyle の寄せ');
  assert.equal(t.runs[0].f.size, 58.67, '44pt は約 58.67px');
  assert.equal(t.runs[0].f.b, true);
  assert.equal(t.runs[0].f.serif, true, '+mj-ea はテーマの major の東アジアのフォント（游明朝）→ 明朝');
  assert.equal(textOf(sub), '架空配給　2026年11月');
  assert.deepEqual([sub.x, sub.y, sub.w, sub.h], [160, 340, 640, 100], 'subTitle は idx=1 でレイアウトの副題と合う');
  assert.equal(sub.text.paragraphs[0].bullet, null, 'レイアウトの lstStyle の buNone が、マスターの本文の • に勝つ');
  assert.equal(sub.text.paragraphs[0].runs[0].f.size, 32, 'レイアウトの 24pt');
  assert.equal(sub.text.pad.left, 19.2, 'マスターの本文の bodyPr lIns（182880 EMU = 19.2px）を受け継ぐ');
  assert.equal(sub.text.paragraphs[0].runs[0].f.serif, false, '既定のフォント（+mn は無指定）はゴシック');
});

test('箇条書き: 段ごとの字下げと札をマスターの本文のスタイルから引き、自動の番号は段ごとに数えて振り直す', () => {
  const deck = openPptx(FIVE());
  const [, title, bodyShape] = deck.slides[1].shapes;
  assert.equal(textOf(title), '公開までの段取り');
  assert.deepEqual([title.x, title.y, title.w, title.h], [40, 20, 880, 100], 'レイアウトに位置の無い title はマスターの位置');
  assert.equal(title.text.anchor, 'middle', 'マスターの題名の bodyPr');
  assert.deepEqual([bodyShape.x, bodyShape.y, bodyShape.w, bodyShape.h, bodyShape.text.pad.left], [40, 140, 880, 360, 19.2], '本文（idx=1）はレイアウトを経てマスターの本文の位置と余白');
  const ps = bodyShape.text.paragraphs;
  assert.equal(ps.length, 9);
  assert.deepEqual([ps[0].bullet.text, ps[0].marL, ps[0].indent, ps[0].level], ['•', 36, -36, 0]);
  assert.equal(ps[0].runs[0].f.size, 42.67, '32pt');
  assert.equal(ps[0].before, 10.24, 'spcBef 20% は 1行（42.67 × 1.2）の 2割');
  assert.deepEqual([ps[1].bullet.text, ps[1].marL, ps[1].indent, ps[1].level], ['–', 78, -30, 1], '2段目の札と字下げ');
  assert.equal(ps[1].runs[0].f.size, 37.33);
  assert.deepEqual(ps.slice(3, 7).map((p) => p.bullet.text), ['1.', '2.', 'a)', '3.'], '下の段を挟んでも上の段の番号は続く');
  assert.equal(ps[7].bullet, null, 'buNone');
  assert.equal(ps[8].bullet, null, '空の段落には札を出さない');
  assert.deepEqual(ps[8].runs, []);
  assert.equal(autoNumberText(4, 'romanUcPeriod'), 'IV.');
  assert.equal(autoNumberText(3, 'circleNumDbPlain'), '③');
  assert.equal(autoNumberText(12, 'ea1JpnChsDbPeriod'), '１２．');
  assert.equal(autoNumberText(2, 'alphaUcParenBoth'), '(B)');
});

test('表: 列幅・行の高さ・縦と横の結合・見出しの行（灰の面と太字）・罫線の有無', () => {
  const deck = openPptx(FIVE());
  const table = own(deck.slides[2])[0];
  assert.equal(table.t, 'table');
  assert.deepEqual([table.x, table.y], [60, 100]);
  assert.deepEqual(table.cols, [200, 200, 200]);
  assert.deepEqual(table.rows.map((r) => r.h), [40, 40, 40, 40]);
  assert.deepEqual(table.rows.map((r) => r.cells.length), [3, 3, 2, 2], '結合の続きのセル（vMerge・hMerge）は出さない');
  const [h1] = table.rows[0].cells;
  assert.equal(h1.shade, true, 'firstRow の見出しの行は灰の面');
  assert.equal(h1.text.paragraphs[0].runs[0].f.b, true, '見出しの行は太字');
  const merged = table.rows[1].cells[0];
  assert.deepEqual([merged.rowSpan, merged.anchor, textOf(merged)], [2, 'middle', '架空シネマ東']);
  assert.equal(table.rows[1].cells[1].shade, false);
  assert.deepEqual(table.rows[1].cells[1].borders.top, {w: 1, tone: 'rule'}, '指定の無い罫線は灰の細線');
  const white = table.rows[2].cells[1];
  assert.equal(white.shade, false, '白の塗りは塗りなし');
  assert.equal(white.borders.bottom, null, 'lnB の noFill は線なし');
  const total = table.rows[3].cells;
  assert.deepEqual([total[0].span, textOf(total[0]), total[1].shade], [2, '合計', true], '横の結合と、濃い塗り（灰の面）');
});

test('画像: pptx の中の png だけが data:image/ の URL になり、トリミングを持つ。外を指す画像・SVG・EMF・外へ出る道は枠だけ', () => {
  const deck = openPptx(FIVE());
  const pics = own(deck.slides[3]);
  assert.equal(pics.length, 6);
  const [cropped, plain, external, svg, emf, outside] = pics;
  assert.match(cropped.src, /^data:image\/png;base64,/);
  assert.deepEqual(cropped.crop, {l: 0.2, t: 0, r: 0.1, b: 0});
  assert.equal(plain.src, cropped.src, '同じ画像は同じ URL を使う');
  assert.equal(plain.crop, null);
  assert.equal(plain.alt, '架空の写真');
  for (const item of [external, svg, emf, outside]) assert.equal(item.src, null);
  assert.equal(deck.omitted.image, 4, '描かない画像の数');
  assert.deepEqual([deck.stats.images, deck.stats.imagesShown], [5, 2]);
});

test('図形: 四角・角丸・楕円・矢印の線・右矢印の形と塗り・線、回転と反転、グループの座標の変換、近似した形の数え方', () => {
  const deck = openPptx(FIVE());
  const [rect, round, ellipse, arrowLine, rightArrow, star, child, rotated] = own(deck.slides[4]);
  assert.deepEqual([rect.geom, rect.fill, rect.line?.tone, textOf(rect)], ['rect', true, 'ink', '企画'], 'p:style の fillRef・lnRef で塗りと線');
  assert.deepEqual([round.geom, round.adj, round.rot, round.flipH, round.fill], ['roundRect', [25000], 30, true, false], '白（bg1）の塗りは塗りなし。回転 30 度・左右反転');
  assert.deepEqual(round.line, {w: 3, tone: 'ink', dash: 'dash', head: null, tail: null});
  assert.equal(ellipse.fill, true, '白を 75% に暗くした塗りは灰の面');
  assert.equal(ellipse.line.tone, 'rule', '明るい線は灰');
  assert.deepEqual([arrowLine.geom, arrowLine.fill, arrowLine.line.tail, arrowLine.line.head], ['line', false, 'arrow', null]);
  assert.deepEqual([rightArrow.geom, rightArrow.fill], ['rightArrow', false]);
  assert.deepEqual([star.geom, star.fill], ['rect', true], '星は外枠の四角で近似する');
  assert.equal(deck.omitted.custom, 1, '近似した形は「複雑な図形」に数える');
  assert.deepEqual([child.x, child.y, child.w, child.h, textOf(child)], [200, 300, 50, 50, '組A'], '子の座標（chOff・chExt）を組の大きさに縮めて置く');
  assert.deepEqual([rotated.x, rotated.y, rotated.w, rotated.h, rotated.rot], [450, 250, 100, 100, 90], '90 度回した組の子は、組の中心（500, 350）で回る（子の中心 450, 350 → 500, 300）');
  assert.match(geometryPath('roundRect', 100, 50, [20000]).d, /^M10,0 H90 A10,10/);
  assert.equal(geometryPath('rightArrow', 100, 40, []).d, 'M0,10 L80,10 L80,0 L100,20 L80,40 L80,30 L0,30 Z');
  assert.deepEqual(geometryPath('line', 30, 40).end, [30, 40, 0.6, 0.8]);
});

/* ---------- 文字の枠 ---------- */

test('文字の枠: 縦書き・自動縮小・縦位置・余白・折り返し、太字・斜体・下線・取り消し・上付き、明朝の判定', () => {
  const deck = openPptx(buildPptx({slides: [{xml: [
    sp('縦書き', body(para(run('縦書きの題名', 'sz="2800"')), '<a:bodyPr vert="eaVert" anchor="ctr" wrap="none" lIns="0" tIns="0"/>'), {txBox: true, spPr: `${xfrm(700, 20, 60, 400)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>`}),
    sp('縮小', body([para(run('半分の大きさ', 'sz="4000"'), 'algn="r"'), para(run('行間'), '')].join('').replace('<a:pPr algn="r"/>', '<a:pPr algn="r"><a:lnSpc><a:spcPct val="150000"/></a:lnSpc><a:spcAft><a:spcPts val="1200"/></a:spcAft></a:pPr>'),
      '<a:bodyPr><a:normAutofit fontScale="50000" lnSpcReduction="10000"/></a:bodyPr>'), {txBox: true, spPr: `${xfrm(20, 20, 400, 100)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`}),
    sp('書式', body(para([run('太', 'b="1"'), run('斜', 'i="1"'), run('下', 'u="sng"'), run('二重', 'u="dbl"'), run('消', 'strike="sngStrike"'), run('上', 'baseline="30000"'),
      `<a:r><a:rPr lang="ja-JP"><a:latin typeface="Times New Roman"/><a:ea typeface="ＭＳ 明朝"/></a:rPr><a:t>明朝</a:t></a:r>`, '<a:br><a:rPr/></a:br>',
      `<a:fld id="{0}" type="slidenum"><a:rPr/><a:t>7</a:t></a:fld>`].join(''))), {txBox: true, spPr: `${xfrm(20, 200, 400, 100)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`}),
  ].join('')}]}));
  const [vertical, shrink, styled] = own(deck.slides[0]);
  assert.deepEqual([vertical.text.vert, vertical.text.anchor, vertical.text.wrap, vertical.text.pad.left, vertical.text.pad.right], ['ea', 'middle', false, 0, 9.6]);
  assert.equal(vertical.fill, false);
  assert.equal(shrink.text.scale, 0.5);
  const [first, second] = shrink.text.paragraphs;
  assert.equal(first.runs[0].f.size, 26.67, '40pt の半分（20pt）');
  assert.equal(first.align, 'right');
  assert.deepEqual(first.line, {mult: 1.62}, '150% の行間から 10% 縮める（1.2 × 1.5 × 0.9）');
  assert.equal(first.after, 8, '12pt の段落後の間隔も半分');
  assert.equal(second.runs[0].f.size, 12, '既定の 18pt の半分');
  const runs = styled.text.paragraphs[0].runs;
  const by = Object.fromEntries(runs.map((r) => [r.text, r.f]));
  assert.equal(by['太'].b, true);
  assert.equal(by['斜'].i, true);
  assert.equal(by['下'].u, 1);
  assert.equal(by['二重'].u, 2);
  assert.equal(by['消'].s, 1);
  assert.equal(by['上'].va, 'sup');
  assert.equal(by['明朝'].serif, true, '東アジアのフォントが明朝なら明朝');
  assert.equal(by['斜'].serif, false);
  assert.equal(runs.at(-1).text, '\n7', 'a:br は改行の文字。フィールド（スライド番号）は書かれた文字のまま（同じ書式なのでつなぐ）');
});

/* ---------- 悪い pptx ---------- */

test('悪い pptx: 本文の <script>・<img onerror> は文字のまま。javascript: のリンクは持たず、木の中の URL は data:image/ だけ', () => {
  const bad = buildPptx({slides: [{
    xml: [
      sp('悪い文字', body(para([run('&lt;script&gt;alert(1)&lt;/script&gt;'), run('&lt;img src=x onerror=alert(1)&gt;'),
        `<a:r><a:rPr lang="ja-JP"><a:hlinkClick r:id="rJs"/></a:rPr><a:t>押せないリンク</a:t></a:r>`].join(''))), {txBox: true, spPr: `${xfrm(20, 20, 400, 100)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`}),
      pic('rImg', 20), pic('rWeb', 240, '', true), pic('rData', 460),
      sp('外の塗り', '', {spPr: `${xfrm(20, 300, 100, 100)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:blipFill><a:blip r:link="rWeb"/></a:blipFill>`}),
    ].join(''),
    rels: [
      {id: 'rJs', type: 'hyperlink', target: 'javascript:alert(1)', external: true}, {id: 'rImg', type: 'image', target: '../media/image1.png'},
      {id: 'rWeb', type: 'image', target: 'https://example.invalid/track.png', external: true}, {id: 'rData', type: 'image', target: 'data:image/png;base64,AAAA'},
    ],
  }], files: {'ppt/media/image1.png': PNG, 'ppt/vbaProject.bin': strToU8('架空のマクロ Sub AutoOpen() Shell "calc" End Sub')}});
  const deck = openPptx(bad);
  const [text, ...pics] = own(deck.slides[0]);
  assert.equal(textOf(text), '<script>alert(1)</script><img src=x onerror=alert(1)>押せないリンク', '原本の文字はそのまま文字（React が文字として出す）');
  assert.deepEqual(pics.slice(0, 3).map((p) => (p.src ? p.src.slice(0, 15) : null)), ['data:image/png;', null, null], 'r:link と data: の関連は読まない');
  const strings = allStrings(deck);
  const urls = strings.filter((s) => /^\s*[a-z][a-z0-9+.-]*:/i.test(s) && !/^(?:M|L|A|C)?-?\d/.test(s));
  assert.ok(urls.length > 0);
  for (const url of urls) assert.match(url, /^data:image\/(?:png|jpeg|gif|webp|bmp);base64,/, url.slice(0, 40));
  for (const s of strings) assert.ok(!/javascript:|https?:\/\/|AutoOpen/.test(s), s.slice(0, 40));
  assert.equal(deck.stats.imagesShown, 1);
});

test('悪い pptx: 壊れた zip・zip でないもの・古い形式・DOCTYPE・深すぎる入れ子・展開すると大きすぎる部品は決まった code で断る', () => {
  const good = FIVE();
  assert.equal(codeOf(() => openPptx(good.slice(0, 200))), 'broken', '途中で切れた zip');
  assert.equal(codeOf(() => openPptx(strToU8('架空の文字だけ'))), 'broken');
  assert.equal(codeOf(() => openPptx(new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0, 0, 0, 0]))), 'encrypted', '古い ppt・暗号つき');
  assert.equal(codeOf(() => openPptx(good, {...PPTX_VIEW_LIMITS, maxBytes: 100})), 'size');
  assert.equal(codeOf(() => openPptx(zipSync({'a.txt': strToU8('x')}))), 'missing', 'presentation.xml が無い');
  const doctype = buildPptx({slides: [TITLE_SLIDE], master: MASTER.replace(head, `${head}<!DOCTYPE x [<!ENTITY e "架空">]>`)});
  assert.equal(codeOf(() => openPptx(doctype)), 'doctype');
  const deep = buildPptx({slides: [{xml: sp('深い', body(para(run('x'))), {txBox: true, spPr: `${xfrm(0, 0, 10, 10)}${'<a:extLst>'.repeat(300)}${'</a:extLst>'.repeat(300)}`})}]});
  assert.equal(codeOf(() => openPptx(deep)), 'deep');
  assert.equal(codeOf(() => openPptx(good, {...PPTX_VIEW_LIMITS, maxPartXml: 1000})), 'unzipped', '1つの XML が上限を超える');
});

test('悪い pptx: 壊れたスライドは「読めない部分」にして、ほかのスライドは開く。スライドの並びは sldIdLst の順', () => {
  const deck = openPptx(buildPptx({slides: [TITLE_SLIDE, {xml: '<p:sp><a:bad>', name: 'slide2.xml'}, BULLET_SLIDE], order: [2, 1, 0]}));
  assert.deepEqual(deck.slides.map((s) => s.bad), [false, true, false]);
  assert.equal(textOf(deck.slides[0].shapes[1]), '公開までの段取り', '並びの1枚目は slide3.xml（sldIdLst の順）');
  assert.equal(deck.omitted.broken, 1);
});

test('上限: スライドの数・1枚の図形・全部の図形・XML の合計・グループの入れ子・画像の数を超えたら、そこで切って印を立てる', () => {
  const limits = PPTX_VIEW_LIMITS;
  const three = buildPptx({slides: [TITLE_SLIDE, BULLET_SLIDE, SHAPE_SLIDE]});
  const fewSlides = openPptx(three, {...limits, maxSlides: 2});
  assert.deepEqual([fewSlides.slides.length, fewSlides.stats.slidesTotal, fewSlides.truncated], [2, 3, true]);
  const fewShapes = openPptx(three, {...limits, maxSlideShapes: 4});
  assert.deepEqual([fewShapes.slides[2].shapes.length, fewShapes.slides[2].truncated, fewShapes.truncated], [4, true, true]);
  const fewTotal = openPptx(three, {...limits, maxShapes: 3});
  assert.deepEqual([fewTotal.slides.length, fewTotal.truncated], [1, true], '全部の図形が上限に届いたら、次のスライドから先は読まない');
  // XML の合計: スライドの本体の手前までと1枚目が入る大きさにすると、2枚目から先は読まない（レイアウト・マスターが入らなければ断る）
  const sizes = Object.entries(unzipSync(three)).map(([name, data]) => [name, data.length]);
  const base = sizes.filter(([name]) => !/^ppt\/slides\/slide\d+\.xml$/.test(name) && /\.(xml|rels)$/.test(name) && name !== '[Content_Types].xml').reduce((sum, [, n]) => sum + n, 0);
  const slide1 = sizes.find(([name]) => name === 'ppt/slides/slide1.xml')[1];
  const fewXml = openPptx(three, {...limits, maxTotalXml: base + slide1});
  assert.deepEqual([fewXml.slides.length, fewXml.truncated], [1, true], 'XML の合計の上限');
  assert.equal(codeOf(() => openPptx(three, {...limits, maxTotalXml: 1000})), 'unzipped', 'レイアウト・マスターまでで上限を超えたら断る');
  const nested = (n) => (n === 0 ? sp('奥', body(para(run('奥の文字'))), {txBox: true, spPr: `${xfrm(0, 0, 10, 10)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`})
    : `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="1" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${nested(n - 1)}</p:grpSp>`);
  const deep = openPptx(buildPptx({slides: [{xml: nested(20)}]}));
  assert.equal(deep.omitted.nest, 1, `グループの入れ子 ${limits.maxGroupNest} を超えた所は出さない`);
  assert.equal(own(deep.slides[0]).length, 0);
  const many = openPptx(FIVE(), {...limits, maxImages: 0});
  assert.equal(many.stats.imagesShown, 0);
  assert.deepEqual(Object.keys(limits), ['maxBytes', 'maxPartXml', 'maxTotalXml', 'maxSlides', 'maxSlideShapes', 'maxShapes', 'maxDepth', 'maxGroupNest', 'maxImages', 'maxImageBytes', 'maxImagesBytes']);
  assert.deepEqual([limits.maxBytes, limits.maxSlides, limits.maxSlideShapes, limits.maxShapes], [50 * 1024 * 1024, 500, 2000, 20000]);
});

/* ---------- 出していないもの ---------- */

test('出していないもの: グラフ・SmartArt・埋め込み・数式・動画・音声・3D・複雑な図形・手書き・ノート・コメント・アニメーションを種類ごとに数える', () => {
  const frame = (uri, inner = '') => `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="枠"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
<p:xfrm><a:off x="0" y="0"/><a:ext cx="${100 * E}" cy="${100 * E}"/></p:xfrm><a:graphic><a:graphicData uri="${uri}">${inner}</a:graphicData></a:graphic></p:graphicFrame>`;
  const media = (tag) => `<p:pic><p:nvPicPr><p:cNvPr id="6" name="動き"/><p:cNvPicPr/><p:nvPr>${tag}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rImg"/></p:blipFill><p:spPr>${xfrm(0, 0, 100, 100)}</p:spPr></p:pic>`;
  const deck = openPptx(buildPptx({slides: [{
    xml: [
      frame('http://schemas.openxmlformats.org/drawingml/2006/chart', '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rC"/>'),
      frame('http://schemas.openxmlformats.org/drawingml/2006/diagram'),
      frame('http://schemas.openxmlformats.org/presentationml/2006/ole'),
      media('<a:videoFile r:link="rV"/>'), media('<a:audioFile r:link="rA"/>'),
      sp('3D', '', {spPr: `${xfrm(0, 0, 10, 10)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:sp3d/>`}),
      sp('自由な形', '', {spPr: `${xfrm(0, 0, 10, 10)}<a:custGeom><a:pathLst/></a:custGeom><a:solidFill><a:srgbClr val="000000"/></a:solidFill>`}),
      '<p:contentPart r:id="rInk"/>',
      `<mc:AlternateContent><mc:Choice Requires="a14">${sp('数式', body(para('<a14:m><m:oMathPara><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></m:oMathPara></a14:m>')), {txBox: true, spPr: xfrm(0, 0, 10, 10)})}</mc:Choice>
       <mc:Fallback>${pic('rImg', 20)}</mc:Fallback></mc:AlternateContent>`,
    ].join(''),
    after: '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" nodeType="tmRoot"/></p:par></p:tnLst></p:timing>',
    rels: [{id: 'rImg', type: 'image', target: '../media/image1.png'}, {id: 'rN', type: 'notesSlide', target: '../notesSlides/notesSlide1.xml'},
      {id: 'rCm', type: 'comments', target: '../comments/comment1.xml'}],
  }], files: {'ppt/media/image1.png': PNG}}));
  const shapes = own(deck.slides[0]);
  assert.deepEqual(shapes.filter((s) => s.t === 'frame').map((s) => s.label), ['グラフ', 'SmartArt', '埋め込み']);
  assert.deepEqual(shapes.filter((s) => s.t === 'pic').map((s) => [s.label, s.src ? 'data' : null]), [['動画', null], ['音声', null], ['図', 'data']], '動画・音声は見本の絵も読まない。数式は古い形（絵）で出す');
  assert.deepEqual(deck.omitted, {chart: 1, smartart: 1, object: 1, video: 1, audio: 1, threeD: 1, custom: 1, ink: 1, math: 1, animation: 1, notes: 1, comment: 1});
  assert.equal(omittedLine(deck.omitted), 'グラフ 1・SmartArt 1・数式 1・動画 1・音声 1・埋め込み 1・複雑な図形 1・3D 1・手書き 1・ノート 1・コメント 1・アニメーション 1');
  assert.equal(omittedLine({}), '');
});

test('スライドの属性: 非表示のスライドは印を付けて出し、showMasterSp="0" ならマスターの飾りを敷かない', () => {
  const deck = openPptx(buildPptx({slides: [{...TITLE_SLIDE, root: 'show="0"'}, {...TITLE_SLIDE, root: 'showMasterSp="0"'}]}));
  assert.deepEqual(deck.slides.map((s) => s.hidden), [true, false]);
  assert.deepEqual(deck.slides.map((s) => s.shapes.length), [3, 2]);
  const noMaster = openPptx(buildPptx({slides: [TITLE_SLIDE], layout: LAYOUT(false)}));
  assert.equal(noMaster.slides[0].shapes.length, 2, 'レイアウトの showMasterSp="0" でもマスターの飾りを敷かない');
});

// 計画の手順6b（core #389）で決めた切り替えの条件: グラフ・SmartArt・複雑な図形（自由な形）が主のスライドは PDF の写しでめくる（手順8b）
test('FR-CORE-DATA-078 PDF の写しへ切り替えるのは、スライドの側の図形の面積の半分以上をグラフ・SmartArt・複雑な図形が占めるスライドだけ（非表示・マスターの飾り・埋め込みは数えない）', () => {
  const frame = (uri, x, y, w, h) => `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="枠"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
<p:xfrm><a:off x="${x * E}" y="${y * E}"/><a:ext cx="${w * E}" cy="${h * E}"/></p:xfrm><a:graphic><a:graphicData uri="${uri}"/></a:graphic></p:graphicFrame>`;
  const CHART = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
  const DIAGRAM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
  const OLE = 'http://schemas.openxmlformats.org/presentationml/2006/ole';
  const box = (name, x, y, w, h, geom = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>') => sp(name, body(para(run(name))), {spPr: `${xfrm(x, y, w, h)}${geom}<a:solidFill><a:srgbClr val="DDDDDD"/></a:solidFill>`});
  const custom = (name, x, y, w, h) => box(name, x, y, w, h, '<a:custGeom><a:pathLst/></a:custGeom>');
  // 文字の枠 800×100（8万）を基準に、崩れる物の面積をちょうど半分（8万）・半分の手前（79,800）にする
  const deck = openPptx(buildPptx({slides: [
    {xml: box('題名', 0, 0, 800, 100) + frame(CHART, 0, 120, 800, 100)}, // 1 グラフがちょうど半分 → 写し
    {xml: box('題名', 0, 0, 800, 100) + frame(DIAGRAM, 0, 120, 798, 100)}, // 2 SmartArt が半分の手前 → スライドの形
    {xml: box('題名', 0, 0, 200, 100) + custom('自由な形', 0, 120, 400, 300) + box('星の組', 500, 120, 100, 100, '<a:prstGeom prst="star5"><a:avLst/></a:prstGeom>')}, // 3 自由な形と星（近似）が主 → 写し
    {xml: box('題名', 0, 0, 800, 100) + frame(OLE, 0, 120, 800, 400)}, // 4 埋め込みは数えない（グラフ・SmartArt・複雑な図形ではない）
    {xml: frame(CHART, 0, 0, 800, 500), root: 'show="0"'}, // 5 非表示のスライドは数えない
    {xml: box('題名', 0, 0, 800, 100) + box('本文', 0, 120, 800, 300) + box('小さな星', 820, 0, 40, 40, '<a:prstGeom prst="star5"><a:avLst/></a:prstGeom>')}, // 6 小さな近似だけ → スライドの形
    {xml: TITLE_SLIDE.xml}, // 7 文字だけ（マスターの飾りの線はスライドの側に数えない）
  ]}));
  assert.equal(PPTX_ROUGH_SHARE, 0.5);
  assert.deepEqual(deck.slides.map((s) => Number(s.roughShare.toFixed(3))), [0.5, 0.499, 0.867, 0, 1, 0.005, 0]);
  assert.deepEqual(roughSlides(deck), [1, 3], 'ちょうど半分は写し、半分の手前・埋め込み・非表示・小さな近似・文字だけはスライドの形');
  assert.deepEqual(roughSlides(openPptx(FIVE())), [], '架空の5枚（題名・箇条書き・表・画像・図形）は写しに切り替えない');
  assert.deepEqual(roughSlides(null), []);
});

test('FR-CORE-DATA-078 PDF の写しは非表示のスライドを抜いて書き出すので、表示するスライドの順にページを当てる。途中で切った・数が合わないときは結ばず、番号はスライドの番号として案内する', () => {
  const chart = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="枠"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
<p:xfrm><a:off x="0" y="${120 * E}"/><a:ext cx="${800 * E}" cy="${400 * E}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>`;
  const title = sp('題名', body(para(run('架空の推移'))), {spPr: `${xfrm(0, 0, 800, 100)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`});
  // 1 文字 / 2 非表示 / 3 グラフが主 / 4 非表示 / 5 グラフが主。写しは表示する3枚の3ページで、3枚目は2ページ目・5枚目は3ページ目
  const hidden = openPptx(buildPptx({slides: [{xml: title}, {xml: title, root: 'show="0"'}, {xml: title + chart}, {xml: title + chart, root: 'show="0"'}, {xml: title + chart}]}));
  assert.deepEqual(roughSlides(hidden), [3, 5]);
  assert.deepEqual(copyPageMap(hidden, 3), [0, 2, 4], 'ページ n のスライドの位置');
  assert.equal(copyPagesAligned(hidden, 3), true);
  assert.equal(copyNoteText(roughSlides(hidden), copyPageMap(hidden, 3)), 'グラフ・SmartArt・複雑な図形が主のページ: 2・3ページ目');
  // スライドの位置 → ページ。非表示のスライドは次の表示するスライドのページ
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => copyPageOfSlide([0, 2, 4], i)), [1, 2, 2, 3, 3]);
  assert.equal(copyPageOfSlide([0, 2], 3), 2, '後ろに表示するスライドが無ければ最後のページ');
  assert.equal(copyPageOfSlide(null, 0), null);
  // 数が合わない（非表示も書き出した PDF・別の PDF）・途中で切った・ページが無いときは結ばない
  for (const pages of [2, 4, 5, 0, 2.5, NaN]) assert.equal(copyPageMap(hidden, pages), null, String(pages));
  assert.equal(copyPageMap({...hidden, truncated: true}, 3), null, '途中で切った PowerPoint は結ばない');
  assert.equal(copyPageMap(null, 3), null);
  assert.equal(copyNoteText(roughSlides(hidden), null), 'グラフ・SmartArt・複雑な図形が主のスライド: 3・5枚目（スライドの番号。PDF ではページがずれます）');
  // 非表示が無ければ、スライドとページは同じ番号
  const plain = openPptx(buildPptx({slides: [{xml: title}, {xml: title + chart}]}));
  assert.deepEqual(copyPageMap(plain, 2), [0, 1]);
  assert.equal(copyPagesAligned(plain, 3), false, '数が違えば結ばない');
  assert.equal(copyNoteText([2], copyPageMap(plain, 2)), 'グラフ・SmartArt・複雑な図形が主のページ: 2ページ目');
});
