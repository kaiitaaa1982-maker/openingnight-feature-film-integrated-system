#!/usr/bin/env node
// 台帳（src/languages/registry.mjs）の full の言語について、定義から形（JSON Schema）とガイド（Markdown）を作り、docs/languages/ に書く。
//   node scripts/build-languages.mjs           作り直して書く
//   node scripts/build-languages.mjs --check   書かずに比べ、古い・無いものがあれば終了コード1（test/languages.test.mjs も同じ比べ方をする）
// 定義・ガイドの手で書く節を直したら、これを流して生成物も同じコミットに入れる。生成物は手で直さない。
import {readFileSync, writeFileSync, mkdirSync, existsSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LANGUAGES} from '../src/languages/registry.mjs';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');

// 言語ごとの生成物 [{path, text}]
export function languageArtifacts(languages = LANGUAGES) {
  return languages.filter((language) => language.fit === 'full').flatMap((language) => [
    {path: language.artifacts.schema, text: `${JSON.stringify(language.jsonSchema(), null, 2)}\n`},
    {path: language.artifacts.guide, text: language.guide()},
  ]);
}

// 古い・無い生成物のパス。改行は LF にそろえてから比べる（Windows の作業場で CRLF にされても落ちない）
const lf = (text) => (text === null ? null : text.replace(/\r\n/g, '\n'));
export function staleArtifacts(artifacts = languageArtifacts(), read = (path) => (existsSync(join(app, path)) ? readFileSync(join(app, path), 'utf8') : null)) {
  return artifacts.filter((artifact) => lf(read(artifact.path)) !== artifact.text).map((artifact) => artifact.path);
}

export function main(argv, {stdout = console.log, stderr = console.error} = {}) {
  const check = argv.includes('--check');
  const artifacts = languageArtifacts();
  if (check) {
    const stale = staleArtifacts(artifacts);
    if (stale.length) { stderr(`生成物が定義と合わない（node scripts/build-languages.mjs で作り直す）: ${stale.join('、')}`); return 1; }
    stdout(`生成物は定義と合っている（${artifacts.length}件）`);
    return 0;
  }
  for (const artifact of artifacts) {
    mkdirSync(dirname(join(app, artifact.path)), {recursive: true});
    writeFileSync(join(app, artifact.path), artifact.text);
  }
  stdout(`書いた: ${artifacts.map((artifact) => artifact.path).join('、')}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
