// 手元の試作でだけ使う、業務データの置き場の代わり（フォルダ）。ON_BUSINESS_DATA_DIR を渡したときだけ server.mjs がつなぐ。
// 口は Worker と同じ2つ（読む・無ければ置く）。上書き・削除・一覧は持たない。架空のファイルだけを置く（実データのフォルダを指さない）
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir, open, readFile, stat, unlink, link} from 'node:fs/promises';
import {dirname, resolve, sep} from 'node:path';
import {Readable} from 'node:stream';
import {businessDataKeyAllowed, businessDataReadAllowed} from './business-data-keys-model.mjs';

const sums = new Map();
async function localSha256(path, info) {
  const mark = `${info.size}:${info.mtimeMs}`;
  const known = sums.get(path);
  if (known?.mark === mark) return known.sha256;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  const sha256 = hash.digest('hex');
  sums.set(path, {mark, sha256});
  return sha256;
}

export function localBusinessDataPorts(dir) {
  if (!dir) return {readBusinessObject: null, addBusinessObject: null};
  const root = resolve(dir);
  // 読むのは原本と決まった形の写し（businessDataReadAllowed）、置くのは原本（current/）だけ
  const pathOf = (key, allowed = businessDataKeyAllowed) => {
    if (!allowed(key)) throw new Error('置き場のキーを確認してください');
    const path = resolve(root, ...key.split('/'));
    if (!path.startsWith(root + sep)) throw new Error('置き場の外です');
    return path;
  };
  return {
    // R2 の get と同じ形で返す: size（全体の大きさ）・uploaded（ファイルの更新時刻）・checksums.sha256・body（{range} があればその範囲だけを流す）・arrayBuffer（全体）。
    // R2 は置くときに渡した SHA-256 だけを持つが、手元のフォルダは記録を持たないので、ファイルを流して計る（大きさと更新時刻が同じ間は計り直さない）
    readBusinessObject: async (key, {range = null} = {}) => {
      const path = pathOf(key, businessDataReadAllowed);
      let info;
      try {
        info = await stat(path);
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      if (!info.isFile()) return null;
      const sha256 = await localSha256(path, info);
      let body = null;
      return {
        size: info.size,
        uploaded: info.mtime,
        checksums: {sha256},
        // 流れは読むときに開く（全体を arrayBuffer で読むときは開かない）
        get body() {
          body ??= Readable.toWeb(range ? createReadStream(path, {start: range.offset, end: range.offset + range.length - 1}) : createReadStream(path));
          return body;
        },
        arrayBuffer: async () => {
          const bytes = await readFile(path);
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
      };
    },
    // 仮の名前で書き、中身を照らしてから、無いときだけ本来の名前を付ける（link は同じ名前があれば失敗する）
    addBusinessObject: async (key, body, {sha256} = {}) => {
      const path = pathOf(key);
      await mkdir(dirname(path), {recursive: true});
      const temp = `${path}.${process.pid}.${Date.now()}.part`;
      const hash = createHash('sha256');
      let size = 0;
      const file = await open(temp, 'wx');
      try {
        for await (const chunk of (body instanceof Blob ? body.stream() : body)) { hash.update(chunk); size += chunk.length; await file.write(chunk); }
      } finally {
        await file.close();
      }
      try {
        if (sha256 && hash.digest('hex') !== sha256) throw new Error('sha256 mismatch');
        try {
          await link(temp, path);
        } catch (error) {
          if (error.code === 'EEXIST') return null;
          throw error;
        }
        return {key, size};
      } finally {
        await unlink(temp).catch(() => {});
      }
    },
  };
}
