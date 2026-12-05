// migrations/ のファイル名。適用済みの連番（0001_initial.sql）はそのまま残す。
// 新しいファイルは UTC の時刻（20261124T0800_名前.sql）。
// D1 の wrangler はファイル名の辞書順（UTF-16 の符号の順。ASCII ではバイト順）で当てる。
// 連番は 0 か 1 で始まり、時刻は 2026〜2099 年なので 2 で始まる。辞書順が「連番がすべて先、時刻があと」になる。
// この順にならない名前、同じ番号、同じ時刻は migrationNameProblems が落とす（test/database-rules.test.mjs）。
import { readdirSync } from 'node:fs';

const NUMBERED = /^(\d{4})_([a-z0-9_]+)\.sql$/;
const STAMPED = /^(\d{8})T(\d{4})_([a-z0-9_]+)\.sql$/;
// 版の印に記録されたファイル名。ディレクトリの検査より広い（既存の記録が大文字や . - を含んでも読める）。パスは受けない
export const RECORDED_MIGRATION_NAME = /^(?:\d{4}|\d{8}T\d{4})_[A-Za-z0-9_.-]+\.sql$/;

// 2026〜2099 年の実在する UTC。年 0〜99 を Date が 1900 年代に読み替えるので、年は文字のまま比べる
export function validTimestamp(day, hm) {
  if (!/^\d{8}$/.test(day) || !/^\d{4}$/.test(hm)) return false;
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(4, 6));
  const date = Number(day.slice(6, 8));
  const hour = Number(hm.slice(0, 2));
  const minute = Number(hm.slice(2, 4));
  if (year < 2026 || year > 2099 || month < 1 || month > 12 || hour > 23 || minute > 59) return false;
  const utc = new Date(Date.UTC(year, month - 1, date));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === date;
}

// 連番か時刻。どちらでもなければ null（名前の検査が理由を出す）
export function parseMigrationName(name) {
  const numbered = NUMBERED.exec(name);
  if (numbered) return { kind: 'numbered', name, key: numbered[1], number: Number(numbered[1]) };
  const stamped = STAMPED.exec(name);
  if (stamped && validTimestamp(stamped[1], stamped[2])) return { kind: 'timestamp', name, key: `${stamped[1]}T${stamped[2]}` };
  return null;
}

export const isMigrationFile = (name) => parseMigrationName(name) !== null;

// wrangler と同じ辞書順。並べ替えの関数は渡さない（localeCompare は環境で違いうる）
export function listMigrationFiles(dir) {
  return readdirSync(dir).filter(isMigrationFile).sort();
}

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// reservedMissing: 連番の欠番（ファイルが無くても連番とみなす番号）。時刻のファイルには使わない
export function migrationNameProblems(names, { reservedMissing = new Set() } = {}) {
  const problems = [];
  const parsed = [];
  for (const name of names) {
    const stamped = STAMPED.exec(name);
    if (stamped && !validTimestamp(stamped[1], stamped[2])) {
      problems.push(`${name}: 時刻は 2026 年から 2099 年の実在する UTC（YYYYMMDDTHHMM）にする`);
      continue;
    }
    const item = parseMigrationName(name);
    if (!item) {
      problems.push(`${name}: 名前は「4桁の番号_英小文字.sql」か「YYYYMMDDTHHMM_英小文字.sql」にする`);
      continue;
    }
    parsed.push(item);
  }
  const seenStamp = new Map();
  for (const item of parsed) {
    if (item.kind !== 'timestamp') continue;
    if (seenStamp.has(item.key)) problems.push(`${item.name}: 時刻 ${item.key} が ${seenStamp.get(item.key)} と重複`);
    else seenStamp.set(item.key, item.name);
  }
  const numbered = parsed.filter((item) => item.kind === 'numbered').sort((a, b) => a.number - b.number || byName(a, b));
  let expect = 1;
  for (const item of numbered) {
    const n = item.number;
    while (n > expect && reservedMissing.has(expect)) expect += 1;
    if (n !== expect) {
      problems.push(n < expect
        ? `${item.name}: 番号 ${item.key} が重複`
        : `${item.name}: ${String(expect).padStart(4, '0')} が抜けている`);
    }
    expect = n + 1;
  }
  // 辞書順で、連番の塊のあとに時刻が続くこと。時刻のキーは固定幅なので、辞書順と時刻の順は同じ
  let sawTime = false;
  let lastStamp = '';
  for (const item of [...parsed].sort(byName)) {
    if (item.kind === 'numbered') {
      if (sawTime) problems.push(`${item.name}: 連番が時刻つきの後ろにある（逆順）`);
    } else {
      sawTime = true;
      if (lastStamp && item.key < lastStamp) problems.push(`${item.name}: 時刻 ${item.key} が ${lastStamp} より前（逆順）`);
      lastStamp = item.key;
    }
  }
  return problems;
}

// 新しいファイルの名前。slug は英小文字で始める。date は UTC の分まで
export function migrationFileName(slug, date) {
  if (!/^[a-z][a-z0-9_]{0,79}$/.test(slug)) throw new Error('名前は英小文字で始める（英小文字・数字・_。80 文字まで）');
  const iso = date.toISOString();
  const day = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}`;
  const hm = `${iso.slice(11, 13)}${iso.slice(14, 16)}`;
  const name = `${day}T${hm}_${slug}.sql`;
  if (!parseMigrationName(name)) throw new Error('時刻の名前を作れない');
  return name;
}

// 同じ分のファイルがあれば、空いている次の分までずらす（同じ時刻の重複を自分では作らない）
export function chooseMigrationFileName(slug, date, existing) {
  const taken = new Set(existing);
  for (let i = 0; i < 24 * 60; i += 1) {
    const name = migrationFileName(slug, new Date(date.getTime() + i * 60_000));
    const key = name.slice(0, 13);
    const clash = [...taken].some((file) => file.startsWith(`${key}_`));
    if (!clash) return name;
  }
  throw new Error('空いている時刻が無い');
}
