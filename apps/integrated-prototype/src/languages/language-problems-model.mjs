// 言語の定義（zod）で本文の形を確かめ、誤りを「場所（JSON のパス）・何が悪いか・何が許されるか」にそろえる純関数。
// 誤りの文は AI が読んで直すためのもので、zod の英語の文（Invalid input など）は返さない。言語ごとの食い違いの検査は各言語の側に置く。
// 返す誤りは {path: [欄の名前か0から数えた位置…], message: 何が悪いか, allowed: 何が許されるか}。path の文字の形は pathText。
import {z} from './zod.mjs';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const VALUE_MAX_LENGTH = 60;
const VALUE_MAX_DEPTH = 20;
const VALUE_MAX_NODES = 2000;

// 誤りの文に載せる値の文字。例外を出さない。深すぎる・大きすぎる値は中身を出さず、長い文字は切る
export function valueText(value) {
  if (value === undefined) return '（無い）';
  if (value !== null && typeof value === 'object') {
    const stack = [[value, 1]];
    let nodes = 0;
    while (stack.length) {
      const [node, depth] = stack.pop();
      if (depth > VALUE_MAX_DEPTH) return '（深すぎて表示できない）';
      if ((nodes += 1) > VALUE_MAX_NODES) return '（大きすぎて表示できない）';
      for (const child of Object.values(node)) if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
    }
  }
  let text;
  try { text = JSON.stringify(value) ?? String(value); } catch { return '（表示できない値）'; }
  return text.length > VALUE_MAX_LENGTH ? `${text.slice(0, VALUE_MAX_LENGTH)}…（${text.length}字）` : text;
}

// $ から始まる JSON のパス。配列の位置は0から（例 $.sheets[0].rows[2].cast）。英字の名前でない欄は ["…"] で書く
export function pathText(segments = []) {
  return segments.reduce((text, segment) => {
    if (typeof segment === 'number') return `${text}[${segment}]`;
    return IDENTIFIER.test(segment) ? `${text}.${segment}` : `${text}[${JSON.stringify(segment)}]`;
  }, '$');
}

export const startsWithPath = (path, prefix) => prefix.length <= path.length && prefix.every((segment, index) => path[index] === segment);

export function valueAt(value, segments) {
  let current = value;
  for (const segment of segments) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

const kindOf = (schema) => schema?.def?.type;
const unwrapped = (schema) => (['optional', 'nullable', 'default', 'readonly'].includes(kindOf(schema)) ? unwrapped(schema.def.innerType) : schema);

// 選べる形（union）のどれを書いたつもりかを、必ず書く欄に null でない値がいくつそろっているかで選ぶ（同じ数なら先の形）。オブジェクトでなければ null
export function chooseOption(options, value) {
  if (!isObject(value)) return null;
  let best = null, bestScore = 0;
  options.forEach((option, index) => {
    const shape = unwrapped(option)?.shape;
    if (!shape) return;
    const required = Object.entries(shape).filter(([, field]) => kindOf(field) !== 'optional').map(([key]) => key);
    const score = required.filter((key) => value[key] !== undefined && value[key] !== null).length;
    if (score > bestScore) { best = index; bestScore = score; }
  });
  return best;
}

// 本文の場所 segments に当たる定義の部分。選べる形は本文の値から選ぶ（keepUnion のときは最後の選べる形を選ばずに返す）。定義に無い場所は null
export function schemaAt(schema, segments, document, {keepUnion = false} = {}) {
  let current = schema;
  for (let index = 0; index <= segments.length; index += 1) {
    const raw = current;
    current = unwrapped(current);
    if (keepUnion && index === segments.length) return current;
    if (kindOf(current) !== 'union' && index === segments.length) return raw; // null か省けるかを「許される値」に残す
    if (kindOf(current) === 'union') {
      const choice = chooseOption(current.options, valueAt(document, segments.slice(0, index)));
      if (choice === null) return index === segments.length ? current : null;
      current = unwrapped(current.options[choice]);
    }
    if (index === segments.length) return current;
    const segment = segments[index];
    const kind = kindOf(current);
    if (kind === 'object') current = current.shape[segment];
    else if (kind === 'array') current = current.element;
    else if (kind === 'record') current = current.valueType;
    else return null;
    if (!current) return null;
  }
  return current;
}

const typeName = (value) => {
  if (value === undefined) return '無い';
  if (value === null) return 'null';
  if (Array.isArray(value)) return '配列';
  return {string: '文字', number: '数', boolean: 'true か false', object: 'オブジェクト'}[typeof value] ?? typeof value;
};

const orNull = (text) => `${text}${/[!-~]$/.test(text) ? ' ' : ''}か null`;

// JSON Schema の1つの節を「何が許されるか」の短い文にする
export function summarizeJsonSchema(node) {
  if (!isObject(node)) return '';
  if (Array.isArray(node.anyOf)) {
    const others = node.anyOf.filter((option) => option.type !== 'null');
    const text = others.length === 1 ? summarizeJsonSchema(others[0])
      : `次のどれか: ${others.map((option, index) => `(${index + 1}) ${summarizeJsonSchema(option)}`).join(' ')}`;
    return others.length < node.anyOf.length ? orNull(text) : text;
  }
  if (Array.isArray(node.type)) {
    const types = node.type.filter((type) => type !== 'null');
    const text = types.map((type) => summarizeJsonSchema({...node, type})).join('か');
    return types.length < node.type.length ? orNull(text) : text;
  }
  if (typeof node.title === 'string') return node.title; // 正規表現の代わりに、定義が持つ人の読める形の名前
  if (Array.isArray(node.enum)) return `${node.enum.map((value) => JSON.stringify(value)).join('・')} のどれか`;
  if (Object.hasOwn(node, 'const')) return JSON.stringify(node.const);
  const examples = Array.isArray(node.examples) && node.examples.length ? `（例 ${node.examples.map((value) => JSON.stringify(value)).join('・')}）` : '';
  if (node.type === 'string') {
    if (node.pattern) return `形が ${node.pattern} の文字${examples}`;
    return `${node.minLength >= 1 ? '空でない文字' : '文字'}${examples}`;
  }
  if (node.type === 'number' || node.type === 'integer') {
    const kind = node.type === 'integer' ? '整数' : '数';
    return `${node.minimum !== undefined ? `${node.minimum} 以上の` : ''}${kind}${examples}`;
  }
  if (node.type === 'boolean') return 'true か false';
  if (node.type === 'null') return 'null';
  if (node.type === 'array') return `${summarizeJsonSchema(node.items)}の配列${node.minItems ? `（${node.minItems}個以上）` : ''}`;
  if (node.type === 'object') {
    if (isObject(node.properties)) {
      const required = node.required ?? [];
      return `オブジェクト（使える欄: ${Object.keys(node.properties).join('・')}${required.length ? `。必ず書く欄: ${required.join('・')}` : ''}）`;
    }
    if (isObject(node.additionalProperties)) return `{名前: ${summarizeJsonSchema(node.additionalProperties)}} の形のオブジェクト`;
    return 'オブジェクト';
  }
  return '';
}

export const allowedOf = (schema) => (schema ? summarizeJsonSchema(z.toJSONSchema(schema, {unrepresentable: 'any'})) : null);

function sizeMessage(issue, word) {
  const bound = issue.code === 'too_small' ? issue.minimum : issue.maximum;
  if (issue.origin === 'string') return issue.code === 'too_small' && bound === 1 ? '空にしない' : `${bound}文字${word}にする`;
  if (issue.origin === 'array' || issue.origin === 'set') return `${bound}個${word}にする`;
  return `${bound}${word}にする`;
}

function translate(issue, base, schema, document, out) {
  const path = [...base, ...issue.path];
  const value = valueAt(document, path);
  const allowedHere = () => allowedOf(schemaAt(schema, path, document));
  switch (issue.code) {
    case 'invalid_union': {
      const node = schemaAt(schema, path, document, {keepUnion: true});
      const options = kindOf(unwrapped(node)) === 'union' ? unwrapped(node).options : null;
      const choice = options ? chooseOption(options, value) : null;
      if (choice !== null && Array.isArray(issue.errors?.[choice])) {
        for (const inner of issue.errors[choice]) translate(inner, path, schema, document, out);
        return;
      }
      out.push({path, message: 'どの形にも合わない', allowed: allowedHere()});
      return;
    }
    case 'unrecognized_keys': {
      const allowed = Object.keys(unwrapped(schemaAt(schema, path, document))?.shape ?? {});
      for (const key of issue.keys) {
        out.push({path: [...path, key], message: `知らない欄「${key}」がある。この言語に無い欄は書かない`, allowed: allowed.length ? `使える欄: ${allowed.join('・')}` : null});
      }
      return;
    }
    case 'invalid_type':
      out.push({path, message: value === undefined ? '必ず書く欄がない' : `型が違う（いまは${typeName(value)}）`, allowed: allowedHere()});
      return;
    case 'invalid_value':
      out.push({path, message: `値 ${valueText(value)} は使えない`, allowed: allowedHere()});
      return;
    case 'too_small':
      out.push({path, message: sizeMessage(issue, issue.inclusive === false ? 'より多く' : '以上'), allowed: allowedHere()});
      return;
    case 'too_big':
      out.push({path, message: sizeMessage(issue, issue.inclusive === false ? 'より少なく' : '以下'), allowed: allowedHere()});
      return;
    case 'invalid_format':
      out.push({path, message: `形が違う（いまは ${valueText(value)}）`, allowed: allowedHere()});
      return;
    case 'invalid_key':
      out.push({path, message: '名前の形が違う', allowed: allowedHere()});
      return;
    default:
      out.push({path, message: '形が違う', allowed: allowedHere()});
  }
}

// 定義に通して、誤りを場所・何が悪いか・何が許されるかの一覧にする（問題が無ければ []）
export function shapeProblems(schema, document) {
  const result = schema.safeParse(document);
  if (result.success) return [];
  const out = [];
  for (const issue of result.error.issues) translate(issue, [], schema, document, out);
  return out;
}
