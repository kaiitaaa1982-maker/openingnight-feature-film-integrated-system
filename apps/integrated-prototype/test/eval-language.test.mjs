// 言語の評価セット（eval/languages/call-sheet-1/）と採点の道具（scripts/eval-language.mjs）。期待値は docs/requirements/core/ai-languages.md の
// FR-CORE-LANG-008〜010 と docs/rules/ai-languages.md の「測る」から。データは架空。AI は呼ばない（答えは試験の中で正解から作る）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkCallSheetJson} from '../src/production/call-sheet-source-check.mjs';
import {findLanguage} from '../src/languages/registry.mjs';
import {checkRoyaltyDeal} from '../src/royalty/royalty-deal-model.mjs';
import {ROYALTY_CATEGORIES} from '../src/royalty/royalty-model.mjs';
import {parseClause} from '../eval/languages/royalty-deal-1/eval.mjs';
import {loadEval, paperArtifacts, stalePapers, scoreAll, scoreTable, promptFor, guideHash, main} from '../scripts/eval-language.mjs';

const loaded = await loadEval('call-sheet/1');
const {cases, parts} = loaded;
const answers = (change = () => {}) => {
  const map = new Map(cases.map((c) => [c.id, structuredClone(c.answer)]));
  change(map);
  return (id) => (map.has(id) ? (typeof map.get(id) === 'string' ? map.get(id) : JSON.stringify(map.get(id))) : null);
};
const byId = (summary, id) => summary.cases.find((c) => c.id === id);
const FIELD_NAMES = ['projectCode', 'workCode', 'characters', 'locations', 'sheets', 'weekday', 'sunrise', 'sunset', 'stamp', '"slot"', 'again', 'calls', 'placeNote', 'dnLabel', 'green_room'];

test('FR-CORE-LANG-008 評価セットは架空の20本で、正解はどれも確かめる関数で問題0、何を試す問題かを1行ずつ持つ', () => {
  assert.equal(findLanguage('call-sheet/1').eval, 'eval/languages/call-sheet-1');
  assert.deepEqual(cases.map((c) => c.id), Array.from({length: 20}, (_, i) => String(i + 1).padStart(2, '0')));
  for (const c of cases) {
    assert.ok(typeof c.title === 'string' && c.title.length > 4, c.id);
    assert.deepEqual(checkCallSheetJson(c.answer), [], c.id);
    // 架空と分かる名前だけ（作品・演じる人・ロケ地に「架空」が入る）
    assert.match(c.answer.work.workTitle, /架空/, c.id);
    for (const ch of c.answer.characters) if (ch.actor) assert.match(ch.actor, /^架空 /, `${c.id} ${ch.name}`);
    for (const l of c.answer.locations) assert.match(l.name, /架空/, `${c.id} ${l.name}`);
    for (const l of c.answer.locations) if (l.address) assert.match(l.address, /^架空県架空市/, `${c.id} ${l.address}`);
    // 写してはいけないものは、紙面に実際に出ていて、正解には入っていない
    const paper = parts.paperOf(c);
    for (const token of c.forbidden) {
      assert.ok(paper.includes(token) || paper.includes(token.replace(/(\d)(\d{3})$/, '$1,$2')), `${c.id} ${token}`);
      assert.ok(!JSON.stringify(c.answer).includes(token), `${c.id} ${token}`);
    }
  }
  // 難しさを散らす: 複数日・同じ日の仮と決・5種の帯・2回目・グループ・時刻の無い入り・日の出・演者未定・お金や車両・24時を越える時刻
  const all = cases.map((c) => c.answer);
  assert.ok(all.some((a) => new Set(a.sheets.map((s) => s.date)).size >= 3));
  assert.ok(all.some((a) => a.sheets.length === 2 && a.sheets[0].date === a.sheets[1].date && a.sheets[0].stamp !== a.sheets[1].stamp));
  assert.deepEqual([...new Set(all.flatMap((a) => a.sheets.flatMap((s) => s.rows.filter((r) => r.slot).map((r) => r.slot))))].sort(), ['meal', 'move', 'other', 'prep', 'wrap']);
  assert.ok(all.some((a) => a.sheets.some((s) => s.rows.some((r) => r.again))));
  assert.ok(all.some((a) => a.sheets.some((s) => s.calls.some((c) => c.who.some((w) => w.startsWith('@'))))));
  assert.ok(all.some((a) => a.sheets.some((s) => s.calls.some((c) => c.time === null))));
  assert.ok(all.some((a) => a.sheets.some((s) => s.sunrise)));
  assert.ok(all.some((a) => a.characters.some((c) => c.actor === null)));
  assert.ok(cases.filter((c) => c.forbidden.length).length >= 3);
  assert.ok(cases.some((c) => c.paper.hideNotes && parts.paperOf(c).includes('24:30〜25:30')));
});

test('FR-CORE-LANG-008 問題の紙面は正解から作った生成物で、JSON の欄名を使わず、正解を変えると古いと分かる', async () => {
  assert.deepEqual(stalePapers(paperArtifacts(loaded)), []);
  for (const c of cases) {
    const paper = await readFile(join(loaded.dir, 'papers', `${c.id}.txt`), 'utf8');
    for (const name of FIELD_NAMES) assert.ok(!paper.includes(name), `${c.id} ${name}`);
    // 紙面の時刻は先頭の0を落とす（JSON の 09:00 は紙面で 9:00）
    assert.doesNotMatch(paper, /\| 0\d:\d\d/, c.id);
  }
  const changed = cases.map((c) => (c.id === '05' ? {...c, answer: {...c.answer, sheets: [{...c.answer.sheets[0], stamp: '決'}]}} : c));
  assert.deepEqual(stalePapers(paperArtifacts({...loaded, cases: changed})), [join(loaded.dir, 'papers', '05.txt')]);
});

test('FR-CORE-LANG-009 正解そのものを答えにすると 20/20、key を付け替えても名前でつなぐので事実は合う', async () => {
  const perfect = await scoreAll(loaded, answers());
  assert.deepEqual([perfect.total, perfect.answered, perfect.passed, perfect.factsMatched], [20, 20, 20, 20]);
  assert.deepEqual(perfect.topProblems, []);
  assert.equal(perfect.guideHash, guideHash(findLanguage('call-sheet/1')));
  const renamed = await scoreAll(loaded, answers((map) => {
    const doc = map.get('06');
    const rename = (key) => (key.startsWith('@') ? key : `x_${key}`);
    doc.characters.forEach((c) => { c.key = rename(c.key); });
    doc.groups['架空楽団'] = doc.groups['架空楽団'].map(rename);
    doc.locations.forEach((l) => { l.key = `p_${l.key}`; });
    for (const sheet of doc.sheets) {
      sheet.rows.forEach((r) => { if (r.cast) r.cast = r.cast.map(rename); });
      sheet.calls.forEach((c) => { c.who = c.who.map(rename); if (c.place) c.place = `p_${c.place}`; });
    }
  }));
  assert.deepEqual(byId(renamed, '06'), {...byId(perfect, '06')});
});

test('FR-CORE-LANG-009 壊した答えはそれぞれ期待どおりに減点される（知らない欄・無い曜日・null を埋めた・お金を写した・答え無し・JSON でない）', async () => {
  const summary = await scoreAll(loaded, answers((map) => {
    map.get('01').sheets[0].lunchBoxes = 20;                          // 知らない欄 → 通らない
    map.get('02').sheets[1].weekday = '月';                           // 曜日が日付と合わない → 通らない
    map.get('09').characters.find((c) => c.name === '店主').actor = '架空 店主役'; // null にすべき所を埋めた → 通るが事実が違う
    map.get('10').sheets[0].notes = ['出演料: 架空 十五男 50,000円（税別）'];    // お金を写した → 通るが事実が違う
    map.get('04').sheets[0].rows.splice(1, 1);                         // 行が足りない → 通るが事実が違う
    map.delete('15');                                                  // 答え無し
    map.set('16', '{"work": ');                                        // JSON でない
  }));
  assert.deepEqual([summary.answered, summary.passed, summary.factsMatched], [19, 16, 13]);
  assert.equal(byId(summary, '01').status, '通らない');
  assert.deepEqual(byId(summary, '01').problems.map((p) => p.path), ['$.sheets[0].lunchBoxes']);
  assert.equal(byId(summary, '02').status, '通らない');
  assert.deepEqual(byId(summary, '02').problems.map((p) => p.path), ['$.sheets[1].weekday']);
  assert.equal(byId(summary, '09').status, '通ったが事実が違う');
  assert.deepEqual(byId(summary, '09').factDiffs, ['役「店主」の演じる人（無いのに埋めた）']);
  assert.deepEqual(byId(summary, '10').factDiffs, ['写してはいけないもの「50,000」', '写してはいけないもの「出演料」']);
  assert.deepEqual(byId(summary, '04').factDiffs.slice(0, 1), ['1枚目の行数（6／7）']);
  assert.equal(byId(summary, '15').status, '答え無し');
  assert.equal(byId(summary, '16').status, 'JSON でない');
  assert.deepEqual(summary.topProblems.map((p) => [p.path, p.count]), [['$.sheets[].lunchBoxes', 1], ['$.sheets[].weekday', 1]]);
  const table = scoreTable(summary);
  assert.match(table, /1回目で通った 16\/20　事実まで合った 13\/20　答えがあった 19\/20/);
  assert.match(table, /\| 15 \| 答え無し \|/);
});

test('FR-CORE-LANG-010 AI に渡すものは指示・ガイド・形・その問題の紙面だけで、正解・ほかの問題・採点の決まりを含めない', () => {
  const prompt = promptFor(loaded, '03');
  const language = findLanguage('call-sheet/1');
  assert.ok(prompt.includes(language.guide()));
  assert.ok(prompt.includes(JSON.stringify(language.jsonSchema(), null, 2)));
  assert.ok(prompt.includes(readFileSync(join(loaded.dir, 'papers', '03.txt'), 'utf8').trimEnd()));
  assert.match(prompt, /JSON を1つだけ書く/);
  assert.match(prompt, /確かめる受け口（POST \/api\/languages\/call-sheet\/1\/check）は呼ばない/);
  for (const c of cases) {
    assert.ok(!prompt.includes(c.title), `${c.id} の何を試すか`);
    if (c.id !== '03') assert.ok(!prompt.includes(c.answer.work.workTitle), `${c.id} の紙面`);
  }
  assert.ok(!prompt.includes(JSON.stringify(cases[2].answer)));
  assert.doesNotMatch(prompt, /forbidden|compareFacts|factsOf/);
  assert.throws(() => promptFor(loaded, '99'), /問題 99 がありません/);
});

test('FR-CORE-LANG-010 score --record は日付・モデル・ガイドの指紋・数を記録し、build --check は紙面が合えば 0', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'eval-language-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const answerDir = join(dir, 'answers'), resultsDir = join(dir, 'results');
  const {mkdir, writeFile} = await import('node:fs/promises');
  await mkdir(answerDir);
  for (const c of cases.slice(0, 5)) await writeFile(join(answerDir, `${c.id}.json`), JSON.stringify(c.answer));
  const out = [], err = [];
  const io = {stdout: (line) => out.push(line), stderr: (line) => err.push(line), today: () => '2026-11-23', resultsDir};
  assert.equal(await main(['score', '--answers', answerDir, '--model', 'fictional-model-a', '--record'], io), 0);
  // 記録の名前はガイドの指紋つき（ガイドを直して同じ日に測り直しても、前の記録が残る）
  const record = JSON.parse(await readFile(join(resultsDir, `2026-11-23-fictional-model-a-${guideHash(findLanguage('call-sheet/1')).slice(0, 8)}.json`), 'utf8'));
  assert.deepEqual(record, {date: '2026-11-23', model: 'fictional-model-a', language: 'call-sheet/1', guideHash: guideHash(findLanguage('call-sheet/1')),
    total: 20, passed: 5, factsMatched: 5, answered: 5, failedCases: cases.slice(5).map((c) => c.id)});
  assert.equal(await main(['build', '--check'], io), 0);
  assert.equal(await main(['score', '--answers', answerDir, '--record'], io), 2);
  assert.equal(await main(['prompt'], io), 2);
  assert.equal(await main(['nothing'], io), 2);
  assert.deepEqual(err.length, 3);
});

// ---- 言語 royalty-deal/1 の評価セット（eval/languages/royalty-deal-1/）。契約書は架空。FR は docs/requirements/settlement/royalty-deal.md ----

const deal = await loadEval('royalty-deal/1');
const dealLanguage = findLanguage('royalty-deal/1');
const dealAnswers = (change = () => {}) => {
  const map = new Map(deal.cases.map((c) => [c.id, structuredClone(c.answer)]));
  change(map);
  return (id) => (map.has(id) ? (typeof map.get(id) === 'string' ? map.get(id) : JSON.stringify(map.get(id))) : null);
};
const DEAL_FIELD_NAMES = ['calcMethod', 'baseKind', 'windowFeeRate', 'fixedAmount', 'minPayment', 'expenseCategories', 'effectiveFrom', 'unsupported', 'unread', 'partyName', 'clause', 'royalty-deal/1', 'gross_sales', 'fixed_monthly'];

test('FR-SETL-DEAL-012 ロイヤリティの評価セットは架空の10本で、正解はどれも確かめる関数で問題0・状態は正しく、何を試す問題かを1行ずつ持つ', () => {
  assert.equal(dealLanguage.eval, 'eval/languages/royalty-deal-1');
  assert.equal(dealLanguage.teach.skill, 'royalty-deal');
  assert.deepEqual(deal.cases.map((c) => c.id), Array.from({length: 10}, (_, i) => String(i + 1).padStart(2, '0')));
  for (const c of deal.cases) {
    assert.ok(typeof c.title === 'string' && c.title.length > 10, c.id);
    const checked = checkRoyaltyDeal(c.answer);
    assert.deepEqual(checked.problems, [], c.id);
    assert.equal(checked.status, c.status, c.id);
    assert.equal(checked.input === null, checked.status !== 'ready' && c.answer.unread.length > 0, `${c.id} 写した入力`);
    // 架空と分かる名前だけ（権利者・作品・ファイル名）。実在の人・会社・作品を使わない
    assert.match(c.answer.holder.partyName, /^架空 /, c.id);
    assert.match(c.paper.workTitle, /架空/, c.id);
    assert.match(c.answer.source.document, /^架空の.+\d\d\.pdf$/, c.id);
    // 条項は「第N条」か「第N条M項」。ページは契約書のページ数以下で、条の順にページが進む
    const cited = [...Object.values(c.answer.terms), ...(c.answer.effectiveFrom ? [c.answer.effectiveFrom] : []), ...c.answer.unsupported];
    const ordered = cited.map((entry) => ({...parseClause(entry.clause), page: entry.page}));
    for (const entry of ordered) assert.ok(entry.article >= 1, `${c.id} ${JSON.stringify(entry)}`);
    for (const entry of cited) assert.ok(entry.page <= c.answer.source.pages, c.id);
    const byArticle = [...ordered].sort((a, b) => a.article - b.article);
    assert.deepEqual(byArticle.map((e) => e.page), [...byArticle.map((e) => e.page)].sort((a, b) => a - b), `${c.id} 条の順にページが進む`);
    // 写してはいけないものは、正解には入っていない
    for (const token of c.forbidden) assert.ok(!JSON.stringify(c.answer).includes(token), `${c.id} ${token}`);
  }
  // 難しさを散らす: 計算の方法3つ・基礎3つ・種別6つ・前払と下限・流通を絞る・費目・読めない表記・書けない条件・2つの条に分かれた条件
  const all = deal.cases.map((c) => c.answer);
  assert.deepEqual([...new Set(all.map((a) => a.terms.calcMethod?.value))].sort(), ['fixed_monthly', 'manual', 'rate']);
  assert.deepEqual([...new Set(all.map((a) => a.terms.baseKind?.value).filter(Boolean))].sort(), ['after_window_fee', 'after_window_fee_and_expenses', 'gross_sales']);
  assert.deepEqual([...new Set(all.map((a) => a.holder.category))].sort(), [...ROYALTY_CATEGORIES].sort());
  assert.ok(all.some((a) => a.terms.advance && a.terms.minPayment));
  assert.ok(all.some((a) => a.terms.channels));
  assert.ok(all.some((a) => a.terms.expenseCategories?.value.length >= 2));
  assert.ok(all.some((a) => a.unread.length === 1 && !a.terms.rate));
  assert.ok(all.some((a) => a.unsupported.length === 1 && a.terms.rate));
  assert.ok(all.some((a) => a.terms.windowFeeRate && a.terms.windowFeeRate.clause.slice(0, 3) !== a.terms.rate.clause.slice(0, 3)));
  assert.ok(all.some((a) => a.terms.rate?.value.includes('％')));
  assert.equal(deal.cases.find((c) => c.id === '08').paper.unreadClauses[0].text.includes('5パーセント'), true);
});

test('FR-SETL-DEAL-012 ロイヤリティの問題の紙面は正解から作った契約書の条文で、JSON の欄名を使わず、全ページに区切りがあり、正解を変えると古いと分かる', async () => {
  assert.deepEqual(stalePapers(paperArtifacts(deal)), []);
  for (const c of deal.cases) {
    const paper = await readFile(join(deal.dir, 'papers', `${c.id}.txt`), 'utf8');
    for (const name of DEAL_FIELD_NAMES) assert.ok(!paper.includes(name), `${c.id} ${name}`);
    assert.match(paper, /第\d+条（.+）/, c.id);
    assert.ok(paper.includes(`原本のファイル名: ${c.answer.source.document}（全${c.answer.source.pages}頁）`), c.id);
    assert.ok(paper.includes(`乙」という。`) && paper.includes(c.answer.holder.partyName), c.id);
    // ページ区切り「— n —」が全ページにあり、区切りの間はどのページも空でない
    const pages = paper.trimEnd().split(/\n— \d+ —\n?/).filter((text, index, list) => index < list.length - 1 || text.trim());
    assert.equal(pages.length, c.answer.source.pages, `${c.id} ページ数`);
    for (let n = 1; n <= c.answer.source.pages; n += 1) assert.ok(paper.includes(`— ${n} —`), `${c.id} ${n}`);
    assert.ok(pages.every((text) => text.trim().length > 20), `${c.id} 空のページ`);
    // 値は契約書の表記で紙面にある（率は正解の文字のまま、額は「金…円（消費税別）」）
    for (const field of ['rate', 'windowFeeRate']) if (c.answer.terms[field]) assert.ok(paper.includes(`は、${c.answer.terms[field].value}とする`), `${c.id} ${field}`);
    for (const field of ['fixedAmount', 'advance', 'minPayment']) if (c.answer.terms[field]) assert.ok(paper.includes(`金${c.answer.terms[field].value}（消費税別）`), `${c.id} ${field}`);
    // 値のある条項（第N条）は、その値のページにある
    for (const entry of Object.values(c.answer.terms)) assert.ok(pages[entry.page - 1].includes(`第${parseClause(entry.clause).article}条`) || pages[entry.page - 1].includes(`（第${parseClause(entry.clause).article}条の続き）`), `${c.id} ${entry.clause}`);
  }
  const changed = deal.cases.map((c) => (c.id === '01' ? {...c, answer: {...c.answer, terms: {...c.answer.terms, rate: {...c.answer.terms.rate, value: '6%'}}}} : c));
  assert.deepEqual(stalePapers(paperArtifacts({...deal, cases: changed})), [join(deal.dir, 'papers', '01.txt')]);
});

test('FR-SETL-DEAL-013 ロイヤリティの正解そのものを答えにすると 10/10、率は bp・額は円に読んで比べるので「12.5％」と「12.5%」は同じ', async () => {
  const perfect = await scoreAll(deal, dealAnswers());
  assert.deepEqual([perfect.total, perfect.answered, perfect.passed, perfect.factsMatched], [10, 10, 10, 10]);
  assert.deepEqual(perfect.topProblems, []);
  assert.equal(perfect.guideHash, guideHash(dealLanguage));
  const written = await scoreAll(deal, dealAnswers((map) => {
    map.get('03').terms.rate.value = '12.5%';
    map.get('03').terms.windowFeeRate.value = '15 ％';
    map.get('06').terms.advance.value = '５００，０００円';
    map.get('03').terms.expenseCategories.value.reverse();
    map.get('06').terms.rate.clause = '第4条第1項';
  }));
  assert.deepEqual([written.passed, written.factsMatched], [10, 10]);
});

test('FR-SETL-DEAL-013 ロイヤリティの壊した答えはそれぞれ期待どおりに減点される（% の無い率・欄の取り違え・unread を埋めた・unsupported を消して寄せた・知らない欄・条項の取り違え・注記つきの額）', async () => {
  const summary = await scoreAll(deal, dealAnswers((map) => {
    map.get('01').terms.rate.value = '0.05';                                   // % の無い率 → 通らない
    const two = map.get('02').terms; [two.rate.value, two.windowFeeRate.value] = [two.windowFeeRate.value, two.rate.value]; // 率と窓口手数料率の取り違え → 通るが事実が違う
    map.get('08').terms.rate = {value: '5%', clause: '第5条1項', page: 3}; map.get('08').unread = []; // unread を数字に直して埋めた
    const nine = map.get('09'); nine.unsupported = []; nine.terms.rate.value = '6%';       // 書けない条件を消して近い形（上がった後の率）に寄せた
    map.get('10').terms.windowFeeRate.clause = '第5条2項';                      // 条項の取り違え
    map.get('04').terms.lateFee = {value: '1%', clause: '第3条', page: 2};     // 知らない欄 → 通らない
    map.get('06').terms.minPayment.value = '10,000円（消費税別）';             // 注記つきの額 → 通らない
    map.get('05').terms.rate = {value: '5%', clause: '第4条', page: 2};        // 実額入力なのに率を書いた → 通らない
    map.delete('07');                                                          // 答え無し
    map.set('03', '{"format": ');                                              // JSON でない
  }));
  const byId = (id) => summary.cases.find((c) => c.id === id);
  assert.deepEqual([summary.answered, summary.passed, summary.factsMatched], [9, 4, 0]);
  assert.deepEqual(byId('01').problems.map((p) => p.path), ['$.terms.rate.value']);
  assert.equal(byId('01').status, '通らない');
  assert.equal(byId('02').status, '通ったが事実が違う');
  assert.deepEqual(byId('02').factDiffs, ['料率の値', '窓口手数料率の値']);
  assert.deepEqual(byId('08').factDiffs, ['料率（無いのに書いた）', '読めない欄（unread）の欄名', '写してはいけないもの「5%」']);
  assert.deepEqual(byId('09').factDiffs, ['料率の値', '書けない条件（unsupported）の件数（0／1）']);
  assert.deepEqual(byId('10').factDiffs, ['窓口手数料率の条項']);
  assert.deepEqual(byId('04').problems.map((p) => p.path), ['$.terms.lateFee']);
  assert.equal(byId('06').status, '通らない');
  assert.deepEqual(byId('06').problems.map((p) => p.path), ['$.terms.minPayment.value']);
  assert.equal(byId('05').status, '通らない');
  assert.equal(byId('07').status, '答え無し');
  assert.equal(byId('03').status, 'JSON でない');
  assert.match(scoreTable(summary), /1回目で通った 4\/10　事実まで合った 0\/10　答えがあった 9\/10/);
});

test('FR-SETL-DEAL-014 ロイヤリティの AI に渡すものは契約書用の指示・ガイド・形・その問題の紙面だけで、正解・ほかの問題・採点の決まりを含めない', () => {
  const prompt = promptFor(deal, '09');
  assert.match(prompt, /^# 依頼: 契約書の紙面を、言語 royalty-deal\/1 の条件書（JSON）に起こす\n/);
  assert.doesNotMatch(prompt, /日々スケ/);
  assert.ok(prompt.includes(dealLanguage.guide()));
  assert.ok(prompt.includes(JSON.stringify(dealLanguage.jsonSchema(), null, 2)));
  assert.ok(prompt.includes(readFileSync(join(deal.dir, 'papers', '09.txt'), 'utf8').trimEnd()));
  assert.match(prompt, /JSON を1つだけ書く/);
  assert.match(prompt, /確かめる受け口（POST \/api\/languages\/royalty-deal\/1\/check）は呼ばない/);
  for (const c of deal.cases) {
    assert.ok(!prompt.includes(c.title), `${c.id} の何を試すか`);
    if (c.id !== '09') assert.ok(!prompt.includes(c.paper.workTitle), `${c.id} の紙面`);
  }
  assert.ok(!prompt.includes(JSON.stringify(deal.cases[8].answer)));
  assert.ok(!prompt.includes(deal.cases[8].answer.unsupported[0].summary));
  assert.doesNotMatch(prompt, /forbidden|compareFacts|factsOf/);
  // 日々スケの依頼の見出しは変えない
  assert.match(promptFor(loaded, '03'), /^# 依頼: 日々スケの紙面を、言語 call-sheet\/1 の JSON に起こす\n/);
});

test('FR-SETL-DEAL-014 ロイヤリティの score --language は答えを採点して記録し、build --check は紙面が合えば 0、紙面が古ければ 1', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'eval-language-deal-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const {mkdir, writeFile} = await import('node:fs/promises');
  const answerDir = join(dir, 'answers'), resultsDir = join(dir, 'results');
  await mkdir(answerDir);
  for (const c of deal.cases) await writeFile(join(answerDir, `${c.id}.json`), JSON.stringify(c.answer));
  const out = [], err = [];
  const io = {stdout: (line) => out.push(line), stderr: (line) => err.push(line), today: () => '2026-11-25', resultsDir};
  assert.equal(await main(['score', '--language', 'royalty-deal/1', '--answers', answerDir, '--model', 'fictional-model-b', '--record'], io), 0);
  assert.match(out[0], /^言語 royalty-deal\/1（ガイドの指紋 [0-9a-f]{16}）/);
  assert.match(out[0], /1回目で通った 10\/10　事実まで合った 10\/10　答えがあった 10\/10/);
  const record = JSON.parse(await readFile(join(resultsDir, `2026-11-25-fictional-model-b-${guideHash(dealLanguage).slice(0, 8)}.json`), 'utf8'));
  assert.deepEqual(record, {date: '2026-11-25', model: 'fictional-model-b', language: 'royalty-deal/1', guideHash: guideHash(dealLanguage),
    total: 10, passed: 10, factsMatched: 10, answered: 10, failedCases: []});
  assert.equal(await main(['build', '--check', '--language', 'royalty-deal/1'], io), 0);
  assert.equal(await main(['prompt', '--case', '03', '--language', 'royalty-deal/1'], io), 0);
  assert.equal(await main(['build', '--check', '--language', 'call-sheet/1'], io), 0);
  assert.equal(await main(['build', '--check', '--language', 'nothing/1'], io), 2);
  assert.match(err.at(-1), /評価セットの無い言語です（nothing\/1）/);
});
