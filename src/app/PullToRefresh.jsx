import { useEffect, useRef, useState } from 'react';
import Icon from '../ui/Icon.jsx';
import { cx, Spinner } from '../ui/primitives.jsx';
import { hasOverlay } from '../ui/overlay.js';

// iPhone・iPad のホーム画面から開いた時は、ブラウザの「引っ張って更新」が無いので用意する
// （Android のホーム画面・ふつうのブラウザには、もともと付いている）
const iosApp = () => window.navigator.standalone === true;

const TRIGGER = 64;

export default function PullToRefresh({ onRefresh, refreshing }) {
  const [pull, setPull] = useState(0);
  const state = useRef(null);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;

  useEffect(() => {
    if (!iosApp()) return undefined;
    const start = (e) => {
      if (e.touches.length !== 1 || window.scrollY > 0 || hasOverlay()) return;
      state.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, pull: 0 };
    };
    const move = (e) => {
      const s = state.current;
      if (!s) return;
      const dy = e.touches[0].clientY - s.y;
      const dx = Math.abs(e.touches[0].clientX - s.x);
      // 横の表を動かしている・上へ送っている時はやめる
      if (dy < 0 || (dx > 24 && dx > dy)) { state.current = null; setPull(0); return; }
      s.pull = Math.min(96, dy * 0.45);
      setPull(s.pull);
    };
    const end = () => {
      const s = state.current;
      state.current = null;
      setPull(0);
      if (s && s.pull >= TRIGGER) refreshRef.current();
    };
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('touchend', end, { passive: true });
    window.addEventListener('touchcancel', end, { passive: true });
    return () => {
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, []);

  if (pull < 8) return null;
  const ready = pull >= TRIGGER;
  return (
    <div className="no-print pointer-events-none fixed inset-x-0 top-[calc(56px+env(safe-area-inset-top))] z-20 flex justify-center" aria-hidden="true">
      <span className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink-2 shadow-pop" style={{ opacity: Math.min(1, pull / TRIGGER) }}>
        {refreshing ? <Spinner size={13} /> : <Icon name="arrow-down" size={13} className={cx('transition-transform', ready ? 'rotate-180' : '')} />}
        {ready ? '離すと更新' : '引っ張って更新'}
      </span>
    </div>
  );
}
