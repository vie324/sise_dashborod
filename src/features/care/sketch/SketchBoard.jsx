import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../../../ui/primitives.jsx';
import Icon from '../../../ui/Icon.jsx';
import { showToast } from '../../../ui/feedback.jsx';
import { canShareFiles, downloadBlob, fileNamePart, isIOS } from '../shared/exportImage.js';
import { useWakeLock } from '../counseling/present/Presentation.jsx';
import { SKETCH_VIEWS, viewById, viewTitle } from './views.js';
import { COLORS, WIDTHS, MARKER, MAX_STROKES, addPoint, drawStroke, drawStrokes, hitStrokes } from './strokes.js';

// ============================================================
// 骨格図に書いて説明（全画面）
// ------------------------------------------------------------
// カルテの骨格図（全身の正面・横・背中、頭の正面・横）に、指・ペン・マウスで書き込みながらお客様に説明する。
//   ペン（4色・3つの太さ）/ マーカー（半透明の太い線）/ 消しゴム（触れた線を 1本ずつ消す）
//   元に戻す・やり直す（図ごと）・この図を全部消す・画像で保存 / 共有
// 線は図ごとに親（Counseling.jsx）が持ち、閉じても同じお客様の間は残る。
// ペンで書いたあとは、手のひらが触れても描かないように指の操作を無視する。
// テーマに関係なく明るい配色で見せる（.theme-light）。開いている間は画面を消さない。
// ============================================================

const EMPTY = [];
const HISTORY_MAX = 50;
// 消しゴムの半径（図の高さに対する割合）
const ERASER_R = 0.016;
// 保存する画像: 図の高さ（px）・余白・左右の最小の幅
const EXPORT_H = 1600;
const SHARE_CACHE_MS = 2 * 60 * 1000;

const colorOf = (id) => (COLORS.find((c) => c.id === id) || COLORS[0]).color;
const widthOf = (id) => (WIDTHS.find((w) => w.id === id) || WIDTHS[1]).width;

/** 要素の幅と高さ */
function useSize() {
  const ref = useRef(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('図の画像を読み込めませんでした'));
    img.src = src;
  });
}

function toBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像を作れませんでした'))), 'image/png');
  });
}

/** 保存する画像（上に図の名前・日付・お名前、下にお客様の左右） */
async function renderSketch(view, strokes, { guestName, date }) {
  const img = await loadImage(view.src);
  const s = Math.min(2.2, Math.max(1, EXPORT_H / view.h));
  const W = Math.round(view.w * s);
  const H = Math.round(view.h * s);
  const head = 120;
  const foot = view.sides ? 80 : 40;
  const CW = Math.max(900, W + 120);
  const CH = head + H + foot;
  const canvas = document.createElement('canvas');
  canvas.width = CW;
  canvas.height = CH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CW, CH);
  const font = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",Meiryo,sans-serif';
  ctx.fillStyle = '#1d2420';
  ctx.font = `bold 38px ${font}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(`骨格図・${viewTitle(view)}`, 48, 60);
  ctx.fillStyle = '#5b655f';
  ctx.font = `28px ${font}`;
  ctx.textAlign = 'right';
  ctx.fillText([date ? date.replace(/-/g, '/') : '', guestName ? `${guestName} 様` : ''].filter(Boolean).join('　'), CW - 48, 60);
  const x0 = Math.round((CW - W) / 2);
  ctx.drawImage(img, x0, head, W, H);
  ctx.save();
  ctx.translate(x0, head);
  drawStrokes(ctx, strokes, W, H);
  ctx.restore();
  if (view.sides) {
    ctx.fillStyle = '#5b655f';
    ctx.font = `bold 30px ${font}`;
    ctx.textAlign = 'left';
    ctx.fillText(view.sides[0], x0, head + H + 40);
    ctx.textAlign = 'right';
    ctx.fillText(view.sides[1], x0 + W, head + H + 40);
  }
  return toBlob(canvas);
}

function ToolButton({ active = false, toggle = false, label, icon, onClick, disabled = false, children, className = '' }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} aria-pressed={toggle ? active : undefined}
      className={cx('flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-xl px-2 text-[12px] font-semibold transition-colors disabled:opacity-35',
        active ? 'bg-ink text-white' : 'text-ink-2 hover:bg-surface-3', className)}>
      {icon ? <Icon name={icon} size={19} /> : null}
      {children}
    </button>
  );
}

/**
 * @param {string} startView 最初に開く図（SKETCH_VIEWS の id）
 * @param {Object<string, Array>} sketches 図ごとの線
 * @param {(viewId:string, strokes:Array)=>void} onChange
 * @param {string} [guestName] 保存する画像に入れるお名前（お呼びする名前）
 * @param {string} [date] YYYY-MM-DD
 */
export default function SketchBoard({ startView, sketches, onChange, onClose, guestName = '', date = '' }) {
  const rootRef = useRef(null);
  const [viewId, setViewId] = useState(() => viewById(startView).id);
  const view = viewById(viewId);
  const strokes = sketches[viewId] || EMPTY;
  const [tool, setTool] = useState('pen'); // pen | marker | eraser
  const [colorId, setColorId] = useState('red');
  const [widthId, setWidthId] = useState('mid');
  const [busy, setBusy] = useState('');
  const [, setTick] = useState(0);
  const history = useRef({});
  const histOf = (id) => history.current[id] || (history.current[id] = { undo: [], redo: [] });
  const hist = histOf(viewId);

  const [stageRef, stage] = useSize();
  const pad = 12;
  const scale = stage.w > pad * 2 && stage.h > pad * 2 ? Math.min((stage.w - pad * 2) / view.w, (stage.h - pad * 2) / view.h) : 0;
  const boxW = Math.max(0, Math.floor(view.w * scale));
  const boxH = Math.max(0, Math.floor(view.h * scale));
  const dpr = Math.min(3, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);

  const baseRef = useRef(null);
  const liveRef = useRef(null);
  const gesture = useRef(null);
  const penSeen = useRef(false);
  const shareCache = useRef(null);
  // 書き込みが変わるたびに増やす（共有用に作った画像を作り直すかの判定）
  const rev = useRef(0);
  const change = useCallback((id, list) => {
    rev.current += 1;
    onChange(id, list);
  }, [onChange]);

  // 開いた時: 背面のスクロールと操作を止め（inert）、フォーカスを移す。閉じたら元に戻す
  useEffect(() => {
    const before = document.activeElement;
    const overflow = document.body.style.overflow;
    const app = document.getElementById('root');
    document.body.style.overflow = 'hidden';
    if (app) app.inert = true;
    if (rootRef.current) rootRef.current.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      if (app) app.inert = false;
      if (before && before.focus) before.focus({ preventScroll: true });
    };
  }, []);

  useWakeLock(true);

  // 書いた線を描き直す（図・線・大きさが変わった時）
  useEffect(() => {
    const base = baseRef.current;
    const live = liveRef.current;
    if (!base || !live || !boxW || !boxH) return;
    for (const c of [base, live]) {
      c.width = Math.round(boxW * dpr);
      c.height = Math.round(boxH * dpr);
    }
    const ctx = base.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, boxW, boxH);
    drawStrokes(ctx, strokes, boxW, boxH);
  }, [strokes, boxW, boxH, dpr, viewId]);

  const remember = useCallback((id, before) => {
    const h = histOf(id);
    h.undo.push(before);
    if (h.undo.length > HISTORY_MAX) h.undo.shift();
    h.redo = [];
    setTick((t) => t + 1);
  }, []);

  const undo = useCallback(() => {
    const h = histOf(viewId);
    if (!h.undo.length || gesture.current) return;
    h.redo.push(strokes);
    change(viewId, h.undo.pop());
    setTick((t) => t + 1);
  }, [viewId, strokes, change]);

  const redo = useCallback(() => {
    const h = histOf(viewId);
    if (!h.redo.length || gesture.current) return;
    h.undo.push(strokes);
    change(viewId, h.redo.pop());
    setTick((t) => t + 1);
  }, [viewId, strokes, change]);

  const clearAll = () => {
    if (!strokes.length || gesture.current) return;
    remember(viewId, strokes);
    change(viewId, []);
    showToast(`${viewTitle(view)}の書き込みを消しました（「元に戻す」で戻せます）`, 'info');
  };

  // キー操作: Esc で閉じる、⌘/Ctrl + Z で元に戻す、⌘/Ctrl + Shift + Z・Ctrl + Y でやり直す
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, undo, redo]);

  // ---- 描く ----
  const toPoint = (e) => {
    const r = liveRef.current.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const clearLive = () => {
    const c = liveRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
  };
  const drawLive = (stroke) => {
    const ctx = liveRef.current.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, boxW, boxH);
    drawStroke(ctx, stroke, boxW, boxH);
  };
  const eraseAt = (g, x, y) => {
    const hits = hitStrokes(g.current, x, y, ERASER_R, boxW / boxH);
    if (!hits.length) return;
    g.current = g.current.filter((_, i) => !hits.includes(i));
    change(g.view, g.current);
  };

  const onPointerDown = (e) => {
    if (gesture.current || !boxW) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'pen') penSeen.current = true;
    else if (e.pointerType === 'touch' && penSeen.current) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
    const [x, y] = toPoint(e);
    if (tool === 'eraser') {
      const g = { id: e.pointerId, kind: 'erase', view: viewId, before: strokes, current: strokes };
      gesture.current = g;
      eraseAt(g, x, y);
      return;
    }
    if (strokes.length >= MAX_STROKES) {
      showToast('この図に書ける線の数の上限です。「全部消す」か消しゴムで減らしてください', 'error');
      return;
    }
    const stroke = tool === 'marker'
      ? { tool: 'marker', color: colorOf(colorId), width: MARKER.width, points: [] }
      : { tool: 'pen', color: colorOf(colorId), width: widthOf(widthId), points: [] };
    addPoint(stroke.points, x, y);
    gesture.current = { id: e.pointerId, kind: 'draw', view: viewId, before: strokes, stroke };
    drawLive(stroke);
  };

  const onPointerMove = (e) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    e.preventDefault();
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    const list = coalesced && coalesced.length ? coalesced : [e];
    if (g.kind === 'erase') {
      for (const ev of list) {
        const [x, y] = toPoint(ev);
        eraseAt(g, x, y);
      }
      return;
    }
    const aspect = boxW / boxH;
    let added = false;
    for (const ev of list) {
      const [x, y] = toPoint(ev);
      if (addPoint(g.stroke.points, x, y, 1.2 / boxH, aspect)) added = true;
    }
    if (added) drawLive(g.stroke);
  };

  const finish = (e) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (g.kind === 'erase') {
      if (g.current !== g.before) remember(g.view, g.before);
      return;
    }
    clearLive();
    remember(g.view, g.before);
    change(g.view, [...g.before, g.stroke]);
  };

  // 図を切り替える（書いている途中の線は、その図に入れて終える）
  const switchView = (id) => {
    const g = gesture.current;
    if (g) {
      gesture.current = null;
      clearLive();
      if (g.kind === 'draw') {
        remember(g.view, g.before);
        change(g.view, [...g.before, g.stroke]);
      } else if (g.current !== g.before) {
        remember(g.view, g.before);
      }
    }
    setViewId(id);
  };

  // ---- 保存・共有 ----
  const fileName = `${fileNamePart(`骨格図_${view.group}${view.label}_${date || ''}${guestName ? `_${guestName}様` : ''}`, '骨格図')}.png`;
  const contentKey = `${viewId}:${rev.current}`;
  const makeFile = async () => {
    const blob = await renderSketch(view, strokes, { guestName, date });
    return new File([blob], fileName, { type: 'image/png' });
  };

  const save = async () => {
    setBusy('save');
    try {
      const file = await makeFile();
      downloadBlob(file, file.name);
      if (isIOS()) showToast('「ファイル」アプリのダウンロードに保存しました。写真に保存するには「共有」から「画像を保存」を選んでください', 'success', 6000);
      else showToast('画像を保存しました', 'success');
    } catch (err) {
      showToast(`画像の保存に失敗しました: ${(err && err.message) || err}`, 'error', 5000);
    } finally {
      setBusy('');
    }
  };

  // 共有シートはボタン操作の直後にしか開けないことがあるので、作った画像をしばらく覚えておき、
  // 断られたらもう一度押してもらう（施術レポートの共有と同じ）
  const share = async () => {
    const cached = shareCache.current;
    let file = cached && cached.key === contentKey && Date.now() - cached.at < SHARE_CACHE_MS ? cached.file : null;
    if (!file) {
      setBusy('share');
      try {
        file = await makeFile();
        shareCache.current = { key: contentKey, file, at: Date.now() };
      } catch (err) {
        showToast(`画像の作成に失敗しました: ${(err && err.message) || err}`, 'error', 5000);
        return;
      } finally {
        setBusy('');
      }
    }
    try {
      await navigator.share({ files: [file], title: `骨格図・${viewTitle(view)}` });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (err && err.name === 'NotAllowedError') {
        showToast('画像を用意しました。もう一度「共有」を押してください', 'info', 5000);
        return;
      }
      showToast(`共有できませんでした: ${(err && err.message) || err}`, 'error', 5000);
    }
  };

  const drawnIn = (id) => (sketches[id] || EMPTY).length;

  return createPortal(
    <div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="骨格図に書いて説明"
      className="theme-light fixed inset-0 z-[70] flex flex-col bg-[#f4f5f2] text-ink outline-none">
      <header className="flex items-center gap-2 border-b border-line bg-white px-3 pt-[max(.5rem,env(safe-area-inset-top))] pb-2 sm:px-4">
        <Icon name="pencil-line" size={18} className="text-brand-700" />
        <h2 className="min-w-0 truncate text-[15px] font-bold">骨格図に書いて説明</h2>
        {guestName ? <span className="hidden truncate rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-semibold text-ink-2 sm:inline">{guestName} 様</span> : null}
        <button type="button" onClick={onClose} aria-label="骨格図を閉じる" title="閉じる（Esc）"
          className="ml-auto flex h-11 w-11 items-center justify-center rounded-xl text-ink-2 hover:bg-surface-3">
          <Icon name="x" size={22} />
        </button>
      </header>

      <nav className="flex gap-1.5 overflow-x-auto border-b border-line bg-white px-3 py-2 sm:justify-center" aria-label="図の切り替え">
        {SKETCH_VIEWS.map((v) => {
          const on = v.id === viewId;
          const n = drawnIn(v.id);
          return (
            <button key={v.id} type="button" onClick={() => switchView(v.id)} aria-pressed={on}
              className={cx('relative flex h-10 shrink-0 items-center gap-1 rounded-xl px-3 text-[13px] font-semibold transition-colors',
                on ? 'bg-brand-600 text-white' : 'bg-surface-2 text-ink-2 hover:bg-surface-3')}>
              <span className={cx('text-[11px]', on ? 'text-white/80' : 'text-muted')}>{v.group}</span>{v.label}
              {n ? <span className={cx('ml-0.5 h-2 w-2 rounded-full', on ? 'bg-white' : 'bg-[#e0312b]')} aria-label="書き込みあり" /> : null}
            </button>
          );
        })}
      </nav>

      <main ref={stageRef} className="relative min-h-0 flex-1 overflow-hidden">
        {boxW ? (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white shadow-card" style={{ width: boxW, height: boxH }}>
            <img src={view.src} alt={`骨格図 ${viewTitle(view)}`} draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full select-none" />
            <canvas ref={baseRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
            <canvas ref={liveRef} role="img" aria-label={`${viewTitle(view)}に書き込む`}
              className={cx('absolute inset-0 h-full w-full touch-none select-none [-webkit-touch-callout:none]', tool === 'eraser' ? 'cursor-cell' : 'cursor-crosshair')}
              onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={finish} onPointerCancel={finish}
              onContextMenu={(e) => e.preventDefault()} />
            {view.sides ? (
              <>
                <span className="pointer-events-none absolute bottom-1 left-2 text-[13px] font-bold text-muted">{view.sides[0]}</span>
                <span className="pointer-events-none absolute bottom-1 right-2 text-[13px] font-bold text-muted">{view.sides[1]}</span>
              </>
            ) : null}
          </div>
        ) : null}
      </main>

      <footer className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-line bg-white px-2 pt-1.5 pb-[max(.5rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-1" role="group" aria-label="書くもの">
          {COLORS.map((c) => {
            const on = tool !== 'eraser' && colorId === c.id;
            return (
              <button key={c.id} type="button" onClick={() => { setColorId(c.id); if (tool === 'eraser') setTool('pen'); }}
                aria-label={`${c.label}で書く`} title={c.label} aria-pressed={on}
                className={cx('flex h-11 w-11 items-center justify-center rounded-full transition-colors', on ? 'bg-surface-3' : 'hover:bg-surface-2')}>
                <span className={cx('block h-6 w-6 rounded-full', on ? 'ring-2 ring-ink ring-offset-2 ring-offset-white' : '')} style={{ background: c.color }} />
              </button>
            );
          })}
          <ToolButton toggle label="ペン" icon="pen-line" active={tool === 'pen'} onClick={() => setTool('pen')} />
          <ToolButton toggle label="マーカー（半透明で囲う・塗る）" icon="highlighter" active={tool === 'marker'} onClick={() => setTool('marker')} />
          <ToolButton toggle label="消しゴム（触れた線を消す）" icon="eraser" active={tool === 'eraser'} onClick={() => setTool('eraser')} />
        </div>
        <div className="flex items-center gap-1">
          <div className="flex rounded-xl bg-surface-2 p-0.5" role="group" aria-label="ペンの太さ">
            {WIDTHS.map((w) => (
              <button key={w.id} type="button" onClick={() => { setWidthId(w.id); setTool('pen'); }} aria-pressed={tool === 'pen' && widthId === w.id}
                aria-label={`ペンの太さ ${w.label}`} title={`太さ ${w.label}`}
                className={cx('flex h-10 w-9 items-center justify-center rounded-[10px] text-[12px] font-semibold',
                  widthId === w.id ? 'bg-white text-ink shadow-card' : 'text-muted')}>
                {w.label}
              </button>
            ))}
          </div>
          <ToolButton label="元に戻す" icon="undo-2" onClick={undo} disabled={!hist.undo.length} />
          <ToolButton label="やり直す" icon="redo-2" onClick={redo} disabled={!hist.redo.length} />
          <ToolButton label="この図の書き込みを全部消す" icon="trash-2" onClick={clearAll} disabled={!strokes.length} />
          <ToolButton label="画像で保存" icon={busy === 'save' ? 'loader-circle' : 'download'} onClick={save} disabled={!!busy} />
          {canShareFiles() ? (
            <ToolButton label="共有（LINE などに送る）" icon={busy === 'share' ? 'loader-circle' : 'share-2'} onClick={share} disabled={!!busy} />
          ) : null}
        </div>
      </footer>
    </div>,
    document.body,
  );
}
