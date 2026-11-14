// 맵 에디터의 전장 그림 영역: 그리기(올린 칸에 원작 커서), 칸 고르기와 끌기, 배율(맞춤·막대·Ctrl+휠·트랙패드 핀치·두 손가락)
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Cell } from '../../engine/command.ts';
import { FIELD_H, FIELD_W } from '../../ui/battle/raster.ts';
import { drawPicture, type MapPicture, pickCell, strokeCells } from '../picture.ts';

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
const WHEEL_RATE = 0.01; // Ctrl+휠·핀치의 deltaY 1당 배율 e^0.01배(마우스 휠 한 칸은 아래 한도로 약 1.28배)
const WHEEL_LIMIT = 25;
const TAP_DELAY = 120; // ms: 터치 한 손가락은 이만큼 기다려, 두 번째 손가락이 오면(핀치) 칠하지 않는다
const TAP_SLOP = 6; // 화면 px: 그 전에 이만큼 움직이면 바로 칠하기 시작

/** 끌기 한 획: 시작할 때 그림으로 칸을 고르고(방금 칠한 높은 칸이 앞 칸을 가리지 않게) 지나간 칸마다 한 번 */
interface Stroke {
  readonly picture: MapPicture;
  last: readonly [number, number];
  readonly seen: Set<number>;
  changed: boolean;
}
/** 배율을 바꾼 뒤 그림 점 (fx, fy)가 화면 점 (cx, cy)에 오게 */
interface Anchor {
  readonly fx: number;
  readonly fy: number;
  readonly cx: number;
  readonly cy: number;
}

/** onUse는 이 획에서 맵이 바뀌었는지 돌려준다(한 획은 되돌리기 한 번). onFit은 영역에 꼭 맞는 배율 */
export function Field({
  picture,
  zoom,
  onZoom,
  onFit,
  hover,
  onHover,
  onUse,
  repeat = false,
}: {
  readonly picture: MapPicture;
  readonly zoom: number;
  readonly onZoom: (z: number) => void;
  readonly onFit: (z: number) => void;
  readonly hover: Cell | null;
  readonly onHover: (c: Cell | null) => void;
  readonly onUse: (x: number, y: number, changed: boolean) => boolean;
  /** 한 획에서 지나온 칸으로 돌아가도 다시 쓴다(마스터 옮기기: 포인터를 따라간다) */
  readonly repeat?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef(zoom); // DOM에 그려진 배율
  const want = useRef(zoom); // 마지막으로 바란 배율(렌더 전에 휠 이벤트가 여럿 와도 쌓이게)
  const anchor = useRef<Anchor | null>(null);
  const center = useRef<{ fx: number; fy: number } | null>(null); // 영역 가운데의 그림 점(막대로 배율을 바꿀 때 붙잡는다)
  const stroke = useRef<Stroke | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number; fx: number; fy: number } | null>(null);
  const waiting = useRef<{ id: number; x: number; y: number; px: number; py: number; timer: number } | null>(null);

  useEffect(() => {
    canvas.current?.getContext('2d')?.putImageData(new ImageData(drawPicture(picture, hover), FIELD_W, FIELD_H), 0, 0);
  }, [picture, hover]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      onFit(clampZoom(Math.min((el.clientWidth - 2) / FIELD_W, (el.clientHeight - 2) / FIELD_H)));
      remember();
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [onFit]);

  const remember = () => {
    const el = box.current;
    const cv = canvas.current;
    if (!el || !cv) return;
    const r = cv.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    center.current = { fx: (b.left + el.clientWidth / 2 - r.left) / shown.current, fy: (b.top + el.clientHeight / 2 - r.top) / shown.current };
  };
  const settle = (a: Anchor, z: number) => {
    const el = box.current;
    const cv = canvas.current;
    if (!el || !cv) return;
    const r = cv.getBoundingClientRect();
    el.scrollLeft += r.left + a.fx * z - a.cx;
    el.scrollTop += r.top + a.fy * z - a.cy;
    remember();
  };
  useLayoutEffect(() => {
    const el = box.current;
    let a = anchor.current;
    anchor.current = null;
    if (!a && center.current && el) {
      const b = el.getBoundingClientRect();
      a = { ...center.current, cx: b.left + el.clientWidth / 2, cy: b.top + el.clientHeight / 2 };
    }
    shown.current = zoom;
    want.current = zoom;
    if (a) settle(a, zoom);
    else remember(); // 처음 그린 뒤에도 가운데 점을 알아 둔다(막대로 처음 바꿀 때 왼쪽 위로 가지 않게)
  }, [zoom]);

  /** 배율을 next로, 화면 점 (cx, cy) 아래의 그림 점(주면 (fx, fy))을 그 자리에 둔다. 배율이 그대로면 옮기기만 */
  const zoomAt = (next: number, cx: number, cy: number, fx?: number, fy?: number) => {
    const cv = canvas.current;
    if (!cv) return;
    const r = cv.getBoundingClientRect();
    const a = { fx: fx ?? (cx - r.left) / shown.current, fy: fy ?? (cy - r.top) / shown.current, cx, cy };
    const z = clampZoom(next);
    want.current = z;
    if (z === shown.current) return settle(a, z);
    anchor.current = a;
    onZoom(z);
  };
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return; // 그냥 휠은 스크롤
      e.preventDefault(); // 브라우저 확대 대신
      zoomRef.current(want.current * Math.exp(-Math.max(-WHEEL_LIMIT, Math.min(WHEEL_LIMIT, e.deltaY)) * WHEEL_RATE), e.clientX, e.clientY);
    };
    // Safari 트랙패드 핀치(GestureEvent)
    let start = 1;
    const gestureStart = (e: Event) => {
      e.preventDefault();
      start = want.current;
    };
    const gestureChange = (e: Event) => {
      e.preventDefault();
      if (pinch.current) return; // iOS는 터치 핀치에도 제스처 이벤트를 낸다: 포인터 핀치 하나로
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      zoomRef.current(start * g.scale, g.clientX, g.clientY);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', gestureStart);
    el.addEventListener('gesturechange', gestureChange);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', gestureStart);
      el.removeEventListener('gesturechange', gestureChange);
    };
  }, []);

  const fieldAt = (clientX: number, clientY: number): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [Math.floor((clientX - r.left) / shown.current), Math.floor((clientY - r.top) / shown.current)];
  };
  const begin = (px: number, py: number) => {
    const c = pickCell(picture, px, py);
    if (!c) return;
    stroke.current = { picture, last: [px, py], seen: new Set([c.y * 32 + c.x]), changed: false };
    stroke.current.changed = onUse(c.x, c.y, false);
  };
  const extend = (px: number, py: number) => {
    const s = stroke.current;
    if (!s) return;
    for (const c of strokeCells(s.picture, s.last[0], s.last[1], px, py)) {
      const k = c.y * 32 + c.x;
      if (s.seen.has(k) && !repeat) continue;
      s.seen.add(k);
      s.changed = onUse(c.x, c.y, s.changed);
    }
    s.last = [px, py];
  };
  const startWaiting = () => {
    const w = waiting.current;
    if (!w) return;
    clearTimeout(w.timer);
    waiting.current = null;
    begin(w.px, w.py);
  };
  const pinchState = () => {
    const [a, b] = [...touches.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  /** 손가락 하나를 뗐다. cancel(시스템 몸짓·손바닥 거부)이면 기다리던 칠하기를 버린다 */
  const release = (e: React.PointerEvent, cancel = false) => {
    if (e.pointerType !== 'touch') return void (stroke.current = null);
    touches.current.delete(e.pointerId);
    const w = waiting.current;
    if (w?.id === e.pointerId) {
      if (cancel) {
        clearTimeout(w.timer);
        waiting.current = null;
      } else startWaiting(); // 짧게 누름: 한 번 칠한다
    }
    if (touches.current.size < 2) pinch.current = null;
    if (touches.current.size === 0) stroke.current = null;
  };

  return (
    <div ref={box} className="ed-field" onScroll={remember}>
      <canvas
        ref={canvas}
        width={FIELD_W}
        height={FIELD_H}
        style={{ width: FIELD_W * zoom, height: FIELD_H * zoom, imageRendering: zoom >= 1 ? 'pixelated' : 'auto' }}
        aria-label="맵 그림"
        onPointerDown={(e) => {
          if (e.pointerType === 'touch') {
            touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            e.currentTarget.setPointerCapture(e.pointerId);
            if (touches.current.size === 1) {
              const [px, py] = fieldAt(e.clientX, e.clientY);
              waiting.current = { id: e.pointerId, x: e.clientX, y: e.clientY, px, py, timer: window.setTimeout(startWaiting, TAP_DELAY) };
            } else if (touches.current.size === 2) {
              if (waiting.current) clearTimeout(waiting.current.timer);
              waiting.current = null;
              stroke.current = null;
              const p = pinchState();
              const [fx, fy] = fieldAt(p.x, p.y);
              pinch.current = { dist: p.dist, zoom: want.current, fx, fy };
            }
            return;
          }
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          begin(...fieldAt(e.clientX, e.clientY));
        }}
        onPointerMove={(e) => {
          if (e.pointerType === 'touch') {
            if (!touches.current.has(e.pointerId)) return;
            touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            const p = pinch.current;
            if (p && touches.current.size === 2) {
              const now = pinchState();
              return zoomRef.current((p.zoom * now.dist) / p.dist, now.x, now.y, p.fx, p.fy); // 손가락 간격에 비례, 두 손가락 가운데로 옮기기
            }
            const w = waiting.current;
            if (w && Math.hypot(e.clientX - w.x, e.clientY - w.y) > TAP_SLOP) startWaiting();
            return extend(...fieldAt(e.clientX, e.clientY));
          }
          const [px, py] = fieldAt(e.clientX, e.clientY);
          onHover(pickCell(stroke.current?.picture ?? picture, px, py));
          extend(px, py);
        }}
        onPointerUp={(e) => release(e)}
        onPointerCancel={(e) => release(e, true)}
        onLostPointerCapture={(e) => e.pointerType !== 'touch' && (stroke.current = null)}
        onPointerLeave={() => onHover(null)}
      />
    </div>
  );
}
