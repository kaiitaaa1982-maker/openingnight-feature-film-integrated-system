#!/usr/bin/env node
// 言語の評価セットで「AI が1回目で通った率」を機械で数える道具（docs/rules/ai-languages.md の「測る」）。AI を呼ぶ所は持たない。
// 評価セットの置き場は台帳（src/languages/registry.mjs）の eval の欄。中身は cases.json（正解と紙面の付け足し）・eval.mjs（紙面の作り方・事実の比べ方・
// AI に渡す依頼の見出し promptTitle〈無ければ言語の識別子だけの見出し〉。言語ごとに持つ）・
// papers/<番号>.txt（正解から作った問題の紙面。生成物）・results/（測った記録）。
//
//   node scripts/eval-language.mjs build [--check] [--language call-sheet/1]        問題の紙面を作り直す（--check は比べるだけ。古ければ終了コード1）
//   node scripts/eval-language.mjs prompt --case 03 [--language call-sheet/1]       AI に渡すもの（指示・ガイド・形・紙面）を出す。正解と採点の決まりは出さない
//   node scripts/eval-language.mjs score --answers <フォルダ> [--json] [--model <名前> --record [--date YYYY-MM-DD]]
//        答えのフォルダの <番号>.json を採点する。--record は results/<日付>-<モデル>-<ガイドの指紋の頭8字>.json に記録を書く（ガイドを直して同じ日に測り直しても、前の記録が残る）
// 終了コード: 0 済んだ・1 生成物が古い・2 使い方の誤り
import {readFileSync, writeFileSync, mkdirSync, existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {findLanguage} from '../src/languages/registry.mjs';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const lf = (text) => text.replace(/\r\n/g, '\n');

export async function loadEval(id = 'call-sheet/1') {
  const language = findLanguage(id);
  if (!language?.eval) throw new Error(`評価セットの無い言語です（${id}）`);
  const dir = join(app, language.eval);
  const {cases} = JSON.parse(readFileSync(join(dir, 'cases.json'), 'utf8'));
  const parts = await import(pathToFileURL(join(dir, 'eval.mjs')).href);
  return {language, dir, cases, parts};
}

export const paperPath = (dir, id) => join(dir, 'papers', `${id}.txt`);

// 問題の紙面（生成物）[{path, text}]
export function paperArtifacts({dir, cases, parts}) {
  return cases.map((testCase) => ({path: paperPath(dir, testCase.id), text: `${parts.paperOf(testCase)}\n`.replace(/\n+$/, '\n')}));
}

export function stalePapers(artifacts) {
  return artifacts.filter((a) => !existsSync(a.path) || lf(readFileSync(a.path, 'utf8')) !== a.text).map((a) => a.path);
}

// ガイドと形の指紋（どの版のガイドで測ったか）
export function guideHash(language) {
  return createHash('sha256').update(language.guide()).update('\n').update(JSON.stringify(language.jsonSchema())).digest('hex').slice(0, 16);
}

export function promptFor({language, cases, dir, parts}, caseId) {
  const testCase = cases.find((c) => c.id === caseId);
  if (!testCase) throw new Error(`問題 ${caseId} がありません（${cases.map((c) => c.id).join('・')}）`);
  return [
    parts.promptTitle ?? `# 依頼: 紙面を、言語 ${language.id} の JSON に起こす`,
    '',
    '- 下の「紙面」を読んで、JSON を1つだけ書く。説明の文は付けず、JSON だけを返す',
    `- 確かめる受け口（POST /api/languages/${language.id}/check）は呼ばない（1回目に書いたものを数えるため）`,
    '- 形と欄の意味は、下の「ガイド」と「形（JSON Schema）」に従う',
    '',
    '## ガイド',
    '',
    language.guide(),
    '## 形（JSON Schema）',
    '',
    '```json',
    JSON.stringify(language.jsonSchema(), null, 2),
    '```',
    '',
    '## 紙面',
    '',
    '```text',
    lf(readFileSync(paperPath(dir, testCase.id), 'utf8')).trimEnd(),
    '```',
    '',
  ].join('\n');
}

const normalizedPath = (path) => String(path ?? '').replace(/\[\d+\]/g, '[]');

// 1問の採点。text は答えのファイルの中身（無ければ null）
export async function scoreCase({language, parts}, testCase, text) {
  if (text === null) return {id: testCase.id, title: testCase.title, status: '答え無し', passed: false, factsMatched: false, problems: [], factDiffs: []};
  let answer;
  try { answer = JSON.parse(lf(text).replace(/^﻿/, '')); } catch {
    return {id: testCase.id, title: testCase.title, status: 'JSON でない', passed: false, factsMatched: false, problems: [], factDiffs: []};
  }
  const problems = (await language.check(answer)).map((p) => ({path: p.path, message: p.message}));
  const factDiffs = parts.compareFacts(answer, testCase.answer, {forbidden: testCase.forbidden || []});
  const passed = problems.length === 0;
  return {id: testCase.id, title: testCase.title, status: passed ? (factDiffs.length ? '通ったが事実が違う' : '通った') : '通らない',
    passed, factsMatched: passed && factDiffs.length === 0, problems, factDiffs};
}

export async function scoreAll(loaded, readAnswer) {
  const results = [];
  for (const testCase of loaded.cases) results.push(await scoreCase(loaded, testCase, readAnswer(testCase.id)));
  const counts = new Map();
  for (const result of results) for (const p of result.problems) {
    const key = `${normalizedPath(p.path)}\u0000${p.message}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const topProblems = [...counts].map(([key, count]) => { const [path, message] = key.split('\u0000'); return {path, message, count}; })
    .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path));
  return {
    language: loaded.language.id, guideHash: guideHash(loaded.language), total: results.length,
    answered: results.filter((r) => r.status !== '答え無し').length,
    passed: results.filter((r) => r.passed).length,
    factsMatched: results.filter((r) => r.factsMatched).length,
    topProblems, cases: results,
  };
}

export function scoreTable(summary) {
  const lines = [
    `言語 ${summary.language}（ガイドの指紋 ${summary.guideHash}）`,
    `1回目で通った ${summary.passed}/${summary.total}　事実まで合った ${summary.factsMatched}/${summary.total}　答えがあった ${summary.answered}/${summary.total}`,
    '', '| 問題 | 結果 | 誤り | 事実の違い | 何を試す問題か |', '|---|---|---|---|---|',
    ...summary.cases.map((r) => `| ${r.id} | ${r.status} | ${r.problems.length} | ${r.factDiffs.join('・') || '—'} | ${r.title} |`),
  ];
  if (summary.topProblems.length) lines.push('', '誤りの種類（多い順）', ...summary.topProblems.map((p) => `- ${p.count}件 ${p.path} ${p.message}`));
  return lines.join('\n');
}

export function recordOf(summary, {model, date}) {
  return {date, model, language: summary.language, guideHash: summary.guideHash, total: summary.total, passed: summary.passed, factsMatched: summary.factsMatched,
    answered: summary.answered, failedCases: summary.cases.filter((r) => !r.factsMatched).map((r) => r.id)};
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {command, language: 'call-sheet/1', check: false, json: false, record: false};
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (['--check', '--json', '--record'].includes(flag)) { options[flag.slice(2)] = true; continue; }
    const value = rest[i + 1];
    if (!['--language', '--case', '--answers', '--model', '--date'].includes(flag) || !value || value.startsWith('--')) throw new Error(`わからない指定: ${flag}`);
    options[flag.slice(2)] = value; i += 1;
  }
  if (!['build', 'prompt', 'score'].includes(command)) throw new Error('使い方: build [--check]・prompt --case <番号>・score --answers <フォルダ>');
  if (command === 'prompt' && !options.case) throw new Error('--case（問題の番号）を指定してください');
  if (command === 'score' && !options.answers) throw new Error('--answers（答えの JSON を置いたフォルダ）を指定してください');
  if (options.record && (!options.model || !/^[A-Za-z0-9._:-]{1,80}$/.test(options.model))) throw new Error('--record には --model（英数字と . _ : - の名前）が要る');
  if (options.date && !/^\d{4}-\d\d-\d\d$/.test(options.date)) throw new Error('--date は YYYY-MM-DD');
  return options;
}

// resultsDir は記録の置き場（試験は一時のフォルダを渡す。既定は評価セットの results/）
export async function main(argv, {stdout = console.log, stderr = console.error, today = () => new Date().toISOString().slice(0, 10), resultsDir = null} = {}) {
  let options;
  try { options = parseArgs(argv); } catch (error) { stderr(error.message); return 2; }
  let loaded;
  try { loaded = await loadEval(options.language); } catch (error) { stderr(error.message); return 2; }
  if (options.command === 'build') {
    const artifacts = paperArtifacts(loaded);
    if (options.check) {
      const stale = stalePapers(artifacts);
      if (stale.length) { stderr(`問題の紙面が正解と合わない（node scripts/eval-language.mjs build で作り直す）: ${stale.length}件`); return 1; }
      stdout(`問題の紙面は正解と合っている（${artifacts.length}件）`);
      return 0;
    }
    mkdirSync(join(loaded.dir, 'papers'), {recursive: true});
    for (const artifact of artifacts) writeFileSync(artifact.path, artifact.text);
    stdout(`書いた: 問題の紙面 ${artifacts.length}件`);
    return 0;
  }
  if (options.command === 'prompt') {
    try { stdout(promptFor(loaded, options.case)); return 0; } catch (error) { stderr(error.message); return 2; }
  }
  const folder = resolve(options.answers);
  const summary = await scoreAll(loaded, (id) => (existsSync(join(folder, `${id}.json`)) ? readFileSync(join(folder, `${id}.json`), 'utf8') : null));
  stdout(options.json ? JSON.stringify(summary, null, 2) : scoreTable(summary));
  if (options.record) {
    const record = recordOf(summary, {model: options.model, date: options.date ?? today()});
    const path = join(resultsDir ?? join(loaded.dir, 'results'), `${record.date}-${record.model}-${record.guideHash.slice(0, 8)}.json`);
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
    stdout(`記録した: ${path.startsWith(app) ? path.slice(app.length + 1) : path}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
