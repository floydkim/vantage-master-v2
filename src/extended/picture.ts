// 맵의 원작 전장 그림(시작 배치): 확장판 준비 화면 미리보기와 맵 에디터가 쓴다
import type { Cell } from '../engine/command.ts';
import { startFreeBattle } from '../engine/battleStart.ts';
import { workGrid } from '../engine/rules/terrain.ts';
import type { GameState } from '../engine/state.ts';
import { startTurn } from '../engine/turn.ts';
import type { GameMap } from '../formats/mapData.ts';
import { readFreeModeNames, readMasterTable } from '../formats/masterTable.ts';
import { engineData } from '../ui/battle/data.ts';
import { CHIPS_X, SKY_START } from '../ui/battle/field.ts';
import { cellAt, cellCenter, drawnHeight, holeAt, onTopFace } from '../ui/battle/hex.ts';
import type { Original } from '../ui/battle/original.ts';
import { NO_OVERLAY } from '../ui/battle/overlay.ts';
import { FIELD_H, FIELD_W } from '../ui/battle/raster.ts';
import { type BattleArt, battleColors, drawBattle, loadBattleArt, terrainFor, toRgba } from '../ui/battle/screen.ts';
import { CHIP_H, CHIP_W, TRANSPARENT } from '../ui/battle/sheet.ts';
import { customFromMap, toGameMap } from './customMap.ts';

export interface MapPicture {
  readonly art: BattleArt;
  readonly state: GameState;
  /** 그려지는 격자(마정석 소유가 부품 번호에 들어감) */
  readonly grid: Uint16Array;
  readonly colors: Uint8Array;
}

const CURSOR_FRAME = 2; // 원작 커서 프레임 0~4 중 칸을 어둡게 하지 않는 것
/** 부품 견본으로 오려 낼 크기: 칸 윗면(칩 두 개 너비, 칩 줄 세 개에 걸침) */
export const THUMB_W = 2 * CHIP_W;
export const THUMB_H = 3 * CHIP_H;

export function mapPicture({ exe, read }: Pick<Original, 'exe' | 'read'>, map: GameMap, masters: readonly [number, number] = [0, 1], levels: readonly [number, number] = [23, 23]): MapPicture {
  const data = engineData(exe, read, map);
  const { state } = startTurn(
    data,
    startFreeBattle({ masters: readMasterTable(exe), oa: data.oa, names: readFreeModeNames(exe) }, map, [
      { master: masters[0], level: levels[0] },
      { master: masters[1], level: levels[1] },
    ]),
  );
  const art = loadBattleArt(exe, read, map);
  return { art, state, grid: workGrid(map, state), colors: battleColors(art, state) };
}

/** 전장 그림 RGBA(FIELD_W × FIELD_H). cursor 칸에 원작 커서, units가 거짓이면 유닛·커서 없이 땅만 */
export function drawPicture(p: MapPicture, cursor: Cell | null = null, units = true): Uint8ClampedArray<ArrayBuffer> {
  const overlay = cursor ? { ...NO_OVERLAY, cursor: { ...cursor, frame: CURSOR_FRAME } } : NO_OVERLAY;
  return toRgba(drawBattle(p.art, p.state, { water: 0, sky: SKY_START }, overlay, units ? undefined : []), p.colors);
}

const PREVIEW_STEP = 6; // 전장 1560 × 1008 → 원작 맵 정보 창 미리보기 260 × 168

/** 확장판 맵 정보 창의 내 맵 미리보기(RGBA 260 × 168): 시작 배치 전장 그림을 6 × 6 칸 평균으로 줄인다 */
export function mapPreview(p: MapPicture): Uint8ClampedArray<ArrayBuffer> {
  const full = drawPicture(p);
  const [w, h] = [FIELD_W / PREVIEW_STEP, FIELD_H / PREVIEW_STEP];
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let dy = 0; dy < PREVIEW_STEP; dy++) for (let dx = 0; dx < PREVIEW_STEP; dx++) sum += full[((y * PREVIEW_STEP + dy) * FIELD_W + x * PREVIEW_STEP + dx) * 4 + c];
        out[(y * w + x) * 4 + c] = Math.round(sum / (PREVIEW_STEP * PREVIEW_STEP));
      }
    }
  }
  return out;
}

/** 견본을 놓는 칸 줄: 한 줄에 32개, 두 줄 사이는 높이 23인 부품도 뒷줄을 가리지 않는 간격 */
const THUMB_ROWS = [10, 23];
/** 견본 그림 한 장에 놓는 부품 수(더 많으면 여러 장) */
export const THUMBS_PER_SHEET = 32 * THUMB_ROWS.length;

/** 부품 견본 그림: 허공(부품 0, 모든 원작 맵 같음)에 부품을 늘어놓은 맵의 그림. at[i]는 parts[i]를 놓은 칸(줄이 모자라면 뒤는 빠짐) */
export function thumbSheet(original: Pick<Original, 'exe' | 'read'>, base: GameMap, parts: readonly number[]): { readonly picture: MapPicture; readonly at: readonly Cell[] } {
  const grid = new Uint16Array(32 * 32);
  const at = parts.slice(0, 32 * THUMB_ROWS.length).map((part, i) => {
    const c = { x: i % 32, y: THUMB_ROWS[i >> 5] };
    grid[c.y * 32 + c.x] = part;
    return c;
  });
  return { picture: mapPicture(original, toGameMap(base, { ...customFromMap(base), grid, stones: [] })), at };
}

/** 맵 에디터의 칸 고르기: 그 픽셀에 그려진 지형 겹의 칸(drawChip과 같은 차례로 앞 겹의 불투명 픽셀이 이긴다, 가림 무늬·어긋남 포함).
 *  다만 그 픽셀이 뒤 칸의 옆면이고 앞에 가린 구덩이(holeAt)의 빈 육각형 자리면 구덩이. 그림이 없는 픽셀(허공 칸·빈 하늘)은 cellAt(editing), 그림 밖은 null */
export function pickCell({ art, grid }: MapPicture, px: number, py: number): Cell | null {
  if (px < 0 || py < 0 || px >= FIELD_W || py >= FIELD_H) return null;
  const { map } = art;
  const owner = drawnCell(art, grid, px, py);
  const hole = holeAt(map, grid, px, py, (x, y) => topHidden(art, grid, x, y));
  if (hole && (!owner || (hole.y > owner.y && !onTopFace(px, py, owner.x, owner.y, drawnHeight(map, grid[owner.y * 32 + owner.x]))))) return hole;
  return owner ?? cellAt(map, grid, px, py, true);
}

const STROKE_STEP = 6; // 픽셀: 칸(48 × 24)보다 촘촘히

/** 끌기 한 번(픽셀 a → b, a는 빼고)이 지나는 칸들을 차례대로(이어진 같은 칸은 하나): 빠르게 끌어 이벤트 사이가 멀어도 칸을 건너뛰지 않게 */
export function strokeCells(p: MapPicture, ax: number, ay: number, bx: number, by: number): Cell[] {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / STROKE_STEP));
  const out: Cell[] = [];
  let last = pickCell(p, ax, ay);
  for (let i = 1; i <= n; i++) {
    const c = pickCell(p, Math.round(ax + ((bx - ax) * i) / n), Math.round(ay + ((by - ay) * i) / n));
    if (c && (last?.x !== c.x || last.y !== c.y)) out.push((last = c));
  }
  return out;
}

const SHOWN_TOP = 1 / 4; // 윗면 픽셀이 이만큼도 그려지지 않으면 가린 칸
const hiddenTops = new WeakMap<BattleArt, Map<number, boolean>>();

/** 칸 윗면이 가렸는가: 윗면 육각형 픽셀 중 그 칸으로 그려진 것이 1/4 미만(그림 자료마다 칸별로 한 번 센다) */
function topHidden(art: BattleArt, grid: Uint16Array, x: number, y: number): boolean {
  let cache = hiddenTops.get(art);
  if (!cache) hiddenTops.set(art, (cache = new Map()));
  const k = y * 32 + x;
  let hidden = cache.get(k);
  if (hidden === undefined) {
    const h = drawnHeight(art.map, grid[k]);
    const [cx, cy] = cellCenter(art.map, grid, x, y, true);
    let face = 0;
    let shown = 0;
    for (let py = cy - CHIP_W; py < cy + CHIP_W; py++) {
      for (let px = cx - CHIP_W; px < cx + CHIP_W; px++) {
        if (!onTopFace(px, py, x, y, h)) continue;
        face++;
        const d = px >= 0 && py >= 0 && px < FIELD_W && py < FIELD_H ? drawnCell(art, grid, px, py) : null;
        if (d?.x === x && d.y === y) shown++;
      }
    }
    cache.set(k, (hidden = shown < face * SHOWN_TOP));
  }
  return hidden;
}

/** 그 픽셀에 그려진 지형 겹의 칸(없으면 null) */
function drawnCell(art: BattleArt, grid: Uint16Array, px: number, py: number): Cell | null {
  const c = px % CHIP_W;
  const r = py % CHIP_H;
  for (const l of terrainFor(art, grid, 0).lists[((py / CHIP_H) | 0) * CHIPS_X + ((px / CHIP_W) | 0)]) {
    const sc = c - l.dx;
    const sr = r - l.dy;
    if (sc < 0 || sc >= CHIP_W || sr < 0 || sr >= CHIP_H) continue;
    if (l.mask && (art.tables.masks[l.mask - 1][sr] >>> sc) & 1) continue;
    if (art.sheet.chips[l.chip * CHIP_W * CHIP_H + sr * CHIP_W + sc] !== TRANSPARENT) return { x: l.cellX, y: l.cellY };
  }
  return null;
}

/** 견본을 오려 낼 왼쪽 위 픽셀 */
export function thumbOrigin({ art: { map }, grid }: MapPicture, c: Cell): [number, number] {
  const [cx, cy] = cellCenter(map, grid, c.x, c.y, true);
  return [cx - CHIP_W, cy - THUMB_H / 2]; // 가운데는 칩 줄 셋 중 가운데 줄
}
