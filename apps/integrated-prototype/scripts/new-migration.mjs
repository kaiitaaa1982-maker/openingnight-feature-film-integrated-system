#!/usr/bin/env node
// 新しい移行ファイルを UTC の時刻つきの名前で作る。中身はコメントだけ。表の定義は人が書く。
// 適用済みの連番ファイルは触らない。本番・staging には当てない。
//   node scripts/new-migration.mjs <名前> [--dir <フォルダ>]
// 名前は英小文字で始める（英小文字・数字・_）。同じ分のファイルがあれば 1 分ずらす。
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chooseMigrationFileName } from './migration-names.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function createMigrationFile({ slug, dir = resolve(app, 'migrations'), date = new Date() } = {}) {
  if (!existsSync(dir)) throw new Error(`フォルダが無い: ${dir}`);
  const name = chooseMigrationFileName(slug, date, readdirSync(dir));
  const path = resolve(dir, name);
  writeFileSync(path, '-- 新しい移行。表の定義をここに書く。適用済みのファイルは書き換えない。\n', { flag: 'wx' });
  return path;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    let dir = resolve(app, 'migrations');
    let slug = '';
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '--dir') {
        dir = resolve(args[i + 1] ?? '');
        i += 1;
        continue;
      }
      if (args[i].startsWith('-')) throw new Error('使い方: node scripts/new-migration.mjs <名前> [--dir <フォルダ>]');
      if (slug) throw new Error('使い方: node scripts/new-migration.mjs <名前> [--dir <フォルダ>]');
      slug = args[i];
    }
    if (!slug) throw new Error('使い方: node scripts/new-migration.mjs <名前> [--dir <フォルダ>]');
    process.stdout.write(`${createMigrationFile({ slug, dir })}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
