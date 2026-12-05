#!/usr/bin/env node
// 進捗報告会のデモ: 配信各社の5つの書式（架空）の売上報告書を、指定した月の分だけ xlsx に書き出す（当日に画面で取り込む3月分を代表へ渡すため）。
// 中身は scripts/seed-showcase-formats.mjs と同じ。外部へ接続しない。書き出す先は git に入れない（data/ か手元のフォルダ）。
// 使い方: node scripts/showcase-format-files.mjs [--month 2027-03] [--out data/showcase-formats]
import {mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {SHOWCASE_FORMATS, SHOWCASE_FORMAT_MONTHS, showcaseFormatWorkbook} from './seed-showcase-formats.mjs';

const option = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const month = option('--month', SHOWCASE_FORMAT_MONTHS.at(-1));
if (!SHOWCASE_FORMAT_MONTHS.includes(month)) throw new Error(`--month は ${SHOWCASE_FORMAT_MONTHS.join('・')} のどれかです`);
const out = resolve(option('--out', join(fileURLToPath(new URL('..', import.meta.url)), 'data', 'showcase-formats')));
mkdirSync(out, {recursive: true});
for (const format of SHOWCASE_FORMATS) {
  const book = showcaseFormatWorkbook(format, month);
  writeFileSync(join(out, book.fileName), book.bytes);
  console.log(`${format.label}: ${book.fileName}（正味 ${book.net.toLocaleString('ja-JP')}円）`);
}
console.log(`書き出しました: ${out}`);
