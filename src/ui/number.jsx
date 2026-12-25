import { useLayoutEffect, useRef, useState } from 'react';
import { cx } from './primitives.jsx';
import { digitsOf, groupDigits } from '../lib/number.js';

const digitsIn = (s) => s.replace(/[^\d.]/g, '').length;

/**
 * 金額・人数の入力欄。打ちながら 3桁ごとにカンマを入れる（桁の打ち間違いに気づけるように）。
 * 全角の数字・「120万」のような書き方・表計算ソフトからの貼り付けも受け付ける。
 * @param {string|number} value 数字だけの文字列（空は未入力）
 * @param {(digits:string) => void} onChange
 * @param {boolean} [decimal] 小数を使う（率など）
 * @param {React.Ref} [inputRef] input の ref（React 18 の関数コンポーネントは ref を受け取れないため）
 */
export default function NumberInput({ value, onChange, decimal = false, className = '', onBlur, onKeyDown, inputRef, ...rest }) {
  const ref = useRef(null);
  const setRef = (el) => {
    ref.current = el;
    if (typeof inputRef === 'function') inputRef(el);
    else if (inputRef) inputRef.current = el;
  };
  const right = useRef(null); // カーソルより右にある数字の数（カンマが増減しても、同じ数字の隣にカーソルを置く）
  const [draft, setDraft] = useState(null); // 日本語入力の変換中の文字
  const shown = draft ?? groupDigits(digitsOf(value, { decimal }));

  useLayoutEffect(() => {
    const el = ref.current;
    if (right.current == null || !el || document.activeElement !== el) return;
    let i = el.value.length;
    for (let left = right.current; left > 0 && i > 0; i -= 1) if (/[\d.]/.test(el.value[i - 1])) left -= 1;
    if (el.value[i - 1] === ',') i -= 1;
    right.current = null;
    try { el.setSelectionRange(i, i); } catch (_) { /* noop */ }
  });

  // カンマは消せないので、カーソルの隣がカンマの時は、その先の数字を消す
  const skipComma = (e) => {
    const el = e.currentTarget;
    const at = el.selectionStart;
    if (at !== el.selectionEnd || e.nativeEvent.isComposing) return;
    if (e.key === 'Backspace' && el.value[at - 1] === ',') el.setSelectionRange(at - 1, at - 1);
    else if (e.key === 'Delete' && el.value[at] === ',') el.setSelectionRange(at + 1, at + 1);
  };
  const commit = (el) => {
    right.current = digitsIn(el.value.normalize('NFKC').slice(el.selectionEnd ?? el.value.length));
    onChange(digitsOf(el.value, { decimal }));
  };
  return (
    <input {...rest} ref={setRef} type="text" inputMode={decimal ? 'decimal' : 'numeric'} autoComplete="off" value={shown} className={cx('field num', className)}
      onChange={(e) => {
        // 変換中と「120万」の途中（「120」の後に「万」を打つ前）は、そのまま見せておく
        if (e.nativeEvent.isComposing) { setDraft(e.target.value); return; }
        setDraft(null);
        commit(e.target);
      }}
      onKeyDown={(e) => { skipComma(e); if (onKeyDown) onKeyDown(e); }}
      onCompositionEnd={(e) => { setDraft(null); commit(e.target); }}
      onBlur={(e) => { if (draft != null) { setDraft(null); commit(e.target); } if (onBlur) onBlur(e); }} />
  );
}
