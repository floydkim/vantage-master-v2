// 전장 칸·방향 판정. 좌표는 확대 1 픽셀(전장 DIB, 칩 24 × 12). 원작 창 처리기(0x40f231 등)가 DPtoLP 뒤 이 좌표로 맞춘다.
import type { Cell } from '../../engine/command.ts';
import { cdiv } from '../../engine/rules/cint.ts';
import { GRID, partByte } from '../../engine/rules/terrain.ts';
import type { GameMap } from '../../formats/mapData.ts';
import { CHIP_H, CHIP_W } from './sheet.ts';

const NOT_CELLS = [0x10, 0xa, 0xb];

/** 고를 수 있는 칸인지: 지형 종류(부품 +0x62)가 0x10·0xa·0xb가 아니다 (vmv2.exe 0x004034e0) */
export const isCell = (map: GameMap, grid: Uint16Array, x: number, y: number): boolean =>
  !NOT_CELLS.includes(partByte(map, grid[y * GRID + x], 0x62));

/** 픽셀이 가리키는 칸. 지형 목록(0x43be78)과 같은 차례로 칸 줄을 위에서 내려가며 칸 윗면·앞면을 본다 (vmv2.exe 0x004031c5).
 *  원작은 칸 윗면만 보고 앞 칸 옆면 뒤에 가린 칸도 고른다. editing이면(맵 에디터가 그림이 없는 픽셀에) 보이는 것 쪽으로 고른다:
 *  고를 수 없는 지형도 고르고, 높이는 그려진 높이(drawnHeight), 윗면 아래(그 칸의 옆면·기둥 몸통)도 그 칸이다 */
export function cellAt(map: GameMap, grid: Uint16Array, px: number, py: number, editing = false): Cell | null {
  const chipX = cdiv(px, CHIP_W);
  const chipY = cdiv(py, CHIP_H);
  const inX = px % CHIP_W;
  const inY = py % CHIP_H;
  let row = 0x17 - (chipY & 1);
  let top = cdiv(chipY + 0x18, 2);
  const bottom = Math.max(cdiv(chipY, 2), 0xb);
  if (top > 0x2b) {
    row -= top * 2 - 0x56;
    top = 0x2b;
  }
  for (; bottom < top; row -= 2, top--) {
    const y = top - 0xc;
    const x = (y & 1) === 0 ? cdiv(chipX, 2) : cdiv(chipX + 1, 2) - 1;
    if (x < 0 || x >= GRID || (!editing && !isCell(map, grid, x, y))) continue;
    const h = editing ? drawnHeight(map, grid[y * GRID + x]) : partByte(map, grid[y * GRID + x], 0x60);
    // row는 이 칸에서 본 픽셀의 높이: h + 2가 윗면의 위쪽 칩 줄, h가 아래쪽 칩 줄, h보다 낮으면 윗면 아래(옆면)
    if (h > row) {
      if (editing) return { x, y };
      continue;
    }
    // 칩 안의 경사: 칸 줄과 칩 x의 홀짝에 따라 왼쪽이 높거나 오른쪽이 높다
    const rising = ((y + chipX) & 1) === 0;
    const edge = (flip: boolean) => CHIP_H - cdiv(flip ? 0x17 - inX : inX, 3);
    if (row === h && (editing || inY < edge(rising))) return { x, y }; // 윗면 아래쪽 삼각형(맵 에디터는 그 밑 옆면도)
    if (row === h + 1) return { x, y };
    if (row === h + 2 && inY >= edge(!rising)) return { x, y }; // 윗면 위쪽 삼각형
  }
  return null;
}

/** 칸 (x, y)에서 픽셀 쪽 방향 0~5: 중심에서 좌우와 기울기 1/3 두 선으로 나눈다 (vmv2.exe 0x004033ee) */
export function directionAt(map: GameMap, grid: Uint16Array, px: number, py: number, x: number, y: number): number {
  const [cx, cy] = cellCenter(map, grid, x, y);
  if (px < cx) {
    const d = cdiv(cx - px, 3);
    return py < cy - d ? 1 : py < cy + d ? 0 : 5;
  }
  const d = cdiv(px - cx, 3);
  return py < cy - d ? 2 : py < cy + d ? 3 : 4;
}

/** 그려진 윗면 높이: 대개 +0x61, 장벽은 +0x61이 더 높고 사막·눈의 윗부품은 +0x60(= +0x61 + 1)에 그려진다 */
export const drawnHeight = (map: GameMap, part: number): number => Math.max(partByte(map, part, 0x60), partByte(map, part, 0x61));

/** 칸 (x, y) 윗면의 가운데 픽셀. 원작(방향 판정)은 +0x61, editing이면 그려진 높이 */
export function cellCenter(map: GameMap, grid: Uint16Array, x: number, y: number, editing = false): [number, number] {
  const h = editing ? drawnHeight(map, grid[y * GRID + x]) : partByte(map, grid[y * GRID + x], 0x61);
  return [((y & 1) + 1 + x * 2) * CHIP_W, (y * 2 + 0x18 - h) * CHIP_H - 0x10];
}

/** 칸 줄 y에서 픽셀의 칩 열이 가리키는 칸 x(홀수 줄은 반 칸 오른쪽) */
const columnX = (chipX: number, y: number) => ((y & 1) === 0 ? cdiv(chipX, 2) : cdiv(chipX + 1, 2) - 1);

/** 픽셀이 칸 (x, y)를 높이 h에 둔 윗면 육각형 안인가(cellAt의 윗면 판정, 이 칸에서 본 픽셀 높이 row = 0x17 − 칩 줄 + 2y) */
export function onTopFace(px: number, py: number, x: number, y: number, h: number): boolean {
  const chipX = cdiv(px, CHIP_W);
  const inX = px % CHIP_W;
  const inY = py % CHIP_H;
  if (columnX(chipX, y) !== x) return false;
  const row = 0x17 - cdiv(py, CHIP_H) + 2 * y;
  const rising = ((y + chipX) & 1) === 0;
  const edge = (flip: boolean) => CHIP_H - cdiv(flip ? 0x17 - inX : inX, 3);
  return (row === h && inY < edge(rising)) || row === h + 1 || (row === h + 2 && inY >= edge(!rising));
}

/** 맵 에디터: 앞(아래 줄) 두 이웃보다 낮고 윗면이 가린(hidden) 칸(구덩이)을 낮은 쪽 이웃 높이로 올려 본 윗면이 픽셀을 덮으면 그 칸(앞 줄부터) */
export function holeAt(map: GameMap, grid: Uint16Array, px: number, py: number, hidden: (x: number, y: number) => boolean): Cell | null {
  const chipX = cdiv(px, CHIP_W);
  const height = (x: number, y: number) => drawnHeight(map, grid[y * GRID + x]);
  for (let y = GRID - 2; y >= 0; y--) {
    const x = columnX(chipX, y);
    const front = (y & 1) === 0 ? x - 1 : x; // 아래 줄 이웃은 front·front + 1
    if (front < 0 || front + 1 >= GRID) continue;
    const v = Math.min(height(front, y + 1), height(front + 1, y + 1));
    if (height(x, y) < v && onTopFace(px, py, x, y, v) && hidden(x, y)) return { x, y };
  }
  return null;
}
