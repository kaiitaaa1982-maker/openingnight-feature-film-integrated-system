// 言語の共通の入口（docs/rules/ai-languages.md）。台帳（registry.mjs）を引いて動き、言語ごとの受け口は作らない。
//   GET  /api/languages                         台帳の一覧
//   GET  /api/languages/:name/:version/guide    ガイド（Markdown）。full の言語だけ
//   GET  /api/languages/:name/:version/schema   形（JSON Schema）。full の言語だけ
//   POST /api/languages/:name/:version/check    確かめるだけ。本文は書いた JSON そのもの。問題の一覧と、人が見るもの（needsPerson）の一覧を返す
// どれもログインした人とサービストークン（AI）の両方が、役割を問わずに呼べる。DB・原本の置き場・ログに何も書かず、組織の行も読まない。
import {languageRow, LANGUAGES, checkDocument, needsPersonOf} from './registry.mjs';

// 確かめるだけの本文の上限（日々スケなら数十枚分）。API 全体の上限（512KB）より小さく、受け口で先に断る
export const CHECK_MAX_BYTES = 256 * 1024;

// languages は台帳（試験は台帳の行を差し替えた一覧を渡せる）
export function registerLanguageRoutes(app, {bad, languages = LANGUAGES}) {
  const languageOf = (c) => languages.find((language) => language.id === `${c.req.param('name')}/${c.req.param('version')}`) ?? null;
  const unknown = (c) => bad(c, `台帳に無い言語です（${c.req.param('name')}/${c.req.param('version')}）。GET /api/languages で一覧を見てください`, 404);
  const notYet = (c, language, what) => c.json({ok: false, error: `${language.id} の${what}はまだ無い（台帳に載せただけの言語）。確かめるだけ（POST /api/languages/${language.id}/check）は使える`,
    id: language.id, fit: language.fit}, 404);

  app.get('/api/languages', (c) => c.json({ok: true, languages: languages.map(languageRow)}));

  app.get('/api/languages/:name/:version/guide', (c) => {
    const language = languageOf(c);
    if (!language) return unknown(c);
    if (language.fit !== 'full') return notYet(c, language, 'ガイド');
    return c.body(language.guide(), 200, {'content-type': 'text/markdown; charset=utf-8'});
  });

  app.get('/api/languages/:name/:version/schema', (c) => {
    const language = languageOf(c);
    if (!language) return unknown(c);
    if (language.fit !== 'full') return notYet(c, language, '形（JSON Schema）');
    return c.body(JSON.stringify(language.jsonSchema()), 200, {'content-type': 'application/schema+json; charset=utf-8'});
  });

  app.post('/api/languages/:name/:version/check', async (c) => {
    const language = languageOf(c);
    if (!language) return unknown(c);
    const text = await c.req.text();
    if (new TextEncoder().encode(text).byteLength > CHECK_MAX_BYTES) return bad(c, `確かめる本文は ${CHECK_MAX_BYTES / 1024}KB までです。枚を分けて確かめてください`, 413);
    let document;
    // 読めない本文の中身は返さない・残さない（位置だけを言う）
    try { document = JSON.parse(text); } catch { return bad(c, '本文が JSON として読めません。書いた JSON をそのまま送ってください', 400); }
    let problems, needsPerson;
    // どの言語の確かめる関数が投げても 500 にしない。本文の断片・例外の文・スタックは応答にもログにも出さない
    try { problems = await checkDocument(language, document); needsPerson = await needsPersonOf(language, document); } catch {
      return c.json({ok: false, error: `${language.id} の確かめる途中で止まった。本文を見本（${language.sample}）の形に近づけて送り直す`, id: language.id}, 422);
    }
    // valid は形の誤りが無いことだけ。人が見るもの（needsPerson）があっても valid は変えず、版や取り込みにする前に人が見る
    return c.json({ok: true, id: language.id, fit: language.fit, valid: problems.length === 0, firstProblemOnly: language.firstProblemOnly, problems, needsPerson});
  });
}
