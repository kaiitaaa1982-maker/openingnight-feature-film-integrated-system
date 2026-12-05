// 進言の A4 縦の紙（ロケ香盤 › 進言 › 開く）。固定した進言を、1枚目に結論・工夫の案・本文、2枚目に差額の大きい行と量（数字の根拠）で出す（FR-PROD-LPO-044）。
// 画面では全面の覆いに出し、「印刷する」でブラウザの印刷（紙か PDF）にする。印刷のときは、この覆い以外を隠して A4 2枚にする。
// 数を出せなかった行は金額を出さず、注記に件数と予算額だけを書く。サーバーでの PDF の生成・送信はしない。
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Notice} from '../../ui/Notice.jsx';
import {slashDate} from './line-producer-view-model.mjs';

const A4_PX = 794; // A4 の幅 210mm を 96dpi の画素にしたもの
const SIGNAL_CLASS = {over: 'lp-over', unknown: 'lp-miss'};

function Header({doc, title}) {
  const meta = [...doc.meta, ['出した日', slashDate(doc.fixedOn)], ['出した人', doc.authorName ?? '—']];
  return (
    <header className="lp-ph">
      <div className="lp-pw">OPENING NIGHT</div>
      <div className="lp-pt">{title}</div>
      <div className="lp-pn">{doc.workTitle}</div>
      <dl className="lp-pm">{meta.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </header>
  );
}

function Verdict({headline}) {
  return (
    <div className={`lp-pv ${SIGNAL_CLASS[headline.signal] ?? ''}`}>
      <div className="lp-pvw">{headline.signalLabel}</div>
      <div><div className="lp-pk">総額の差{headline.incomplete && headline.signal !== 'unknown' ? '（数えた行だけ）' : ''}</div><div className="lp-pvb">{headline.deltaText}</div></div>
      <div><div className="lp-pk">予備費</div><div className="lp-pnum">{headline.contingencyText}</div></div>
      <div><div className="lp-pk">予備費の残り</div><div className="lp-pnum">{headline.contingencyLeftText}</div></div>
    </div>
  );
}

function Ideas({ideas}) {
  if (!ideas.length) return <p className="lp-sub">工夫の案はありません。</p>;
  return (
    <table className="lp-pt2">
      <thead><tr><th className="lp-pnum" scope="col">#</th><th scope="col">工夫の案</th><th scope="col">作品の中身</th><th scope="col">採否</th></tr></thead>
      <tbody>{ideas.map((idea) => (
        <tr key={idea.no}><td className="lp-pnum">{idea.no}</td><td>{idea.text}</td>
          <td>{idea.touchesContent ? <b>触れる</b> : <span className="lp-faint">触れない</span>}</td><td className="lp-pbox">□採る　□採らない</td></tr>))}</tbody>
    </table>
  );
}

function Footer({doc, page}) {
  return <footer className="lp-pf"><span>{doc.workTitle} ／ 進言 {slashDate(doc.fixedOn)}</span><span>{page} / 2</span></footer>;
}

export function AdvicePaper({workId, adviceId, request, onClose}) {
  const [state, setState] = useState({loading: true});
  const closeRef = useRef(null);
  const rootRef = useRef(null);
  const opener = useRef(typeof document === 'undefined' ? null : document.activeElement);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    let alive = true;
    request(`/production/works/${workId}/advices/${adviceId}`).then((body) => { if (alive) setState({body}); }).catch((error) => { if (alive) setState({error}); });
    return () => { alive = false; };
  }, [workId, adviceId, request]);

  // 印刷のとき、この覆い以外を隠す（CSS の body.lp-printing）。閉じたら元に戻し、開いた所へフォーカスを返す
  useEffect(() => {
    document.body.classList.add('lp-printing');
    const from = opener.current;
    const onKey = (event) => { if (event.key === 'Escape') onCloseRef.current(); };
    document.addEventListener('keydown', onKey);
    return () => { document.body.classList.remove('lp-printing'); document.removeEventListener('keydown', onKey); from?.focus?.(); };
  }, []);
  useEffect(() => { closeRef.current?.focus(); }, [state.body, state.error]);

  // 画面の幅が A4 より狭いときは、紙を縮めて見せる（印刷では縮めない）
  useLayoutEffect(() => {
    const fit = () => {
      const width = rootRef.current?.clientWidth ?? 0;
      rootRef.current?.querySelectorAll('.lp-sheet').forEach((sheet) => { sheet.style.zoom = width && width < A4_PX + 32 ? ((width - 16) / A4_PX).toFixed(3) : ''; });
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [state.body]);

  const doc = state.body?.print;
  return createPortal(
    <div className="lp-overlay" role="dialog" aria-modal="true" aria-label="進言の印刷" ref={rootRef}>
      <div className="lp-toolbar">
        <b>進言</b>
        <span className="lp-fill" />
        <button type="button" disabled={!doc} onClick={() => window.print()}>印刷する</button>
        <button type="button" className="ghost" ref={closeRef} onClick={onClose}>閉じる</button>
      </div>
      <div className="lp-papers">
        {state.error && <Notice error={state.error} />}
        {!state.body && !state.error && <p aria-busy="true" style={{padding: 16}}>読み込み中…</p>}
        {state.body && !doc && <Notice tone="warn" message="この進言の結果は、予算書を読める人にだけ見えます。" />}
        {doc && (
          <>
            <article className="lp-sheet" aria-label="1枚目 結論">
              <Header doc={doc} title={doc.title} />
              <Verdict headline={doc.headline} />
              {doc.body && <><h3 className="lp-ph3">ラインプロデューサーから</h3><div className="lp-ptext">{doc.body}</div><div className="lp-psign">{doc.authorName ?? ''}</div></>}
              <h3 className="lp-ph3">工夫の案</h3>
              <Ideas ideas={doc.ideas} />
              {doc.notes.length > 0 && <div className="lp-pnote">{doc.notes.map((note) => <div key={note}><b>※</b> {note}</div>)}</div>}
              <Footer doc={doc} page={1} />
            </article>
            <article className="lp-sheet" aria-label="2枚目 明細">
              <Header doc={doc} title="明細" />
              <h3 className="lp-ph3">差額の大きい行</h3>
              {doc.topRows.length ? (
                <table className="lp-pt2"><thead><tr><th scope="col">区分</th><th scope="col">行</th><th scope="col">量</th><th className="lp-pnum" scope="col">差額</th></tr></thead>
                  <tbody>{doc.topRows.map((row) => <tr key={`${row.category}${row.name}`}><td>{row.category}</td><td>{row.name}</td><td>{row.driverLabel} {row.quantity}</td><td className="lp-pnum"><b>{row.deltaText}</b></td></tr>)}</tbody></table>
              ) : <p className="lp-sub">増える行はありません。</p>}
              <h3 className="lp-ph3">台本から数えた量</h3>
              <table className="lp-pt2"><thead><tr><th scope="col">量</th><th className="lp-pnum" scope="col">基準稿</th><th className="lp-pnum" scope="col">この稿</th><th className="lp-pnum" scope="col">増減</th></tr></thead>
                <tbody>{doc.drivers.map((d) => <tr key={d.label}><td>{d.label}</td><td className="lp-pnum">{d.baseText}</td><td className="lp-pnum">{d.nowText}</td><td className="lp-pnum">{d.deltaText}</td></tr>)}</tbody></table>
              <Footer doc={doc} page={2} />
            </article>
          </>)}
      </div>
    </div>,
    document.body);
}

export default AdvicePaper;
