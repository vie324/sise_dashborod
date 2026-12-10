import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../../../ui/primitives.jsx';
import Icon from '../../../ui/Icon.jsx';
import { TOAST_STYLE } from '../../../ui/feedback.jsx';
import { canShareFiles, downloadBlob, fileNamePart, isIOS } from '../shared/exportImage.js';
import { useWakeLock } from '../counseling/present/Presentation.jsx';
import { SKETCH_PAGES, pageById, pageTitle, pageLayout } from './pages.js';
import { COLORS, WIDTHS, MARKER, MAX_STROKES, addPoint, drawStroke, hitStrokes } from './strokes.js';
import { ZOOM_STEP, fitRect, zoomLimits, clampCam, zoomAt, pinchCam, toStrokePoint } from './camera.js';
import { SCREEN_LABEL, drawPage, loadImage, renderPageImage } from './scene.js';

// ============================================================
// 骨格図に書いて説明（全画面）
// ------------------------------------------------------------
// カルテの骨格図に、指・ペン・マウスで書き込みながらお客様に説明する。ページは図 1つずつ（全身の正面・横・背中、
// 頭の正面・横）と、全身の 3つ・頭の 2つを並べた「まとめて」（pages.js）。書き込みはページごと。
//   ペン（4色・3つの太さ）/ マーカー（半透明の太い線）/ 消しゴム（触れた線を 1本ずつ消す）
//   図のまわりの余白にも書ける（画面いっぱいが紙。紙の外は灰色）
//   拡大: 上の ＋ −（％ を押すと開いた時の大きさに戻る）・2本の指で広げる / つまむ・⌘/Ctrl + ホイール・キーの + − 0
//   動かす: 2本の指・ホイール・「移動」を選んで指 1本 / マウス（「移動」で 2回たたくと、その所を拡大）
//   元に戻す・やり直す（ページごと）・このページを全部消す・画像で保存 / 共有（余白に書いた所も入る）
// 線はページごとに親（Counseling.jsx）が持ち、閉じても同じお客様の間は残る。
// ペンで書いたあとは、手のひらが触れても描かないように指 1本の操作を無視する（2本の指の拡大・移動はできる）。
// 下のキャンバスに紙・図・書き込み（scene.js）、上のキャンバスに書いている途中の線を描く。
// テーマに関係なく明るい配色で見せる（.theme-light）。開いている間は画面を消さない。
// ============================================================

const EMPTY = [];
const HISTORY_MAX = 50;
// 消しゴムの半径（画面の px。拡大しても指の太さは変わらないので画面の大きさで決める）
const ERASER_PX = 10;
// 指で書き始めてこの時間（ms）のうちに 2本目の指が触れたら、その線は取り消して 2本の指の操作にする
const FRESH_MS = 250;
// 「移動」で 2回たたく: 間の時間（ms）・ずれ（px）
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 30;
const SHARE_CACHE_MS = 2 * 60 * 1000;

const colorOf = (id) => (COLORS.find((c) => c.id === id) || COLORS[0]).color;
const widthOf = (id) => (WIDTHS.find((w) => w.id === id) || WIDTHS[1]).width;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
const coarsePointer = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

/** 要素の幅と高さ（px。切り上げて、キャンバスが要素より小さくならないようにする） */
function useSize() {
  const ref = useRef(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => {
      const r = el.getBoundingClientRect();
      const w = Math.ceil(r.width);
      const h = Math.ceil(r.height);
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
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

function ToolButton({ active = false, toggle = false, label, title, icon, onClick, disabled = false, children, className = '' }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={title || label} aria-pressed={toggle ? active : undefined}
      className={cx('flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-xl px-2 text-[12px] font-semibold transition-colors disabled:opacity-35',
        active ? 'bg-ink text-white' : 'text-ink-2 hover:bg-surface-3', className)}>
      {icon ? <Icon name={icon} size={19} /> : null}
      {children}
    </button>
  );
}

/**
 * @param {string} startPage 最初に開くページ（pages.js の SKETCH_PAGES の id）
 * @param {Object<string, Array>} sketches ページごとの線
 * @param {(pageId:string, strokes:Array)=>void} onChange
 * @param {string} [guestName] 保存する画像に入れるお名前（お呼びする名前）
 * @param {string} [date] YYYY-MM-DD
 */
export default function SketchBoard({ startPage, sketches, onChange, onClose, guestName = '', date = '' }) {
  const rootRef = useRef(null);
  const tabsRef = useRef(null);
  const [pageId, setPageId] = useState(() => pageById(startPage).id);
  const page = pageById(pageId);
  const layout = pageLayout(page);
  const title = pageTitle(page);
  const strokes = sketches[pageId] || EMPTY;
  const [tool, setTool] = useState('pen'); // pen | marker | eraser | hand（移動）
  const [colorId, setColorId] = useState('red');
  const [widthId, setWidthId] = useState('mid');
  const [busy, setBusy] = useState('');
  const [zoom, setZoom] = useState({ pct: 100, atMin: false, atMax: false });
  const [, setTick] = useState(0);
  const history = useRef({});
  const histOf = (id) => history.current[id] || (history.current[id] = { undo: [], redo: [] });
  const hist = histOf(pageId);
  // 「移動」をやめた時に戻す道具
  const toolBeforeHand = useRef('pen');

  const [stageRef, stage] = useSize();
  const dpr = Math.min(3, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);

  const baseRef = useRef(null);
  const liveRef = useRef(null);
  // 描くのに使うもの（ポインタの操作・requestAnimationFrame から読むので ref に置く）
  //   cam: 今の拡大と位置（camera.js）/ limits: 大きさの範囲 / images: 読み込んだ図の画像（src → 画像）
  const scene = useRef({ layout, strokes, stage: { w: 0, h: 0 }, dpr, cam: null, limits: null, images: new Map(), fitKey: '' });
  // 今の操作: draw（書く）/ erase（消す）/ pan（「移動」で動かす）/ pinch（2本の指で拡大・移動）
  const gesture = useRef(null);
  // 画面に触れている指（pointerId → 画面の位置）
  const touches = useRef(new Map());
  const penSeen = useRef(false);
  const lastTap = useRef(null);
  const hinted = useRef(false);
  const imageError = useRef(false);
  const shareCache = useRef(null);
  // 書き込みが変わるたびに増やす（共有用に作った画像を作り直すかの判定）
  const rev = useRef(0);
  const change = useCallback((id, list) => {
    rev.current += 1;
    onChange(id, list);
  }, [onChange]);

  // 知らせ（この画面の中の下に出す）。アプリのトーストは、同じ z-[70] で先に body に置かれているので、この画面の下に隠れる。お客様に見せる画面なので、
  // ほかの画面の知らせ（別のお客様のカウンセリングシートが届いた など）は出さず、この画面のものだけをここに出す。
  // 書くのをじゃましないように、触れても下の図に書ける（閉じるボタンは置かない）
  const [notice, setNotice] = useState(null);
  const noticeTimer = useRef(0);
  const notify = useCallback((message, type = 'info', duration = 3200) => {
    clearTimeout(noticeTimer.current);
    setNotice({ message: String(message || ''), type, key: Date.now() });
    noticeTimer.current = setTimeout(() => setNotice(null), duration);
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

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

  // ---- 描く（下: 紙・図・書き込み / 上: 書いている途中の線） ----
  const paintBase = useCallback(() => {
    const sc = scene.current;
    const c = baseRef.current;
    if (!c || !sc.cam) return;
    const ctx = c.getContext('2d');
    ctx.setTransform(sc.dpr, 0, 0, sc.dpr, 0, 0);
    drawPage(ctx, {
      layout: sc.layout, images: sc.images, strokes: sc.strokes, cam: sc.cam, width: sc.stage.w, height: sc.stage.h, label: SCREEN_LABEL,
    });
  }, []);

  const paintLive = useCallback(() => {
    const sc = scene.current;
    const c = liveRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const g = gesture.current;
    if (!g || g.kind !== 'draw' || !sc.cam) return;
    const { s, tx, ty } = sc.cam;
    ctx.setTransform(sc.dpr, 0, 0, sc.dpr, tx * sc.dpr, ty * sc.dpr);
    drawStroke(ctx, g.stroke, sc.layout.base.w * s, sc.layout.base.h * s);
  }, []);

  // 拡大・移動の間は 1コマに 1回だけ描き直す
  const raf = useRef(0);
  const schedule = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      paintBase();
      paintLive();
    });
  }, [paintBase, paintLive]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const syncZoom = useCallback(() => {
    const { cam, limits } = scene.current;
    if (!cam || !limits) return;
    const pct = Math.round((cam.s / limits.fit) * 100);
    const atMin = cam.s <= limits.min * 1.0001;
    const atMax = cam.s >= limits.max * 0.9999;
    setZoom((z) => (z.pct === pct && z.atMin === atMin && z.atMax === atMax ? z : { pct, atMin, atMax }));
  }, []);

  const setCam = useCallback((next) => {
    const sc = scene.current;
    if (!sc.limits) return;
    sc.cam = clampCam(next, sc.layout, sc.stage, sc.limits);
    syncZoom();
    schedule();
  }, [syncZoom, schedule]);

  // 画面の大きさ・ページが変わったら、キャンバスを作り直して開いた時の大きさ（図がいっぱい）にする。線が変わったら描き直す
  useLayoutEffect(() => {
    const sc = scene.current;
    sc.layout = layout;
    sc.strokes = strokes;
    if (!stage.w || !stage.h) return;
    const key = `${layout.page.id}|${stage.w}x${stage.h}|${dpr}`;
    if (sc.fitKey !== key) {
      sc.fitKey = key;
      sc.stage = { w: stage.w, h: stage.h };
      sc.dpr = dpr;
      for (const c of [baseRef.current, liveRef.current]) {
        if (!c) continue;
        c.width = Math.round(stage.w * dpr);
        c.height = Math.round(stage.h * dpr);
      }
      sc.limits = zoomLimits(layout, sc.stage);
      sc.cam = clampCam(fitRect(layout.content, sc.stage), layout, sc.stage, sc.limits);
      syncZoom();
      paintLive();
    }
    paintBase();
  }, [layout, strokes, stage.w, stage.h, dpr, syncZoom, paintBase, paintLive]);

  // 図の画像を読む（読めたら描き直す）
  useEffect(() => {
    for (const f of layout.figures) {
      const { src } = f.view;
      if (scene.current.images.has(src)) continue;
      loadImage(src).then((img) => {
        scene.current.images.set(src, img);
        schedule();
      }).catch(() => {
        if (imageError.current) return;
        imageError.current = true;
        notify('骨格図の画像を読み込めませんでした。通信を確かめて開き直してください', 'error', 6000);
      });
    }
  }, [layout, schedule, notify]);

  // 選んでいるページのボタンが見えるように（スマホでは横にスクロールする）
  useEffect(() => {
    const el = tabsRef.current && tabsRef.current.querySelector(`[data-page="${pageId}"]`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [pageId]);

  // ---- 元に戻す・やり直す ----
  const remember = useCallback((id, before) => {
    const h = histOf(id);
    h.undo.push(before);
    if (h.undo.length > HISTORY_MAX) h.undo.shift();
    h.redo = [];
    setTick((t) => t + 1);
  }, []);

  // 書いている・消している途中か（その間は元に戻す・全部消すをしない）
  const stroking = () => !!gesture.current && (gesture.current.kind === 'draw' || gesture.current.kind === 'erase');

  const undo = useCallback(() => {
    const h = histOf(pageId);
    if (!h.undo.length || stroking()) return;
    h.redo.push(strokes);
    change(pageId, h.undo.pop());
    setTick((t) => t + 1);
  }, [pageId, strokes, change]);

  const redo = useCallback(() => {
    const h = histOf(pageId);
    if (!h.redo.length || stroking()) return;
    h.undo.push(strokes);
    change(pageId, h.redo.pop());
    setTick((t) => t + 1);
  }, [pageId, strokes, change]);

  const clearAll = () => {
    if (!strokes.length || stroking()) return;
    remember(pageId, strokes);
    change(pageId, []);
    notify(`${title}の書き込みを消しました（「元に戻す」で戻せます）`, 'info');
  };

  // ---- 拡大・縮小 ----
  const fit = useCallback(() => {
    const sc = scene.current;
    if (sc.limits) setCam(fitRect(sc.layout.content, sc.stage));
  }, [setCam]);

  const zoomBy = useCallback((factor) => {
    const sc = scene.current;
    if (!sc.cam) return;
    setCam(zoomAt(sc.cam, factor, sc.stage.w / 2, sc.stage.h / 2, sc.limits));
    if (factor > 1 && !hinted.current) {
      hinted.current = true;
      notify(coarsePointer() ? '2本の指で図を動かせます（「移動」を選ぶと指 1本でも）' : 'ホイールで図を動かせます（「移動」を選ぶとドラッグでも）', 'info', 4500);
    }
  }, [setCam, notify]);

  // キー操作: Esc で閉じる、⌘/Ctrl + Z で元に戻す、⌘/Ctrl + Shift + Z・Ctrl + Y でやり直す、+ − で拡大・縮小、0 で開いた時の大きさ
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
        else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
        return;
      }
      if (e.altKey) return;
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(ZOOM_STEP); }
      else if (e.key === '-') { e.preventDefault(); zoomBy(1 / ZOOM_STEP); }
      else if (e.key === '0') { e.preventDefault(); fit(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, undo, redo, zoomBy, fit]);

  // ホイール: 動かす（⌘/Ctrl + ホイール・トラックパッドのピンチは拡大・縮小）。Safari のトラックパッドのピンチ（gesture*）も拡大・縮小
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const at = (e) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    let pinchFrom = 0;
    const onWheel = (e) => {
      const sc = scene.current;
      e.preventDefault();
      if (!sc.cam || stroking() || pinchFrom) return;
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? sc.stage.h : 1;
      if (e.ctrlKey || e.metaKey) {
        const p = at(e);
        const step = Math.max(-0.4, Math.min(0.4, -e.deltaY * k * 0.01));
        setCam(zoomAt(sc.cam, Math.exp(step), p.x, p.y, sc.limits));
        return;
      }
      // Shift + ホイール（横に動かす）が縦の量で来るマウスもある
      const sideways = e.shiftKey && !e.deltaX;
      const dx = (sideways ? e.deltaY : e.deltaX) * k;
      const dy = (sideways ? 0 : e.deltaY) * k;
      setCam({ ...sc.cam, tx: sc.cam.tx - dx, ty: sc.cam.ty - dy });
    };
    // iPhone・iPad の 2本の指は pointer の操作（pinch）で扱うので、指が触れている間の gesture* は使わない
    const onGestureStart = (e) => {
      e.preventDefault();
      const sc = scene.current;
      pinchFrom = touches.current.size || !sc.cam || stroking() ? 0 : sc.cam.s;
    };
    const onGestureChange = (e) => {
      e.preventDefault();
      const sc = scene.current;
      if (!pinchFrom || touches.current.size || !sc.cam) return;
      const p = at(e);
      setCam(zoomAt(sc.cam, (pinchFrom * e.scale) / sc.cam.s, p.x, p.y, sc.limits));
    };
    const onGestureEnd = (e) => {
      e.preventDefault();
      pinchFrom = 0;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('gestureend', onGestureEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [setCam, stageRef]);

  // ---- 指・ペン・マウスの操作 ----
  const localOf = () => {
    const r = liveRef.current.getBoundingClientRect();
    return (ev) => ({ x: ev.clientX - r.left, y: ev.clientY - r.top });
  };
  const strokePoint = (p) => toStrokePoint(scene.current.cam, scene.current.layout, p.x, p.y);
  const capture = (e) => {
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
  };

  const eraseAt = (g, p) => {
    const { cam, layout: L } = scene.current;
    const [x, y] = strokePoint(p);
    const hits = hitStrokes(g.current, x, y, ERASER_PX / (cam.s * L.base.h), L.base.w / L.base.h);
    if (!hits.length) return;
    g.current = g.current.filter((_, i) => !hits.includes(i));
    change(g.page, g.current);
  };

  // 書いている線・消しゴムを終える。cancelFresh: 2本目の指が触れた時（書き始めたばかりの線は 2本の指の操作だったとみなして捨てる）
  const endStroke = (g, { cancelFresh = false } = {}) => {
    gesture.current = null;
    if (g.kind === 'draw') {
      paintLive();
      if (cancelFresh && Date.now() - g.at < FRESH_MS) return;
      remember(g.page, g.before);
      change(g.page, [...g.before, g.stroke]);
    } else if (g.kind === 'erase' && g.current !== g.before) {
      remember(g.page, g.before);
    }
  };

  const startPinch = () => {
    const ids = [...touches.current.keys()].slice(-2);
    const [a, b] = ids.map((id) => touches.current.get(id));
    gesture.current = { kind: 'pinch', ids, cam0: scene.current.cam, m0: mid(a, b), d0: dist(a, b) };
  };

  // 「移動」で 2回たたく: その所を 2倍に（いちばん大きい時は開いた時の大きさに戻す）
  const tapToZoom = (p) => {
    const now = Date.now();
    const prev = lastTap.current;
    if (prev && now - prev.at < DOUBLE_TAP_MS && Math.hypot(prev.p.x - p.x, prev.p.y - p.y) < DOUBLE_TAP_PX) {
      lastTap.current = null;
      const { cam, limits } = scene.current;
      if (cam.s >= limits.max * 0.9999) fit();
      else setCam(zoomAt(cam, 2, p.x, p.y, limits));
      return;
    }
    lastTap.current = { at: now, p };
  };

  const onPointerDown = (e) => {
    const sc = scene.current;
    if (!sc.cam) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const p = localOf()(e);
    const touch = e.pointerType === 'touch';
    if (touch) {
      touches.current.set(e.pointerId, p);
      capture(e);
    }
    if (e.pointerType === 'pen') penSeen.current = true;
    const g = gesture.current;
    // 2本目の指: 拡大・移動にする（ペン・マウスで書いている間に触れた指は手のひらとみなして何もしない）
    if (touch && touches.current.size === 2 && (!g || g.touch)) {
      if (g && g.kind === 'pan') gesture.current = null;
      else if (g && g.kind !== 'pinch') endStroke(g, { cancelFresh: true });
      startPinch();
      return;
    }
    if (g || touches.current.size > 2) return;
    // ペンを使ったあとの指 1本（手のひら）は書かない
    if (touch && penSeen.current && tool !== 'hand') return;
    capture(e);
    if (tool === 'hand') {
      gesture.current = { kind: 'pan', id: e.pointerId, touch, start: p, last: p, moved: false };
      return;
    }
    if (tool === 'eraser') {
      const eg = { kind: 'erase', id: e.pointerId, touch, page: pageId, before: strokes, current: strokes };
      gesture.current = eg;
      eraseAt(eg, p);
      return;
    }
    if (strokes.length >= MAX_STROKES) {
      notify('このページに書ける線の数の上限です。「全部消す」か消しゴムで減らしてください', 'error');
      return;
    }
    const stroke = tool === 'marker'
      ? { tool: 'marker', color: colorOf(colorId), width: MARKER.width, points: [] }
      : { tool: 'pen', color: colorOf(colorId), width: widthOf(widthId), points: [] };
    const [x, y] = strokePoint(p);
    addPoint(stroke.points, x, y, 0, 1, sc.layout.bounds);
    gesture.current = { kind: 'draw', id: e.pointerId, touch, page: pageId, before: strokes, stroke, at: Date.now() };
    paintLive();
  };

  const onPointerMove = (e) => {
    const g = gesture.current;
    const touchKnown = e.pointerType === 'touch' && touches.current.has(e.pointerId);
    if (!g && !touchKnown) return;
    const local = localOf();
    if (touchKnown) touches.current.set(e.pointerId, local(e));
    if (!g) return;
    if (g.kind === 'pinch') {
      if (!g.ids.includes(e.pointerId)) return;
      e.preventDefault();
      const [a, b] = g.ids.map((id) => touches.current.get(id));
      if (a && b) setCam(pinchCam(g.cam0, g.m0, g.d0, mid(a, b), dist(a, b), scene.current.limits));
      return;
    }
    if (g.id !== e.pointerId) return;
    e.preventDefault();
    if (g.kind === 'pan') {
      const p = local(e);
      const { cam } = scene.current;
      if (Math.hypot(p.x - g.start.x, p.y - g.start.y) > 6) g.moved = true;
      setCam({ ...cam, tx: cam.tx + p.x - g.last.x, ty: cam.ty + p.y - g.last.y });
      g.last = p;
      return;
    }
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    const list = coalesced && coalesced.length ? coalesced : [e];
    if (g.kind === 'erase') {
      for (const ev of list) eraseAt(g, local(ev));
      return;
    }
    const { cam, layout: L } = scene.current;
    const minDist = 1.2 / (cam.s * L.base.h);
    const aspect = L.base.w / L.base.h;
    let added = false;
    for (const ev of list) {
      const [x, y] = strokePoint(local(ev));
      if (addPoint(g.stroke.points, x, y, minDist, aspect, L.bounds)) added = true;
    }
    if (added) paintLive();
  };

  const onPointerEnd = (e) => {
    touches.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pinch') {
      // 残った指は、離すまで何もしない（もう一度 2本にすると、また拡大・移動になる）
      if (g.ids.includes(e.pointerId)) gesture.current = null;
      return;
    }
    if (g.id !== e.pointerId) return;
    if (g.kind === 'pan') {
      gesture.current = null;
      if (!g.moved && e.type === 'pointerup') tapToZoom(g.start);
      return;
    }
    endStroke(g);
  };

  // ページを切り替える（書いている途中の線は、そのページに入れて終える）
  const switchPage = (id) => {
    const g = gesture.current;
    if (g && (g.kind === 'draw' || g.kind === 'erase')) endStroke(g);
    else gesture.current = null;
    setPageId(id);
  };

  const pickColor = (id) => {
    setColorId(id);
    if (tool === 'eraser') setTool('pen');
    else if (tool === 'hand') setTool(toolBeforeHand.current === 'marker' ? 'marker' : 'pen');
  };
  const toggleHand = () => {
    if (tool === 'hand') {
      setTool(toolBeforeHand.current);
      return;
    }
    toolBeforeHand.current = tool;
    setTool('hand');
  };

  // ---- 保存・共有 ----
  const fileName = `${fileNamePart(`骨格図_${page.group}${page.label}_${date || ''}${guestName ? `_${guestName}様` : ''}`, '骨格図')}.png`;
  const contentKey = `${pageId}:${rev.current}`;
  const makeFile = async () => {
    const blob = await renderPageImage(layout, strokes, { title: `骨格図・${title}`, guestName, date });
    return new File([blob], fileName, { type: 'image/png' });
  };

  const save = async () => {
    setBusy('save');
    try {
      const file = await makeFile();
      downloadBlob(file, file.name);
      if (isIOS()) notify('「ファイル」アプリのダウンロードに保存しました。写真に保存するには「共有」から「画像を保存」を選んでください', 'success', 6000);
      else notify('画像を保存しました', 'success');
    } catch (err) {
      notify(`画像の保存に失敗しました: ${(err && err.message) || err}`, 'error', 5000);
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
        notify(`画像の作成に失敗しました: ${(err && err.message) || err}`, 'error', 5000);
        return;
      } finally {
        setBusy('');
      }
    }
    try {
      await navigator.share({ files: [file], title: `骨格図・${title}` });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (err && err.name === 'NotAllowedError') {
        notify('画像を用意しました。もう一度「共有」を押してください', 'info', 5000);
        return;
      }
      notify(`共有できませんでした: ${(err && err.message) || err}`, 'error', 5000);
    }
  };

  const drawnIn = (id) => (sketches[id] || EMPTY).length;

  return createPortal(
    <div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="骨格図に書いて説明"
      className="theme-light fixed inset-0 z-[70] flex flex-col bg-[#f4f5f2] text-ink outline-none">
      <header className="flex items-center gap-2 border-b border-line bg-white px-3 pt-[max(.5rem,env(safe-area-inset-top))] pb-2 sm:px-4">
        <Icon name="pencil-line" size={18} className="text-brand-700" />
        <h2 className="min-w-0 truncate text-[15px] font-bold">
          <span className="sm:hidden">骨格図</span><span className="hidden sm:inline">骨格図に書いて説明</span>
        </h2>
        {guestName ? <span className="hidden truncate rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-semibold text-ink-2 md:inline">{guestName} 様</span> : null}
        <div className="ml-auto flex items-center gap-1.5" role="group" aria-label="表示の大きさ・移動">
          <ToolButton toggle label="移動" title="移動: 指 1本・マウスで図を動かす（2回たたくと、その所を拡大）" icon="hand"
            active={tool === 'hand'} onClick={toggleHand} />
          <div className="flex items-center rounded-xl bg-surface-2 p-0.5">
            <button type="button" onClick={() => zoomBy(1 / ZOOM_STEP)} disabled={zoom.atMin} aria-label="縮小" title="縮小（2本の指でつまむ・−）"
              className="flex h-10 w-10 items-center justify-center rounded-[10px] text-ink-2 hover:bg-white disabled:opacity-35">
              <Icon name="minus" size={18} />
            </button>
            <button type="button" onClick={fit} aria-label="全体を表示" title="開いた時の大きさに戻す（0）"
              className="h-10 min-w-[52px] rounded-[10px] px-1 text-[12px] font-bold tabular-nums text-ink-2 hover:bg-white">
              {zoom.pct}%
            </button>
            <button type="button" onClick={() => zoomBy(ZOOM_STEP)} disabled={zoom.atMax} aria-label="拡大" title="拡大（2本の指で広げる・⌘/Ctrl + ホイール・+）"
              className="flex h-10 w-10 items-center justify-center rounded-[10px] text-ink-2 hover:bg-white disabled:opacity-35">
              <Icon name="plus" size={18} />
            </button>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="骨格図を閉じる" title="閉じる（Esc）"
          className="flex h-11 w-11 items-center justify-center rounded-xl text-ink-2 hover:bg-surface-3">
          <Icon name="x" size={22} />
        </button>
      </header>

      <nav ref={tabsRef} className="flex items-center gap-1.5 overflow-x-auto border-b border-line bg-white px-3 py-2 sm:justify-center" aria-label="ページの切り替え">
        {SKETCH_PAGES.map((p, i) => {
          const on = p.id === pageId;
          const n = drawnIn(p.id);
          const newGroup = i > 0 && SKETCH_PAGES[i - 1].group !== p.group;
          return (
            <Fragment key={p.id}>
              {newGroup ? <span className="mx-1 h-6 w-px shrink-0 bg-line" aria-hidden="true" /> : null}
              <button type="button" data-page={p.id} onClick={() => switchPage(p.id)} aria-pressed={on} title={pageTitle(p)}
                className={cx('relative flex h-10 shrink-0 items-center gap-1 rounded-xl px-3 text-[13px] font-semibold transition-colors',
                  on ? 'bg-brand-600 text-white' : 'bg-surface-2 text-ink-2 hover:bg-surface-3')}>
                <span className={cx('text-[11px]', on ? 'text-white/80' : 'text-muted')}>{p.group}</span>{p.label}
                {n ? <span className={cx('ml-0.5 h-2 w-2 rounded-full', on ? 'bg-white' : 'bg-[#e0312b]')} aria-label="書き込みあり" /> : null}
              </button>
            </Fragment>
          );
        })}
      </nav>

      <main ref={stageRef} className="relative min-h-0 flex-1 overflow-hidden bg-[#e7eae4]">
        <canvas ref={baseRef} aria-hidden="true" className="pointer-events-none absolute left-0 top-0"
          style={{ width: stage.w, height: stage.h }} />
        <canvas ref={liveRef} role="img" aria-label={`${title}に書き込む`}
          className={cx('absolute left-0 top-0 touch-none select-none [-webkit-touch-callout:none]',
            tool === 'hand' ? 'cursor-grab active:cursor-grabbing' : tool === 'eraser' ? 'cursor-cell' : 'cursor-crosshair')}
          style={{ width: stage.w, height: stage.h }}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
          onContextMenu={(e) => e.preventDefault()} />
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4" role="status" aria-live="polite">
          {notice ? (
            <div key={notice.key} className="flex max-w-md animate-rise-in items-start gap-2.5 rounded-xl border border-line bg-white px-3.5 py-2.5 text-[13px] font-medium text-ink shadow-pop">
              <Icon name={(TOAST_STYLE[notice.type] || TOAST_STYLE.info).icon} size={17} className={cx('mt-px', (TOAST_STYLE[notice.type] || TOAST_STYLE.info).cls)} />
              <span className="min-w-0 flex-1 leading-relaxed">{notice.message}</span>
            </div>
          ) : null}
        </div>
      </main>

      <footer className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-line bg-white px-2 pt-1.5 pb-[max(.5rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-1" role="group" aria-label="書くもの">
          {COLORS.map((c) => {
            const on = tool !== 'eraser' && tool !== 'hand' && colorId === c.id;
            return (
              <button key={c.id} type="button" onClick={() => pickColor(c.id)}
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
          <ToolButton label="このページの書き込みを全部消す" icon="trash-2" onClick={clearAll} disabled={!strokes.length} />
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
