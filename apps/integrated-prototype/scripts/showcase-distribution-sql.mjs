#!/usr/bin/env node
// staging の DEMO-SALES に入れた進捗報告会のデモ（DEMO-S60）の売上に、流通区分（売上管理表の販売方式）を足す差分（PostgreSQL だけ）。
// 区分の無い列対応で 2027年2月分を入れたあとの staging に当てる（手順13・13b のあと。core の runbooks/13 の手順13c）。
// ・6つの取引先（5つの書式＋縦型アプリA）の列対応に、流通区分の行を入れた次の版を足す（scripts/seed-showcase-formats.mjs・seed-showcase-sales.mjs と同じ定義。
//   取引先と商品の ID は staging の行から引いて定義の文字へ入れ、指紋は PostgreSQL の sha256 で出す。アプリの canonical と同じ並びの JSON）
// ・2月分の25行（5つの書式の19行＋縦型アプリAの6行）に、流通区分の最初の版を足す（取込の登録が書くのと同じ形。理由「取込の列対応から」）
// 先頭の止め: DEMO-SALES・DEMO-S60・6つの取引先と列対応・2つの商品が無い、2月分の行が25行でない、なら何も書かない。
// 区分がもうある行と、最新の版にもう流通区分の行がある列対応には足さない（何回当てても同じ。区分の行のある列対応で入れた環境にも当てられる）。
// 後の確かめ: 25行すべてに決めた区分の最初の版が無ければ全部戻す。
// 使い方: node scripts/showcase-distribution-sql.mjs [--out demo-fixtures/showcase/staging-distribution-pg.sql]
import {writeFile} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {decodeXlsx} from '../src/xlsx.mjs';
import {normalizeMappingDefinition} from '../src/app.mjs';
import {lookupValue, DISTRIBUTION_REASON} from '../src/import/distribution-mapping-model.mjs';
import {SHOWCASE_FORMATS, SHOWCASE_FORMAT_PRODUCT, showcaseFormatDefinition, showcaseFormatWorkbook} from './seed-showcase-formats.mjs';
import {SHOWCASE_SALES, showcaseReportDefinition, showcaseReportWorkbook} from './seed-showcase-sales.mjs';
import {SALES_DEMO} from './seed-sales-demo.mjs';
import {SHOWCASE_WORK_CODE} from './seed-showcase-demo.mjs';

export const MONTH = '2027-02';
// 定義の中の取引先・商品の ID の置き場（staging の ID に入れ替える）。ほかの値と重ならない数
const PARTNER_MARK = 900000001;
const PRODUCT_MARK = 900000002;
export const canonical = (value) => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;
const guard = (bad) => `INSERT INTO transaction_guards(value) SELECT 0 WHERE ${bad};`;

const text = (cells) => cells.map((cell) => (cell == null ? '' : String(cell)));
// 原本の表の行（見出しの次の行から。除いた行は飛ばす）を {原本の行, 値} で返す
function sheetRows(workbook) {
  const sheet = decodeXlsx(workbook.bytes, {formulas: 'sheet'}).find((row) => row.name === workbook.sheet);
  const headers = text(sheet.rows[workbook.headerRow - 1]);
  const excluded = new Set((workbook.excludedRows || []).map((row) => row.sourceRow));
  const out = [];
  sheet.rows.forEach((cells, index) => {
    const sourceRow = index + 1;
    if (sourceRow <= workbook.headerRow || excluded.has(sourceRow)) return;
    if (!cells.some((cell) => cell != null && String(cell).trim() !== '')) return;
    out.push({sourceRow, values: Object.fromEntries(headers.map((header, i) => [header, cells[i] == null ? '' : String(cells[i])]))});
  });
  return out;
}

// 売上明細を引く鍵（明細名・税抜の額）。原本の行の番号は書式によって数え方が違うので使わない
function lineKey(definition, values) {
  const rule = (target) => definition.mappings.find((item) => item.target === target);
  const description = rule('description');
  const name = description?.mode === 'source' ? String(values[description.source] ?? '').trim() : description?.mode === 'literal' ? description.value : '';
  const amountRule = rule('amount_ex_tax');
  const amount = Number(String(values[amountRule.source] ?? '').trim());
  if (amountRule.mode !== 'source' || !Number.isSafeInteger(amount)) throw new Error('税抜の額を元の列から読めません');
  return {description: name || '報告明細', amount};
}

// 足すもの: 取引先ごとの列対応の定義（ID は置き場のまま）と、2月分の行ごとの区分
export function showcaseDistributionPlan() {
  const profiles = [];
  const lines = [];
  for (const format of SHOWCASE_FORMATS) {
    const workbook = {...showcaseFormatWorkbook(format, MONTH), formatKey: format.key};
    const definition = normalizeMappingDefinition(showcaseFormatDefinition(workbook, PARTNER_MARK, PRODUCT_MARK));
    profiles.push({partnerCode: format.code, profileName: `${format.name}｜${format.label}`, productSku: SHOWCASE_FORMAT_PRODUCT.sku, definitionText: canonical(definition)});
    const rule = definition.mappings.find((item) => item.target === 'distribution_code');
    for (const row of sheetRows(workbook)) {
      const code = rule.mode === 'lookup' ? lookupValue(rule, row.values) : rule.value;
      if (code) lines.push({partnerCode: format.code, ...lineKey(definition, row.values), code});
    }
  }
  const app = SHOWCASE_SALES.partners.find((partner) => partner.key === 'APP');
  const appProduct = SHOWCASE_SALES.products.find((product) => product.key === 'APP');
  const appWorkbook = showcaseReportWorkbook(SHOWCASE_SALES.reports.find((report) => report.month === MONTH));
  const appDefinition = normalizeMappingDefinition(showcaseReportDefinition(appWorkbook, {id: PARTNER_MARK, name: app.name}, PRODUCT_MARK));
  profiles.push({partnerCode: app.code, profileName: `${app.name}｜月次の売上報告`, productSku: appProduct.sku, definitionText: canonical(appDefinition)});
  const appRule = appDefinition.mappings.find((item) => item.target === 'distribution_code');
  for (const row of sheetRows(appWorkbook)) lines.push({partnerCode: app.code, ...lineKey(appDefinition, row.values), code: appRule.value});
  const keys = lines.map((line) => `${line.partnerCode}|${line.description}|${line.amount}`);
  if (new Set(keys).size !== keys.length) throw new Error('取引先・明細名・税抜の額が同じ行があり、売上明細を1行に決められません');
  return {profiles, lines};
}

export function buildDistributionSql(plan = showcaseDistributionPlan()) {
  const ORG = '(SELECT org_id FROM dist_ctx)';
  const USER = '(SELECT user_id FROM dist_ctx)';
  const WORK = `(SELECT id FROM works WHERE org_id=${ORG} AND code=${literal(SHOWCASE_WORK_CODE)})`;
  const partner = (code) => `(SELECT id FROM partners WHERE org_id=${ORG} AND code=${literal(code)})`;
  const profile = (p) => `(SELECT id FROM report_mapping_profiles WHERE org_id=${ORG} AND partner_id=${partner(p.partnerCode)} AND kind='digital' AND name=${literal(p.profileName)})`;
  const product = (sku) => `(SELECT id FROM products WHERE org_id=${ORG} AND sku=${literal(sku)})`;
  const codes = [...new Set(plan.lines.map((line) => line.code))];
  const out = [
    `-- 進捗報告会のデモの作品 ${SHOWCASE_WORK_CODE} の売上に流通区分を足す差分（生成: scripts/showcase-distribution-sql.mjs。手で直さない）`,
    `-- 列対応の版 ${plan.profiles.length}・2月分の区分 ${plan.lines.length}行。psql -1 で1つのトランザクションとして流す（PostgreSQL だけ）`,
    `CREATE TEMP TABLE dist_ctx AS SELECT o.id AS org_id, (SELECT m.user_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=o.id AND u.email=${literal(SALES_DEMO.adminEmail)}) AS user_id FROM organizations o WHERE o.code=${literal(SALES_DEMO.orgCode)} AND o.kind='demo';`,
    guard('NOT EXISTS (SELECT 1 FROM dist_ctx)'),
    guard('EXISTS (SELECT 1 FROM dist_ctx WHERE user_id IS NULL)'),
    guard(`${WORK} IS NULL`),
    ...codes.map((code) => guard(`NOT EXISTS (SELECT 1 FROM distribution_types WHERE code=${literal(code)})`)),
    ...plan.profiles.flatMap((p) => [guard(`${profile(p)} IS NULL`), guard(`${product(p.productSku)} IS NULL`)]),
    `CREATE TEMP TABLE dist_lines(line_no INTEGER NOT NULL, partner_code TEXT NOT NULL, description TEXT NOT NULL, amount BIGINT NOT NULL, code TEXT NOT NULL);`,
    `INSERT INTO dist_lines(line_no,partner_code,description,amount,code) VALUES ${plan.lines.map((line, index) => `(${index + 1},${literal(line.partnerCode)},${literal(line.description)},${line.amount},${literal(line.code)})`).join(',')};`,
    `CREATE TEMP TABLE dist_all AS SELECT l.line_no, s.id AS sale_id, l.code FROM dist_lines l
  JOIN partners p ON p.org_id=${ORG} AND p.code=l.partner_code
  JOIN sale_lines s ON s.org_id=${ORG} AND s.partner_id=p.id AND s.work_id=${WORK} AND s.accounting_month=${literal(MONTH)} AND s.description=l.description AND s.amount_ex_tax=l.amount
  JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id AND r.status='active';`,
    // 原本の行と売上の明細が1対1で当たること（同じ取引先・摘要・税抜額の明細が別にあれば、どれに付けるか決められないので止める）
    guard(`(SELECT COUNT(*) FROM dist_all)<>${plan.lines.length} OR (SELECT COUNT(DISTINCT line_no) FROM dist_all)<>${plan.lines.length} OR (SELECT COUNT(DISTINCT sale_id) FROM dist_all)<>${plan.lines.length}`),
    // 区分がもうある行（区分の行のある列対応で入れた行）には足さない。何回当てても同じになる
    `CREATE TEMP TABLE dist_targets AS SELECT a.sale_id, a.code, row_number() OVER (ORDER BY a.sale_id) AS n FROM dist_all a
  WHERE NOT EXISTS (SELECT 1 FROM sale_distribution_versions d WHERE d.org_id=${ORG} AND d.sale_id=a.sale_id);`,
  ];
  for (const p of plan.profiles) {
    const definition = `replace(replace(${literal(p.definitionText)},${literal(`"value":"${PARTNER_MARK}"`)},'"value":"'||${partner(p.partnerCode)}||'"'),${literal(`"value":"${PRODUCT_MARK}"`)},'"value":"'||${product(p.productSku)}||'"')`;
    out.push(`INSERT INTO report_mapping_versions(id,org_id,profile_id,version_no,definition_json,definition_hash,created_by)
  SELECT (SELECT COALESCE(MAX(id),0)+1 FROM report_mapping_versions),${ORG},${profile(p)},(SELECT COALESCE(MAX(version_no),0)+1 FROM report_mapping_versions WHERE org_id=${ORG} AND profile_id=${profile(p)}),d.def,encode(sha256(convert_to(d.def,'UTF8')),'hex'),${USER}
  FROM (SELECT ${definition} AS def) d
  WHERE NOT EXISTS (SELECT 1 FROM report_mapping_versions v WHERE v.org_id=${ORG} AND v.profile_id=${profile(p)} AND v.version_no=(SELECT MAX(x.version_no) FROM report_mapping_versions x WHERE x.org_id=${ORG} AND x.profile_id=${profile(p)}) AND v.definition_json LIKE '%"distribution_code"%');`);
  }
  out.push(`INSERT INTO sale_distribution_versions(id,org_id,sale_id,version_no,distribution_code,territory,service_name,settlement_method,reason,created_by)
  SELECT (SELECT COALESCE(MAX(id),0) FROM sale_distribution_versions)+t.n,${ORG},t.sale_id,1,t.code,NULL,NULL,'unverified',${literal(DISTRIBUTION_REASON)},${USER} FROM dist_targets t ORDER BY t.n;`);
  out.push(guard(`(SELECT COUNT(*) FROM sale_distribution_versions d JOIN dist_all a ON a.sale_id=d.sale_id AND a.code=d.distribution_code WHERE d.org_id=${ORG} AND d.version_no=1)<>${plan.lines.length}`));
  out.push(`SELECT setval(pg_get_serial_sequence('sale_distribution_versions','id'), GREATEST((SELECT COALESCE(MAX(id),0) FROM sale_distribution_versions),1));`);
  out.push(`SELECT setval(pg_get_serial_sequence('report_mapping_versions','id'), GREATEST((SELECT COALESCE(MAX(id),0) FROM report_mapping_versions),1));`);
  out.push('DROP TABLE dist_targets;', 'DROP TABLE dist_all;', 'DROP TABLE dist_lines;', 'DROP TABLE dist_ctx;');
  return `${out.join('\n')}\n`;
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const index = process.argv.indexOf('--out');
  const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const out = resolve(index > 0 ? process.argv[index + 1] : resolve(appRoot, 'demo-fixtures/showcase/staging-distribution-pg.sql'));
  const plan = showcaseDistributionPlan();
  await writeFile(out, buildDistributionSql(plan), 'utf8');
  console.log(`書き出しました: ${out}（列対応 ${plan.profiles.length}・区分 ${plan.lines.length}行）`);
}
