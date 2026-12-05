// 言語のガイド（AI が書く前に読む手引き。Markdown）を組み立てる純関数。
// 「欄の一覧」「言語に入れないもの」「小さな見本」は定義（JSON Schema）と言語の側の値から機械で作り、
// 「書く順番」「よくある誤り」は言語の側が手で書いた文をそのまま載せる。2つは見出しで分け、どちらがどちらかをガイドに書く。
import {summarizeJsonSchema} from './language-problems-model.mjs';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const cell = (text) => String(text ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
const withoutNull = (node) => {
  if (!Array.isArray(node?.anyOf)) return node;
  const others = node.anyOf.filter((option) => option.type !== 'null');
  return others.length === 1 ? {...others[0], description: node.description ?? others[0].description} : node;
};
const isTable = (node) => isObject(node) && node.type === 'object' && isObject(node.properties);
const objectOptions = (node) => (Array.isArray(node?.anyOf) && node.anyOf.every(isTable) ? node.anyOf : null);

function shortType(node) {
  const plain = withoutNull(node);
  const nullable = plain !== node || (Array.isArray(node?.anyOf) && node.anyOf.some((option) => option.type === 'null'));
  let text;
  if (isTable(plain)) text = 'オブジェクト（下の表）';
  else if (plain?.type === 'array' && isTable(plain.items)) text = 'オブジェクトの配列（下の表）';
  else if (plain?.type === 'array' && objectOptions(plain.items)) text = '下の表のどれかの形の配列';
  else return summarizeJsonSchema(node);
  return nullable ? `${text}か null` : text;
}

// オブジェクトの節ごとに表を作る。title は $ から始まる場所（配列の中は []）
function tables(node, title, out) {
  const required = new Set(node.required ?? []);
  out.push(`### ${title}`, '', node.description ? `${node.description}` : '', '', '| 欄 | 必ず書く | 形 | 意味 |', '|---|---|---|---|');
  const children = [];
  for (const [key, child] of Object.entries(node.properties)) {
    out.push(`| \`${key}\` | ${required.has(key) ? '必ず' : '省ける'} | ${cell(shortType(child))} | ${cell(withoutNull(child)?.description ?? child.description ?? '')} |`);
    const plain = withoutNull(child);
    if (isTable(plain)) children.push([plain, `${title}.${key}`]);
    else if (plain?.type === 'array' && isTable(plain.items)) children.push([plain.items, `${title}.${key}[]`]);
    else if (plain?.type === 'array' && objectOptions(plain.items)) {
      for (const option of objectOptions(plain.items)) children.push([option, `${title}.${key}[]（${String(option.description ?? '').split('（')[0].split('。')[0]}）`]);
    }
  }
  out.push('');
  for (const [child, childTitle] of children) tables(child, childTitle, out);
}

export function fieldTables(jsonSchema) {
  const out = [];
  if (isTable(jsonSchema)) tables(jsonSchema, '$', out);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// id・name・purpose は台帳の行、jsonSchema は定義から作った形、guide は言語の側の {steps, mistakes, checkNotes, notInLanguage, sample, definitionPath}
export function buildGuide({id, name, purpose, jsonSchema, guide}) {
  const [base] = id.split('/');
  const lines = [
    `# ${name}（${id}）`,
    '',
    purpose,
    '',
    `この文書は ${guide.definitionPath} の定義と手で書いた節から scripts/build-languages.mjs が作る。手で直さない。`,
    '「書く順番」「よくある誤り」は手で書いた節、「言語に入れないもの」「欄の一覧」「小さな見本」は定義から機械で作った節。',
    '',
    '## 確かめ方',
    '',
    `1. このガイドを読む（GET /api/languages/${id}/guide）`,
    `2. 形を取る（GET /api/languages/${id}/schema。JSON Schema）`,
    `3. 書いた JSON を確かめる（POST /api/languages/${id}/check。本文は書いた JSON そのもの。受け口は何も書かない）`,
    '4. 返ってきた problems を、path（場所）・message（何が悪いか）・allowed（何が許されるか）を読んで直し、problems が [] になるまで 3 に戻る',
    '5. problems が [] にならないものは入れない。直し方が分からなければ、推測で埋めずに人に聞く',
    ...(guide.checkNotes?.length ? ['', 'この言語の確かめ方の注意（手で書く節）:', '', ...guide.checkNotes.map((note) => `- ${note}`)] : []),
    '',
    '## 書く順番（手で書く節）',
    '',
    ...guide.steps.map((step, index) => `${index + 1}. ${step}`),
    '',
    '## よくある誤り（手で書く節）',
    '',
    ...guide.mistakes.map((mistake) => `- ${mistake}`),
    '',
    '## 言語に入れないもの（定義の隣の一覧から作る節）',
    '',
    ...guide.notInLanguage.map((item) => `- ${item}`),
    '',
    '## 欄の一覧（定義から作る節）',
    '',
    '「形」の欄の正規表現・選べる値は、定義の形（JSON Schema）と同じ。知らない欄は誤りになる。',
    '',
    fieldTables(jsonSchema),
    '',
    '## 小さな見本（架空。確かめるに通ると problems は []）',
    '',
    '```json',
    JSON.stringify(guide.sample, null, 2),
    '```',
    '',
    `版 ${id} の識別子は ${base} の版 ${id.split('/')[1]}。任意の欄を足しても版は変えない。必ず書く欄を足す・欄の意味を変えるときは版を上げる。`,
    '',
  ];
  return lines.join('\n');
}
