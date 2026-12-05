// 契約書から AI が書いたロイヤリティの条件書（言語 royalty-deal/1）の受け口。
//   POST /api/royalty/agreements/:id/terms/preview  予行。条件書を確かめて条件版の入力へ写し、いまの計算で月ごとの額と前の版との差を返す。何も書かない
// 権限は条件版を足す受け口と同じ（制作担当は 403、契約の作品の財務権限が要る。別の組織の契約は 404）。registerRoyaltyRoutes が handle・agreementFor を渡す。
// 予行は DB・audit_log に何も書かない。AI のサービストークンにも許す（src/auth/ai-allowlist-model.mjs。代表 2026-11-25）。版を足すのは人（段 B）。
import {checkRoyaltyDeal, dealAgainstAgreement} from './royalty-deal-model.mjs';
import {proposedTerm, sampleSources, actualRange, comparePreview, previewNotes, SAMPLE_PATTERN_TEXT} from './royalty-deal-preview-model.mjs';
import {ROYALTY_DEAL_LANGUAGE_ID} from './royalty-deal-language.mjs';
import {todayJst, loadAccrualSources, loadManual} from './royalty-data.mjs';

// 予行の本文の上限。条件書は契約1つの条件で、数KBに収まる
export const DEAL_PREVIEW_MAX_BYTES = 64 * 1024;
// 予行の計算の途中の予想外の例外に返す文（例外の文・SQL・本文は出さない）
export const DEAL_PREVIEW_FAILED = '予行の計算で止まりました。条件書と契約を確かめて送り直してください。続くときは管理者に連絡してください';
const NO_SOURCES = Object.freeze({sales: [], expenses: [], committee: null});
const EMPTY_TOTALS = Object.freeze({beforeYen: 0, afterYen: 0, diffYen: 0, heldMonths: 0, partialHoldMonths: 0, unavailableMonths: 0});

// 写した版（proposedTerm の結果）を契約のいまの版の列に足したときの額を、架空の売上の型といまの売上で並べる（何も書かない）。
// 条件書の予行と、条件版の下書きの予行（royalty-term-draft-routes.mjs）が同じ読み方・同じ計算で使う
export async function previewAmounts({db, ctx, i, agreement, term, unsupportedCount = 0}) {
  const sample = sampleSources(term);
  const range = actualRange(term.effectiveFrom, todayJst().slice(0, 7));
  let actual = {from: range.from, to: range.to, months: [], totals: {...EMPTY_TOTALS}};
  if (!range.empty) {
    // 写した版の基礎（本委員会収入など）の材料も読むよう、版を足した契約で読む。読み方は発生額（loadItems）と同じ
    const sourcesOf = await loadAccrualSources(db, i, [{...agreement, terms: [...agreement.terms, term]}], {toMonth: range.to, fromMonth: range.from}, ctx);
    const manual = await loadManual(db, i.org_id, [agreement.id]);
    actual = comparePreview({agreement, proposed: term, sources: {...(sourcesOf ? sourcesOf(agreement) : NO_SOURCES), manual}, from: range.from, to: range.to});
  }
  const sampled = comparePreview({agreement, proposed: term, sources: sample, from: sample.from, to: sample.to});
  return {
    versionNo: term.versionNo,
    sample: {pattern: SAMPLE_PATTERN_TEXT, channel: sample.channel, ...sampled},
    actual: {...actual, truncated: range.truncated, basis: '計上月・税抜。売上は商品の作品配賦で割り当てた額、経費は作品の経費、本委員会収入は委員会の読み出し口（発生額・集計シートと同じ読み方）'},
    notes: previewNotes(term, {range, sample: sampled, actual: range.empty ? null : actual, unsupportedCount}),
  };
}

export function registerRoyaltyDealRoutes(app, {db, ctx, handle, agreementFor, fail}) {
  const tooLarge = () => fail(`条件書は ${DEAL_PREVIEW_MAX_BYTES / 1024}KB までです。契約1つの条件だけを送ってください`, 413);

  // 条件書を確かめ、誤りが無ければ架空の売上の型といまの売上で額を並べる（何も書かない）
  async function previewOf(i, agreement, document) {
    const checked = checkRoyaltyDeal(document);
    const context = dealAgainstAgreement({agreement, document});
    const problems = [...checked.problems, ...context.problems];
    const status = problems.length ? 'invalid' : checked.needsPerson.length ? 'needs_person' : 'ready';
    const preview = !problems.length && checked.input
      ? await previewAmounts({db, ctx, i, agreement, term: proposedTerm(checked.input, agreement.terms), unsupportedCount: document.unsupported.length}) : null;
    return {
      ok: true, format: ROYALTY_DEAL_LANGUAGE_ID, status, valid: problems.length === 0, wrote: false,
      problems, needsPerson: checked.needsPerson, truncated: checked.truncated, input: status === 'invalid' ? null : checked.input,
      agreement: {id: agreement.id, code: agreement.code, title: agreement.title, workTitle: agreement.workTitle, holderName: agreement.holderName, category: agreement.category,
        termVersions: agreement.terms.length},
      order: context.order, holder: context.holder, preview,
    };
  }

  app.post('/api/royalty/agreements/:id/terms/preview', handle(async (c, i) => {
    // 申告された長さが上限を超えれば、本文を読まずに断る（読んだあとも同じ上限で見る）
    if (Number(c.req.header('content-length')) > DEAL_PREVIEW_MAX_BYTES) throw tooLarge();
    const {agreement} = await agreementFor(i, c.req.param('id'));
    const text = await c.req.text();
    if (new TextEncoder().encode(text).byteLength > DEAL_PREVIEW_MAX_BYTES) throw tooLarge();
    let document;
    // 読めない本文の中身は返さない
    try { document = JSON.parse(text); } catch { throw fail(`本文が JSON として読めません。書いた条件書（${ROYALTY_DEAL_LANGUAGE_ID}）をそのまま送ってください`, 400); }
    try {
      return c.json(await previewOf(i, agreement, document));
    } catch (error) {
      if (error?.status) throw error;
      // 予想外の例外は「登録できませんでした」の 409 にせず、決まった文で返す（ほかの予行・確かめるだけの受け口と同じ 422）
      throw fail(DEAL_PREVIEW_FAILED, 422);
    }
  }));
}
