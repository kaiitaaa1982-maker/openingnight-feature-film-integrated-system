// 受け口の URL の番号（:id など）を読む共通の部品。DB にも画面にも触れない純関数。
// Number() のまま SQL に渡すと、文字の id は NaN、巨大な番号や小数はそのまま PostgreSQL の BIGINT の欄に届き、
// SQLite では「見つからない」になるのに PostgreSQL では 22P02・22003 のエラーになり、DB の文言が応答に出る。
// 数字だけ（1〜16桁）で、安全な正の整数のときだけ番号を返し、それ以外は null（受け口は 404 か 400 で断る）。
export const positivePathId = (raw) => {
  const n = /^\d{1,16}$/.test(String(raw ?? '')) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
