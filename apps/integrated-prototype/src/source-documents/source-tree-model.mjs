// 原本の一覧から表示用の木と結び付けの件数を導く。置き場の画面（左の木・パンくず・中身の一覧と格子）の理屈もここに置く。DB・R2・DOM には触れない。
import {revisionLinks, isSuperseded} from './source-revision-model.mjs';

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const collator = new Intl.Collator('ja', {numeric: true});

// 格子のサムネイルに元のファイルを読むのは、この大きさまでの画像だけ（超えるものと画像以外は種類の札）
export const THUMBNAIL_MAX_BYTES = 10 * 1024 * 1024;
const THUMBNAIL_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp']);
const NO_THUMBNAIL_EXTENSIONS = new Set(['svg', 'svgz']);

// revisions は版の結びの行（{previous_id, document_id}）。各原本に前の版（previousId）と新しい版（nextId）の id を付ける
export function sourceTreeItems(documents, groups, revisions = []) {
  const versions = revisionLinks(revisions);
  const byDocument = new Map();
  for (const {table, pageId, rows} of groups) {
    for (const row of rows) {
      const id = Number(row.document_id);
      if (!byDocument.has(id)) byDocument.set(id, new Map());
      const links = byDocument.get(id);
      if (!links.has(table)) links.set(table, {table, pageId, count: 0, targets: []});
      const link = links.get(table);
      const count = Number(row.n);
      link.count += count;
      link.targets.push({id: Number(row.target_id), name: row.name, count,
        workId: row.work_id == null ? null : Number(row.work_id)});
    }
  }
  const own = documents.map((d) => {
    const links = [...(byDocument.get(d.id)?.values() || [])];
    const ownLinkedCount = links.reduce((sum, link) => sum + link.count, 0);
    return {id: d.id, fileName: d.file_name, location: d.external_location, sha256: d.sha256,
      byteLength: d.byte_length, kind: d.kind, receivedOn: d.received_on ?? null, links, ownLinkedCount,
      previousId: versions.get(d.id)?.previousId ?? null, nextId: versions.get(d.id)?.nextId ?? null};
  });
  return withPreviousLinks(own);
}

// 鎖の前の版の結び付きを合算する（FR-CORE-DATA-072）。業務の記録は付け替えず、数と表示だけ。
// version は鎖の中の版の番号（版の無い原本は 1）、previousLinks は結び付きのある前の版（{version: 版の番号, documentId, count, links}。古い順）、
// linkedCount は自分の分と前の版の分の和。同じ業務の記録（表と記録の id）が複数の版に結ばれていれば1件と数え、新しいほうの版に置く。
// 鎖は先頭から1度だけ辿り、鎖の中の版で共有する
function withPreviousLinks(items) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const chainOf = new Map();
  for (const head of items) {
    if (head.previousId != null && byId.has(head.previousId)) continue;
    const chain = [];
    const seen = new Set();
    for (let cur = head; cur && !seen.has(cur.id); cur = cur.nextId == null ? null : byId.get(cur.nextId)) { seen.add(cur.id); chain.push(cur); }
    chain.forEach((item, index) => chainOf.set(item.id, {chain, index}));
  }
  const keyOf = (link, target) => `${link.table}\u0000${target.id}`;
  return items.map((item) => {
    const {chain, index} = chainOf.get(item.id) || {chain: [item], index: 0};
    const counted = new Set(item.links.flatMap((link) => link.targets.map((target) => keyOf(link, target))));
    const previousLinks = [];
    for (let i = index - 1; i >= 0; i -= 1) {
      const links = chain[i].links.map((link) => {
        const targets = link.targets.filter((target) => !counted.has(keyOf(link, target)));
        return {...link, targets, count: targets.reduce((sum, target) => sum + target.count, 0)};
      }).filter((link) => link.targets.length > 0);
      for (const link of links) for (const target of link.targets) counted.add(keyOf(link, target));
      const count = links.reduce((sum, link) => sum + link.count, 0);
      if (count > 0) previousLinks.unshift({version: i + 1, documentId: chain[i].id, count, links});
    }
    const linkedCount = item.ownLinkedCount + previousLinks.reduce((sum, previous) => sum + previous.count, 0);
    return {...item, version: index + 1, previousLinks, linkedCount, unlinked: linkedCount === 0};
  });
}

// フォルダは件数（count）・結び付きの無い原本の数（unlinkedCount）・中でいちばん新しい受けた日（latestOn）を、下の階の分まで持つ。
// 置き換えられた版（新しい版がある原本）は木に入れない（最新の版だけを並べる。id で直に開くときは items から引く）
export function buildSourceTree(items) {
  const root = {children: new Map(), count: 0, unlinkedCount: 0};
  for (const document of items) {
    // ドライブで上書きした前の版（versions/）は木に並べない。結べた版は見る画面の版の一覧から開く（FR-CORE-DATA-083）
    if (isSuperseded(document) || document.location?.startsWith('versions/')) continue;
    const location = document.location;
    const folders = location ? location.replace(/^current\//, '').split('/').slice(0, -1) : ['場所なし'];
    let parent = root;
    const parts = [];
    for (const raw of folders) {
      const name = raw.normalize('NFC');
      parts.push(name);
      const id = location ? `folder:${JSON.stringify(parts)}` : 'unlocated';
      if (!parent.children.has(id)) parent.children.set(id, {id, name, type: 'folder', path: location?.startsWith('current/') ? [...parts] : null, children: new Map(), count: 0, unlinkedCount: 0, latestOn: null});
      parent = parent.children.get(id);
      parent.count += 1;
      // Google の文書の目印（gdrive）は業務の記録と結ばないので「未」に数えない
      if (!document.gdrive && !document.linkedCount) parent.unlinkedCount += 1;
      if (document.receivedOn && (!parent.latestOn || document.receivedOn > parent.latestOn)) parent.latestOn = document.receivedOn;
    }
    parent.children.set(`document:${document.id}`, {id: `document:${document.id}`, type: 'file',
      name: document.fileName.normalize('NFC'), document});
  }
  const finish = (node) => [...node.children.values()]
    .sort((a, b) => compare(a.name, b.name) || compare(a.type, b.type) || compare(a.id, b.id))
    .map((child) => child.type === 'folder' ? {...child, children: finish(child)} : child);
  return finish(root);
}

// 一番上からそのフォルダまでのフォルダ（パンくず）。folderId が無ければ一番上（[]）、木に無ければ null
export function folderTrail(tree, folderId) {
  if (folderId == null || folderId === '') return [];
  const walk = (nodes, trail) => {
    for (const node of nodes) {
      if (node.type !== 'folder') continue;
      const next = [...trail, node];
      if (node.id === folderId) return next;
      const found = walk(node.children, next);
      if (found) return found;
    }
    return null;
  };
  return walk(tree, []);
}

// そのフォルダの中身（下のフォルダとファイル）。一番上は木の一番上の階。木に無ければ null
export function folderEntries(tree, folderId) {
  const trail = folderTrail(tree, folderId);
  if (!trail) return null;
  return trail.length ? trail[trail.length - 1].children : tree;
}

// その原本が入っているフォルダの ID。木に無ければ null
export function folderOfDocument(tree, documentId) {
  const target = `document:${documentId}`;
  const walk = (nodes, parentId) => {
    for (const node of nodes) {
      if (node.id === target) return parentId;
      if (node.type === 'folder') {
        const found = walk(node.children, node.id);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };
  return walk(tree, null) ?? null;
}

// 「＋原本」の置く先の初めの値に使う場所。選んでいる原本の場所、無ければ開いているフォルダ（current の下のものだけ path を持つ）の中
export function addTargetLocation(selectedLocation, folder) {
  if (typeof selectedLocation === 'string' && selectedLocation) return selectedLocation;
  return folder?.path?.length ? `current/${folder.path.join('/')}/` : null;
}

// 見た目の種類（拡張子から。拡張子で分からなければ原本の種類から）。列「種類」と格子の札に出す
const FILE_TYPES = [
  ['画像', ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'tif', 'tiff', 'bmp']],
  ['映像', ['mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm', 'mxf']],
  ['音声', ['mp3', 'wav', 'm4a', 'aac', 'flac', 'aif', 'aiff']],
  ['PDF', ['pdf']],
  ['文書', ['docx', 'doc', 'rtf', 'gdoc']],
  ['表', ['xlsx', 'xlsm', 'xls', 'csv', 'gsheet']],
  ['スライド', ['pptx', 'ppt', 'key', 'gslides']],
  ['文字', ['txt', 'md']],
];
const TYPE_OF_EXTENSION = new Map(FILE_TYPES.flatMap(([label, list]) => list.map((ext) => [ext, label])));
const TYPE_OF_KIND = {image: '画像', media: '映像', audio: '音声'};
export const FOLDER_TYPE = 'フォルダ';
const TYPE_ORDER = [FOLDER_TYPE, ...FILE_TYPES.map(([label]) => label), '他'];

export function extensionOf(fileName) {
  const name = String(fileName ?? '').normalize('NFC');
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : '';
}

export function fileTypeOf(item) {
  return TYPE_OF_EXTENSION.get(extensionOf(item?.fileName)) || TYPE_OF_KIND[item?.kind] || '他';
}

// 格子で元のファイルを縮めて出してよいか。画像（kind が image か、拡張子が jpg・jpeg・png・gif・webp）で、10MB 以下のものだけ。
// SVG は文書として動く形式で、受け口が保存に倒す（source-media-model.mjs）ので、種類が画像でも出さない
export function canThumbnail(item) {
  if (!item) return false;
  const extension = extensionOf(item.fileName);
  if (NO_THUMBNAIL_EXTENSIONS.has(extension)) return false;
  const image = item.kind === 'image' || THUMBNAIL_EXTENSIONS.has(extension);
  const bytes = Number(item.byteLength);
  return image && Number.isFinite(bytes) && bytes > 0 && bytes <= THUMBNAIL_MAX_BYTES;
}

export function thumbnailSrc(item) {
  return canThumbnail(item) ? `/api/source-documents/${item.id}/content` : null;
}

// 画面の URL の条件（doc・open）から並びの id を読む。原本の行は正の整数、Google の文書の目印は g<行の id>。読めなければ null
export function parseItemId(value) {
  if (value == null || value === '') return null;
  const text = String(value);
  if (/^g[1-9]\d{0,15}$/.test(text)) return text;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// 並べ替え（名前・種類・大きさ・日付。昇順・降順）。フォルダは常に先。フォルダの大きさは件数、日付は中でいちばん新しい日
export const SORT_KEYS = Object.freeze(['name', 'type', 'size', 'date']);
const sortValue = {
  name: (entry) => entry.name,
  type: (entry) => TYPE_ORDER.indexOf(entry.type === 'folder' ? FOLDER_TYPE : fileTypeOf(entry.document)),
  size: (entry) => entry.type === 'folder' ? entry.count : Number(entry.document.byteLength) || 0,
  date: (entry) => (entry.type === 'folder' ? entry.latestOn : entry.document.receivedOn) || '',
};
const compareValue = (a, b) => typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b));

export function sortEntries(entries, {key = 'name', dir = 'asc'} = {}) {
  const value = sortValue[key] || sortValue.name;
  const sign = dir === 'desc' ? -1 : 1;
  const order = (a, b) => sign * compareValue(value(a), value(b)) || collator.compare(a.name, b.name) || compare(a.id, b.id);
  const list = entries || [];
  return [...list.filter((e) => e.type === 'folder').sort(order), ...list.filter((e) => e.type !== 'folder').sort(order)];
}

// 列見出しを押したときの次の並べ方。同じ列なら向きを返し、別の列なら昇順から
export function nextSort(current, key) {
  if (!SORT_KEYS.includes(key)) return current;
  return current?.key === key ? {key, dir: current.dir === 'asc' ? 'desc' : 'asc'} : {key, dir: 'asc'};
}

// 前の版の結び付きを添える1行（「前の版（版1・版2）に結んである」）。前の版の分が無ければ null
export function previousLinkNote(item) {
  const versions = (item?.previousLinks || []).map((previous) => `版${previous.version}`);
  return versions.length ? `前の版（${versions.join('・')}）に結んである` : null;
}

// 一覧の結び付きの列に出す短い札（「前の版1」「前の版1・2」）。全文は previousLinkNote を title に置く。前の版の分が無ければ null
export function previousLinkTag(item) {
  const versions = (item?.previousLinks || []).map((previous) => previous.version);
  return versions.length ? `前の版${versions.join('・')}` : null;
}
