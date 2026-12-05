#!/usr/bin/env node
// 日々スケか台本の JSON と、staging に入れたあとの制作情報を欄ごとに照らす（読むだけ。何も書かない）。
// 会社ルートの plans/2026-11-27-data-accuracy-check.md の手順2〜4（精度 (b) 保存）。中身は日々スケが src/production/call-sheet-compare-model.mjs、
// 台本（--kind script。「まず登録」に送るシーンの一覧か {scenes: [...]}）が src/production/script-compare-model.mjs。
// 使い方:
//   node scripts/compare-call-sheets.mjs --source <JSON> --work-id <作品ID> [--kind call-sheet|script] [--org <組織の id>] [--with-values] [--json]
//   （トークンは環境変数 ON_STAGING_ACCESS_ID・ON_STAGING_ACCESS_SECRET。クラウドのセッションは Secret をプロキシが付ける）
// ・出すのは比べた欄の数・一致・不一致・欠けと、ずれた欄の場所（日付・S#・役の番号）と欄の名前だけ。値（人名・あらすじなど）は --with-values のときだけ
// 終了コード: 0 全部一致・1 ずれがある か受け口のエラー・2 使い方の誤り
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compareCallSheets, compareReportLines} from '../src/production/call-sheet-compare-model.mjs';
import {compareScript} from '../src/production/script-compare-model.mjs';
import {ORG_ID, accessToken, redact, selectOrgCookie} from './staging-access.mjs';
import {createStagingClient} from './import-call-sheets.mjs';

const KINDS = {'call-sheet': compareCallSheets, script: compareScript};

export function parseCompareArgs(argv) {
  const options = {withValues: false, json: false, kind: 'call-sheet'};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--with-values') options.withValues = true;
    else if (arg === '--json') options.json = true;
    else if (['--source', '--work-id', '--org', '--kind'].includes(arg) && argv[i + 1] && !argv[i + 1].startsWith('--')) options[arg.slice(2)] = argv[++i];
    else throw new Error(`知らない引数か値の無い引数: ${arg}`);
  }
  if (!options.source || !options['work-id']) throw new Error('--source と --work-id が要る');
  if (!ORG_ID.test(options['work-id'])) throw new Error('--work-id は作品の id（1以上の整数）');
  if (options.org && !ORG_ID.test(options.org)) throw new Error('--org は組織の id（1以上の整数）');
  if (!KINDS[options.kind]) throw new Error('--kind は call-sheet か script');
  return {...options, workId: Number(options['work-id'])};
}

export async function main(argv, {env = process.env, fetchImpl = fetch, stdout = console.log, stderr = console.error} = {}) {
  let options, token;
  try { options = parseCompareArgs(argv); token = accessToken(env); } catch (error) { stderr(error.message); return 2; }
  let source;
  try { source = JSON.parse(await readFile(resolve(options.source), 'utf8')); } catch (error) { stderr(`JSON を読めない: ${error.message}`); return 2; }
  try {
    const orgCookie = options.org ? await selectOrgCookie({token, orgId: options.org, fetchImpl}) : null;
    const call = createStagingClient({token, fetchImpl, orgCookie});
    const production = await call('GET', `/production?workId=${options.workId}`);
    let report;
    try { report = KINDS[options.kind](source, production, {withValues: options.withValues}); } catch (error) { stderr(`JSON の形が違う: ${error.message}`); return 2; }
    if (options.json) stdout(JSON.stringify(report, null, 1));
    else for (const line of compareReportLines(report)) stdout(line);
    return report.problems.length ? 1 : 0;
  } catch (error) {
    stderr(`止まった: ${redact(error.message, token)}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exitCode = await main(process.argv.slice(2));
