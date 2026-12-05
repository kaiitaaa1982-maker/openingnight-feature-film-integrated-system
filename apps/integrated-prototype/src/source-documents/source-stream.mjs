// 置き場から流す原本の中身を、流しながら記録の大きさと SHA-256 に照らす（全部をメモリに読まない）。
// 最後の塊は照らし終わるまで渡さない。違えば流れを誤りで止め、受け手は最後まで受け取れない（違う中身を「全部届いた」形で渡さない）。
// 置き場が SHA-256 を持たず、記録したあとで置き換わったかもしれない大きい原本の全体を返すときに使う（source-content.mjs）
import {createHash} from 'node:crypto';

export function verifiedStream(body, {sha256, byteLength}) {
  const hash = createHash('sha256');
  let seen = 0;
  let held = null;
  return body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      hash.update(bytes);
      seen += bytes.byteLength;
      if (held) controller.enqueue(held);
      held = bytes;
    },
    flush(controller) {
      if (seen !== byteLength || hash.digest('hex') !== sha256) {
        controller.error(new Error('置き場の中身が記録と違います'));
        return;
      }
      if (held) controller.enqueue(held);
    },
  }));
}
