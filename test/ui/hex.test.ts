import { expect, it } from 'vitest';
import { workGrid } from '../../src/engine/rules/terrain.ts';
import { decodeState } from '../../src/engine/state.ts';
import { cellAt, cellCenter, directionAt, isCell } from '../../src/ui/battle/hex.ts';
import { inflateBlock, readGolden } from '../engine/block.ts';
import { mapOf } from './screenCases.ts';

interface HitCase {
  readonly args: { readonly label: string; readonly block: string; readonly cells: readonly (readonly [number, number])[]; readonly directions: readonly (readonly [number, number, number, number])[] };
  readonly expected: { readonly cells: readonly (readonly [number, number])[]; readonly directions: readonly number[] };
}
const cases = readGolden<HitCase>('hitTest');

it('칸과 방향이 원작과 같다', () => {
  for (const c of cases) {
    const state = decodeState(inflateBlock(c.args.block));
    const map = mapOf(new DataView(inflateBlock(c.args.block).buffer).getInt32(0x2d4, true));
    const grid = workGrid(map, state);
    const cells = c.args.cells.map(([px, py]) => {
      const cell = cellAt(map, grid, px, py);
      return cell ? [cell.x, cell.y] : [-1, -1];
    });
    expect(cells, c.args.label).toEqual(c.expected.cells);
    expect(c.args.directions.map(([px, py, x, y]) => directionAt(map, grid, px, py, x, y)), c.args.label).toEqual(c.expected.directions);
  }
});

it('칸이 아닌 지형은 고르지 않는다', () => {
  const c = cases[0];
  const map = mapOf(0);
  const grid = workGrid(map, decodeState(inflateBlock(c.args.block)));
  const picked = c.expected.cells.filter(([x]) => x >= 0);
  expect(picked.length).toBeGreaterThan(0);
  for (const [x, y] of picked) expect(isCell(map, grid, x, y)).toBe(true);
});

it('맵 에디터는 벽·장벽·하늘 칸도 그려진 높이(+0x61)에서 고른다', () => {
  const map = mapOf(3);
  for (const part of [0, 76]) {
    // 0: 하늘(종류 0xb, 높이 0), 76: 장벽(종류 0xa, 판정 높이 +0x60 = 2, 그려진 높이 +0x61 = 15)
    const grid = new Uint16Array(32 * 32).fill(part);
    const [px, py] = cellCenter(map, grid, 10, 11);
    expect(cellAt(map, grid, px, py), `부품 ${part}`).toBeNull();
    expect(cellAt(map, grid, px, py, true), `부품 ${part}`).toEqual({ x: 10, y: 11 });
  }
});

it('맵 에디터는 앞 칸 옆면(기둥 몸통)을 누르면 그 칸을 고른다(뒤에 가린 칸을 고르지 않음)', () => {
  const map = mapOf(3);
  const grid = new Uint16Array(32 * 32); // 부품 0: 하늘, 높이 0
  grid[20 * 32 + 10] = 76; // 그려진 높이 15인 장벽 하나
  const [px, py] = cellCenter(map, grid, 10, 20);
  const body = py + 4 * 12; // 윗면에서 칩 네 줄 아래: 기둥 몸통
  expect(cellAt(map, grid, px, body, true)).toEqual({ x: 10, y: 20 });
});

it('맵 에디터는 사막·눈 윗부품(+0x60 = +0x61 + 1)을 그려진 높이(+0x60)에서 고른다', () => {
  const map = mapOf(38);
  const grid = workGrid(map, { waterLevel: 0, stones: [] });
  expect(grid[9 * 32 + 17]).toBe(14); // 사막: +0x60 4, +0x61 3
  const [px, py] = cellCenter(map, grid, 17, 9);
  expect(cellAt(map, grid, px, py - 18, true)).toEqual({ x: 17, y: 9 }); // 그려진 윗면 가운데 칩 줄, +0x61로 보면 윗면 위쪽 칩 줄의 삼각형 밖
  expect(cellCenter(map, grid, 17, 9, true)).toEqual([px, py - 12]);
});
