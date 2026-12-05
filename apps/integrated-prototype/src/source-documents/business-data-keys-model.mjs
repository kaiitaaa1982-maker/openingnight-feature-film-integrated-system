// 業務データの置き場（R2 example-business-data）で、システムが読んでよいキーの決まり（純関数。DB・R2・受け口には触れない）。
// 原本は current/ の下だけ。見るための写しは derived/ の下のうち、derived-copy-model.mjs の derivedKeyAllowed・gdriveKeyAllowed を通る形だけ
// （会社ルートの plans/2026-11-22-source-viewer.md の手順8、手順書17 の 11c・12e。FR-CORE-DATA-075・077）。trash/・_manifest/ などは読まない
import {derivedKeyAllowed, gdriveKeyAllowed} from './derived-copy-model.mjs';
import {versionKeyAllowed} from './r2-versions-model.mjs';

// 原本のキー。current/ の下だけ、上の階層へ出る部品や空の部品を含まない
export function businessDataKeyAllowed(key) {
  if (typeof key !== 'string' || !key.startsWith('current/') || key.length > 1024) return false;
  return key.split('/').slice(1).every((part) => part !== '' && part !== '.' && part !== '..') && !/[\u0000-\u001f\\]/.test(key);
}

// 原本として中身を返してよいキー。いまの原本（current/）か、ドライブで上書きした前の版（versions/。FR-CORE-DATA-082）
export function originalKeyAllowed(key) {
  return businessDataKeyAllowed(key) || versionKeyAllowed(key);
}

// 置き場の読む口（get）に渡してよいキー。原本か、ドライブで上書きした前の版（versions/。FR-CORE-DATA-082）か、決まった形の写し
export function businessDataReadAllowed(key) {
  return businessDataKeyAllowed(key) || versionKeyAllowed(key) || derivedKeyAllowed(key) || gdriveKeyAllowed(key);
}
