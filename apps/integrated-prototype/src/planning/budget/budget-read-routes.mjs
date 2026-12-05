// 予算書の読み取りの定義の版を足す・予行する・判定する受け口（要件 docs/requirements/planning/budget-book.md の FR-PLAN-BUDGET-044〜051。
// 会社ルートの plans/2026-11-12-ingest-definitions.md の手順5。移行 0066・0070）。budget-routes.mjs が登録する。
// - 見る・足す・予行する: 予算書を扱える人（管理者と編集担当。AI のサービストークンのメンバーを含む）。制作担当は 403（予算書の型と同じ。論点2）
// - 判定（承認・差し戻し）: 管理者で、人のログイン（identity.auth_kind が 'person'）だけ。印の無い要求とサービストークンは、役割が管理者でも 403
//   （既定は断る。論点10・FR-PLAN-BUDGET-048）。'person' は人のログインを確かめた入口（cloud-worker.mjs・worker.mjs のメールつき JWT、app.mjs の resolveLocal）だけが付ける
// - 足した版は判定が無いので取り込みに使われない（使用中は最後の判定が承認の版。FR-PLAN-BUDGET-037）
// - 予行は見本の原本を共通の原本の表（source_documents）に置き、案の版と同じ定義の使用中の版で読んで比べる。予算書の版は作らない
// - 人のログイン以外への応答は件数・総合計の一致不一致・指紋だけ（行の文字・金額・見本の原本・作った人の名前を返さない。論点3・FR-PLAN-BUDGET-050）
// 足す版の JSON は、サーバーがキーを並べ替えた正規の文字にして保存し、その SHA-256 を指紋にする（届いた指紋を使わない。FR-PLAN-BUDGET-044）。
// 読むときは保存した文字そのものの SHA-256 と照らす（初期値の版の文字と指紋は移行 0067 のまま。FR-PLAN-BUDGET-049）
import {readBudgetFile} from './budget-xlsx.mjs';
import {canonicalDefinitionText, checkBudgetReadDefinition, definitionNameKey, normalizeDefinitionName} from './budget-read-model.mjs';
import {approvalProblem, comparePreview, outcomeFingerprintText, previewForServiceToken, previewSummaryRecord, readDefinitionRows, readOutcome,
  readVersionState} from './budget-read-preview-model.mjs';
import {addBudgetReadDecision, addBudgetReadPreview, addBudgetReadProfile, addBudgetReadVersion, readBudgetReadDecisions, readBudgetReadOverview,
  readBudgetReadPreviews, readBudgetReadProfile, readBudgetReadProfileVersions} from './budget-store.mjs';
import {getSourceDocument, registerSourceDocument, SourceDocumentError} from '../../source-documents/source-documents-store.mjs';
import {dbErrorKind, isGuardViolation, isUniqueViolation} from '../../data-platform/db-errors.mjs';

const BASE = '/api/planning/budget-read-definitions';
const FORBIDDEN = 'この役割では予算書の読み取りの定義を扱えません';
const NOT_ADMIN = '読み取りの定義の版を承認・差し戻しできるのは管理者です';
const NOT_PERSON = 'AI のトークンでは読み取りの定義の版を承認・差し戻しできません。人がログインして判定してください';
const STALE = 'ほかの画面で読み取りの定義が変わりました。読み直してください';
const HASH_MISMATCH = '定義の指紋が中身と合いません（版を足し直してください）';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_BASE64 = 28 * 1024 * 1024;
const lostRace = (error, pattern, table) => (dbErrorKind(error) === 'raise' && pattern.test(error.message)) || isUniqueViolation(error, table);

// 人のログインか（既定は人でないとみなす）
export const isPersonIdentity = (identity) => identity?.auth_kind === 'person';
const canDecide = (identity) => identity.role === 'admin' && isPersonIdentity(identity);
// 受け取る日（日本の日付）。原本の表の受けた日に使う
const todayJst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
// URL の番号。安全な正の整数でなければ null（受け口は 404）
const positiveId = (raw) => { const n = /^\d{1,16}$/.test(String(raw)) ? Number(raw) : NaN; return Number.isSafeInteger(n) && n > 0 ? n : null; };
const positiveInt = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);

export function registerBudgetReadRoutes(app, {db, bad, body, sha256, readVersionsWithSeeds}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof sha256 !== 'function' || typeof readVersionsWithSeeds !== 'function') {
    throw new Error('budget read routes require app, db, bad, body, sha256 and readVersionsWithSeeds');
  }
  const denied = (c) => (c.get('identity').role === 'production' ? bad(c, FORBIDDEN, 403) : null);
  const forPerson = (c) => isPersonIdentity(c.get('identity'));

  // 定義の中身と理由を読む。中身はサーバーで検査し、名前を NFKC に揃え、保存する正規の JSON の文字と指紋はサーバーが作る
  async function readDefinitionInput(c, input) {
    const reason = String(input.reason ?? '').trim();
    if (!reason || reason.length > 1000) return {error: bad(c, '理由を入れてください（1000字まで）', 400)};
    const raw = input.definition;
    const definition = raw !== null && typeof raw === 'object' && !Array.isArray(raw) && typeof raw.name === 'string' ? {...raw, name: normalizeDefinitionName(raw.name)} : raw;
    const checked = checkBudgetReadDefinition(definition);
    if (!checked.ok) return {error: bad(c, `定義が正しくありません: ${checked.errors.join('／')}`, 400, {errors: checked.errors})};
    const definitionJson = canonicalDefinitionText(definition);
    return {reason, name: definition.name, definitionJson, definitionHash: await sha256(definitionJson)};
  }

  // 定義と、その版ごとの最後の判定・使用中・最後の予行
  async function profileState(c) {
    const orgId = c.get('identity').org_id;
    const id = positiveId(c.req.param('profileId'));
    const profile = id ? await readBudgetReadProfile(db, orgId, id) : null;
    if (!profile) return {error: bad(c, 'その定義はありません', 404)};
    const profileId = Number(profile.id);
    const [versions, decisions, previews] = await Promise.all([readBudgetReadProfileVersions(db, orgId, profileId), readBudgetReadDecisions(db, orgId, profileId),
      readBudgetReadPreviews(db, orgId, profileId)]);
    const latestAction = (versionId) => decisions.filter((d) => Number(d.version_id) === versionId).at(-1)?.action ?? null;
    const approved = versions.filter((v) => latestAction(Number(v.id)) === 'approve');
    const inUseNo = approved.length ? Math.max(...approved.map((v) => Number(v.version_no))) : null;
    const rows = versions.map((v) => {
      const id = Number(v.id);
      const own = previews.filter((p) => Number(p.read_version_id) === id);
      const last = own.at(-1);
      return {id, versionNo: Number(v.version_no), source: v.source, reason: v.reason, createdBy: v.created_by == null ? null : Number(v.created_by),
        createdByName: v.created_by_name ?? null, createdAt: v.created_at, definitionHash: v.definition_hash, definitionJson: v.definition_json,
        latestAction: latestAction(id), state: readVersionState({latestAction: latestAction(id), inUse: Number(v.version_no) === inUseNo}),
        decisions: decisions.filter((d) => Number(d.version_id) === id).map((d) => ({seq: Number(d.seq), action: d.action, source: d.source, reason: d.reason,
          createdByName: d.created_by_name ?? null, createdAt: d.created_at})),
        latestPreview: last ? {runNo: Number(last.run_no), resultHash: last.result_hash, sourceDocumentId: Number(last.source_document_id),
          baselineReadVersionId: last.baseline_read_version_id == null ? null : Number(last.baseline_read_version_id),
          baselineVersionNo: last.baseline_version_no == null ? null : Number(last.baseline_version_no),
          summary: JSON.parse(last.summary_json), createdByName: last.created_by_name ?? null, createdAt: last.created_at} : null};
    });
    return {profile: {id: profileId, name: profile.name, source: profile.source}, versions: rows, inUseVersionNo: inUseNo};
  }

  const findVersion = (c, state) => {
    const no = positiveId(c.req.param('versionNo'));
    return no ? state.versions.find((v) => v.versionNo === no) ?? null : null;
  };
  // 比べる版: 同じ定義で、この版を除く承認の最新の版（使用中の版。無ければ null）。予行と承認で同じ決め方をする
  const baselineFor = (state, version) => {
    const approved = state.versions.filter((v) => v.id !== version.id && v.latestAction === 'approve');
    return approved.length ? approved.reduce((a, b) => (b.versionNo > a.versionNo ? b : a)) : null;
  };

  // 1つの版の定義で見本を読む。定義が検査を通らない・指紋が合わないときは読まずに読めない理由を返す。ブックが壊れていれば投げる
  async function readWith(version, bytes) {
    if (await sha256(version.definitionJson) !== version.definitionHash) return {ok: false, reason: 'hash_mismatch'};
    const definition = JSON.parse(version.definitionJson);
    if (!checkBudgetReadDefinition(definition).ok) return {ok: false, reason: 'invalid_definition'};
    return readBudgetFile(bytes, {definitions: [{readVersionId: version.id, name: definition.name, versionNo: version.versionNo, definition}]});
  }

  // 案の版と比べる版で見本を読み、予行の結果（比べた結果・指紋）を作る
  async function previewOf(candidate, baseline, bytes) {
    const parsed = await readWith(candidate, bytes);
    const compared = comparePreview(readOutcome(parsed), baseline ? readOutcome(await readWith(baseline, bytes)) : null);
    return {compared, resultHash: await sha256(outcomeFingerprintText(parsed))};
  }

  const previewView = (c, view) => (forPerson(c) ? view : previewForServiceToken(view));
  const decodeBase64 = (text) => { try { return Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0)); } catch { return null; } };

  function readSample(c, input) {
    const fileName = String(input.fileName ?? '').trim().slice(0, 240);
    if (typeof input.base64 !== 'string' || !input.base64) return {error: bad(c, '見本の予算書（xlsx）がありません', 400)};
    if (input.base64.length > MAX_BASE64) return {error: bad(c, '見本の予算書が大きすぎます（20MB まで）', 413)};
    if (!/\.xlsx$/i.test(fileName)) return {error: bad(c, '見本は xlsx で置いてください', 400)};
    const bytes = decodeBase64(input.base64);
    if (!bytes || !bytes.length) return {error: bad(c, '見本の予算書を読めません（base64 の形を確かめてください）', 400)};
    return {fileName, bytes};
  }

  // 定義の一覧（定義ごとに使用中の版・案の版・読んだ冊数・読めない件数）。定義を持たない組織には先に初期値を入れる
  app.get(BASE, async (c) => {
    const no = denied(c);
    if (no) return no;
    const identity = c.get('identity');
    await readVersionsWithSeeds(identity.org_id, identity.user_id);
    const {versions, books} = await readBudgetReadOverview(db, identity.org_id);
    const definitions = readDefinitionRows({
      versions: versions.map((v) => ({profileId: Number(v.profile_id), profileName: v.profile_name, profileSource: v.profile_source, versionNo: Number(v.version_no),
        latestAction: v.latest_action ?? null, previewCount: Number(v.preview_count)})),
      books: books.map((b) => ({profileId: Number(b.profile_id), checks: JSON.parse(b.checks_json), createdAt: b.created_at}))});
    return c.json({ok: true, canDecide: canDecide(identity), awaitingCount: definitions.filter((d) => d.draft?.state === 'awaiting').length, definitions});
  });

  // 定義の1件（版・判定・最後の予行・中身）。人のログイン以外には、見本の原本の ID と人の名前を返さない
  app.get(`${BASE}/:profileId`, async (c) => {
    const no = denied(c);
    if (no) return no;
    const state = await profileState(c);
    if (state.error) return state.error;
    const person = forPerson(c);
    const versions = state.versions.map(({definitionJson, ...v}) => {
      const view = {...v, definition: JSON.parse(definitionJson)};
      if (person) return view;
      const {sourceDocumentId, createdByName: previewBy, ...preview} = v.latestPreview ?? {};
      return {...view, createdByName: undefined, decisions: v.decisions.map(({createdByName, ...d}) => d), latestPreview: v.latestPreview ? preview : null};
    });
    return c.json({ok: true, canDecide: canDecide(c.get('identity')), profile: state.profile, inUseVersionNo: state.inUseVersionNo, versions});
  });

  // 定義を新しく作る（版1。判定は無いので取り込みに使われない）。本文は {definition, reason}。定義の名前は definition.name（NFKC。大文字と小文字の違いだけの名前は同じとみなす）
  app.post(BASE, async (c) => {
    const no = denied(c);
    if (no) return no;
    const read = await body(c);
    if (read.error) return read.error;
    const value = await readDefinitionInput(c, read.input);
    if (value.error) return value.error;
    const identity = c.get('identity');
    // 初期値の無い組織で人が先に定義を作ると、初めて読むときに初期値が入らなくなるので、先に入れる（FR-PLAN-BUDGET-040）
    await readVersionsWithSeeds(identity.org_id, identity.user_id);
    const {versions} = await readBudgetReadOverview(db, identity.org_id);
    if (versions.some((v) => definitionNameKey(v.profile_name) === definitionNameKey(value.name))) {
      return bad(c, '同じ名前の定義があります。その定義に版を足してください', 409);
    }
    try {
      const profileId = await addBudgetReadProfile(db, identity.org_id, value, {createdBy: identity.user_id, authKind: identity.auth_kind});
      return c.json({ok: true, profileId, versionNo: 1, definitionHash: value.definitionHash}, 201);
    } catch (error) {
      if (isUniqueViolation(error, 'budget_read_profiles')) return bad(c, '同じ名前の定義があります。その定義に版を足してください', 409, undefined, error);
      throw error;
    }
  });

  // 既存の定義に版の案を足す。本文は {definition, reason, baseVersionNo}（見ていた最新の版。必須で、古ければ 409）。
  // この定義のどの版とも同じ中身（キーの並びによらない）なら断る（差し戻した版と同じ中身も。戻すなら、その版を予行し直して承認する）
  app.post(`${BASE}/:profileId/versions`, async (c) => {
    const no = denied(c);
    if (no) return no;
    const state = await profileState(c);
    if (state.error) return state.error;
    const read = await body(c);
    if (read.error) return read.error;
    const baseVersionNo = positiveInt(read.input.baseVersionNo);
    if (!baseVersionNo) return bad(c, '見ていた版の番号（baseVersionNo）を付けてください', 400);
    const value = await readDefinitionInput(c, read.input);
    if (value.error) return value.error;
    if (value.name !== state.profile.name) return bad(c, `定義の名前（name）は「${state.profile.name}」のままにしてください`, 400);
    const latestNo = state.versions.at(-1)?.versionNo ?? 0;
    if (baseVersionNo !== latestNo) return bad(c, STALE, 409);
    const same = state.versions.find((v) => canonicalDefinitionText(JSON.parse(v.definitionJson)) === value.definitionJson);
    if (same) return bad(c, `版${same.versionNo}と同じ中身です`, 409);
    const identity = c.get('identity');
    try {
      await addBudgetReadVersion(db, identity.org_id, state.profile.id, {versionNo: latestNo + 1, ...value}, {createdBy: identity.user_id, authKind: identity.auth_kind});
    } catch (error) {
      if (lostRace(error, /stale budget read version/, 'budget_read_versions')) return bad(c, STALE, 409, undefined, error);
      throw error;
    }
    return c.json({ok: true, profileId: state.profile.id, versionNo: latestNo + 1, definitionHash: value.definitionHash}, 201);
  });

  // 予行: 見本の原本を案の版と、同じ定義の使用中の版で読んで比べる。予算書の版は作らない。本文は {fileName, base64}
  app.post(`${BASE}/:profileId/versions/:versionNo/previews`, async (c) => {
    const no = denied(c);
    if (no) return no;
    const state = await profileState(c);
    if (state.error) return state.error;
    const version = findVersion(c, state);
    if (!version) return bad(c, 'その版はありません', 404);
    const read = await body(c);
    if (read.error) return read.error;
    const sample = readSample(c, read.input);
    if (sample.error) return sample.error;
    if (await sha256(version.definitionJson) !== version.definitionHash) return bad(c, HASH_MISMATCH, 409);
    const baseline = baselineFor(state, version);
    let result;
    try { result = await previewOf(version, baseline, sample.bytes); } catch (error) { return bad(c, `見本の予算書を読めません: ${error.message}`, 422); }
    const identity = c.get('identity');
    let document;
    try {
      document = await registerSourceDocument(db, {orgId: identity.org_id, userId: identity.user_id, kind: 'budget', fileName: sample.fileName, mediaType: XLSX_TYPE,
        receivedOn: todayJst(), bytes: sample.bytes});
    } catch (error) {
      if (error instanceof SourceDocumentError) return bad(c, error.message, 400);
      throw error;
    }
    // 同じ中身の原本が前に置かれていれば、その原本（前の名前）を指す
    const stored = await getSourceDocument(db, identity.org_id, document.id);
    const runNo = (version.latestPreview?.runNo ?? 0) + 1;
    try {
      await addBudgetReadPreview(db, identity.org_id, {profileId: state.profile.id, versionNo: version.versionNo, readVersionId: version.id, runNo,
        sourceDocumentId: document.id, baselineReadVersionId: baseline?.id ?? null, resultHash: result.resultHash, summary: previewSummaryRecord(result.compared)},
      {createdBy: identity.user_id, authKind: identity.auth_kind});
    } catch (error) {
      if (lostRace(error, /stale budget read preview/, 'budget_read_previews')) return bad(c, STALE, 409, undefined, error);
      throw error;
    }
    return c.json({ok: true, ...previewView(c, {profileId: state.profile.id, versionNo: version.versionNo, runNo, resultHash: result.resultHash,
      sample: {documentId: document.id, fileName: stored?.file_name ?? sample.fileName}, baselineVersionNo: baseline?.versionNo ?? null, ...result.compared})}, 201);
  });

  // 最後の予行（承認の画面）。保存した見本を、そのとき比べた版で読み直して変わる行を出す（行の文字は保存しない）
  app.get(`${BASE}/:profileId/versions/:versionNo/preview`, async (c) => {
    const no = denied(c);
    if (no) return no;
    const state = await profileState(c);
    if (state.error) return state.error;
    const version = findVersion(c, state);
    if (!version) return bad(c, 'その版はありません', 404);
    const last = version.latestPreview;
    if (!last) return bad(c, 'この版はまだ予行していません', 404);
    const orgId = c.get('identity').org_id;
    const document = await getSourceDocument(db, orgId, last.sourceDocumentId, {withContent: true});
    if (!document?.bytes) return bad(c, '見本の原本を読めません', 409);
    const baseline = last.baselineReadVersionId == null ? null : state.versions.find((v) => v.id === last.baselineReadVersionId) ?? null;
    let result;
    try { result = await previewOf(version, baseline, document.bytes); } catch (error) { return bad(c, `見本の予算書を読めません: ${error.message}`, 422); }
    const current = baselineFor(state, version);
    return c.json({ok: true, canDecide: canDecide(c.get('identity')), ...previewView(c, {profileId: state.profile.id, versionNo: version.versionNo, runNo: last.runNo,
      resultHash: last.resultHash, sameAsRecorded: result.resultHash === last.resultHash, baselineCurrent: (current?.id ?? null) === (baseline?.id ?? null),
      sample: {documentId: last.sourceDocumentId, fileName: document.file_name}, baselineVersionNo: baseline?.versionNo ?? null,
      createdByName: version.createdByName, createdAt: version.createdAt, ...result.compared})});
  });

  // 判定（承認・差し戻し）。管理者の人のログインだけ。本文は {action: 'approve'|'reject', reason, previewRunNo}
  // （承認は見た予行の回が必須で、それが最後の回であり、予行で比べた版がいまの使用中の版と同じこと）
  app.post(`${BASE}/:profileId/versions/:versionNo/decisions`, async (c) => {
    const identity = c.get('identity');
    if (!isPersonIdentity(identity)) return bad(c, NOT_PERSON, 403);
    if (identity.role !== 'admin') return bad(c, NOT_ADMIN, 403);
    const state = await profileState(c);
    if (state.error) return state.error;
    const version = findVersion(c, state);
    if (!version) return bad(c, 'その版はありません', 404);
    const read = await body(c);
    if (read.error) return read.error;
    const action = ['approve', 'reject'].includes(read.input.action) ? read.input.action : null;
    const reason = String(read.input.reason ?? '').trim();
    if (!action) return bad(c, '承認か差し戻しかを選んでください', 400);
    if (!reason || reason.length > 1000) return bad(c, '理由を入れてください（1000字まで）', 400);
    const baseline = baselineFor(state, version);
    if (action === 'approve') {
      const problem = approvalProblem({latestPreview: version.latestPreview, seenRunNo: read.input.previewRunNo, currentBaselineId: baseline?.id ?? null});
      if (problem) return bad(c, problem.message, problem.status);
    }
    if (version.latestAction === action) return bad(c, action === 'approve' ? 'この版はもう承認しています' : 'この版はもう差し戻しています', 409);
    if (action === 'approve') {
      if (await sha256(version.definitionJson) !== version.definitionHash) return bad(c, HASH_MISMATCH, 409);
      if (!checkBudgetReadDefinition(JSON.parse(version.definitionJson)).ok) return bad(c, '検査を通らない定義は承認できません', 409);
    }
    const seq = (version.decisions.at(-1)?.seq ?? 0) + 1;
    try {
      await addBudgetReadDecision(db, identity.org_id, {profileId: state.profile.id, versionNo: version.versionNo, versionId: version.id, seq, action, reason,
        previewRunNo: version.latestPreview?.runNo ?? null, resultHash: version.latestPreview?.resultHash ?? null, baselineReadVersionId: baseline?.id ?? null},
      {createdBy: identity.user_id});
    } catch (error) {
      if (isGuardViolation(error)) return bad(c, 'ほかの画面で予行か使用中の版が変わりました。予行を読み直してください', 409, undefined, error);
      if (lostRace(error, /stale budget read approval/, 'budget_read_approvals')) return bad(c, STALE, 409, undefined, error);
      throw error;
    }
    return c.json({ok: true, profileId: state.profile.id, versionNo: version.versionNo, action, seq}, 201);
  });

  // 試し読み（版を足す画面の「語を当てる」の段）: 渡した定義で見本を読み、読めない行を返す。何も保存しない。本文は {definition, fileName, base64}
  app.post(`${BASE}/trial`, async (c) => {
    const no = denied(c);
    if (no) return no;
    const read = await body(c);
    if (read.error) return read.error;
    const checked = checkBudgetReadDefinition(read.input.definition);
    if (!checked.ok) return bad(c, `定義が正しくありません: ${checked.errors.join('／')}`, 400, {errors: checked.errors});
    const sample = readSample(c, read.input);
    if (sample.error) return sample.error;
    let parsed;
    try {
      parsed = readBudgetFile(sample.bytes, {definitions: [{readVersionId: null, name: read.input.definition.name, versionNo: null, definition: read.input.definition}]});
    } catch (error) { return bad(c, `見本の予算書を読めません: ${error.message}`, 422); }
    const outcome = readOutcome(parsed);
    const compared = comparePreview(outcome, null);
    return c.json({ok: true, ...previewView(c, compared)});
  });
}
