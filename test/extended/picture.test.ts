import { expect, it } from 'vitest';
import { customFromMap, toGameMap } from '../../src/extended/customMap.ts';
import { heightChains, paletteParts, usedParts } from '../../src/extended/editor/editModel.ts';
import { drawPicture, mapPicture, mapPreview, pickCell, strokeCells, THUMBS_PER_SHEET, thumbSheet } from '../../src/extended/picture.ts';
import { backgroundChips } from '../../src/ui/battle/sheet.ts';
import { loadMap, MAP_COUNT } from '../../src/formats/mapData.ts';
import { dimTerrain, terrainLists } from '../../src/ui/battle/field.ts';
import { cellAt, cellCenter, drawnHeight, onTopFace } from '../../src/ui/battle/hex.ts';
import { drawField, FIELD_W } from '../../src/ui/battle/raster.ts';
import { exe, read } from '../ui/screenCases.ts';

it('부품 견본 그림: 허공 위에 부품마다 한 칸, 어느 부품도 다른 부품에 가리지 않는다(원작 맵 52개)', () => {
  for (let i = 0; i < MAP_COUNT; i++) {
    const base = loadMap(exe, read, i);
    const parts = usedParts(base);
    const { picture, at } = thumbSheet({ exe, read }, base, parts);
    const map = picture.art.map;
    expect(at).toHaveLength(parts.length);
    parts.forEach((part, k) => {
      const c = at[k];
      expect(picture.grid[c.y * 32 + c.x], `맵 ${i} 부품 ${part}`).toBe(part);
      expect(cellAt(map, picture.grid, ...cellCenter(map, picture.grid, c.x, c.y), true), `맵 ${i} 부품 ${part}`).toEqual(c);
    });
    expect(picture.grid.filter((p) => p !== 0)).toHaveLength(parts.filter((p) => p !== 0).length); // 나머지는 허공
  }
});

it('팔레트 견본(높이 사슬마다 가장 낮은 부품)도 견본 그림 여러 장에 나눠 놓으면 어느 것도 가리지 않는다(원작 맵 52개)', () => {
  for (let i = 0; i < MAP_COUNT; i++) {
    const base = loadMap(exe, read, i);
    const reps = heightChains(base, paletteParts(base, backgroundChips(read, base))).map((c) => c[0]);
    for (let from = 0; from < reps.length; from += THUMBS_PER_SHEET) {
      const parts = reps.slice(from, from + THUMBS_PER_SHEET);
      const { picture, at } = thumbSheet({ exe, read }, base, parts);
      const map = picture.art.map;
      expect(at).toHaveLength(parts.length);
      at.forEach((c, k) => expect(cellAt(map, picture.grid, ...cellCenter(map, picture.grid, c.x, c.y, true), true), `맵 ${i + 1} 부품 ${parts[k]}`).toEqual(c));
    }
  }
});

it('맵 에디터 칸 고르기는 그 픽셀에 그려진 칸이다: 한 칸만 어둡게 그려 바뀐 픽셀 중 윗면은 그 칸, 나머지는 그 칸이거나 윗면이 가린 앞 구덩이', () => {
  // 맵 41 (6, 30)·맵 4 (17, 8): 장벽 그림 뒤로 보이는 땅, 맵 39 (17, 9): 사막(+0x60이 그려진 높이), 맵 39의 앞 줄(왼쪽 아래) 칸
  for (const [index, x, y] of [[40, 6, 30], [3, 17, 8], [38, 17, 9], [38, 0, 31]]) {
    const picture = mapPicture({ exe, read }, loadMap(exe, read, index));
    const { sheet, tables, map } = picture.art;
    const lists = terrainLists(sheet, map, picture.grid, 0).lists;
    const plain = drawField(sheet, tables, lists);
    /** 그 칸만 어둡게 그려 바뀐 픽셀 */
    const drawnOf = (cx: number, cy: number) => {
      const dimmed = lists.map((l) => l.slice());
      dimTerrain(dimmed, (dx, dy) => dx === cx && dy === cy);
      const dark = drawField(sheet, tables, dimmed);
      return plain.reduce<number[]>((out, v, i) => (v !== dark[i] ? (out.push(i), out) : out), []);
    };
    /** 그 칸 윗면이 실제 그림에서 1/4도 보이지 않는가 */
    const hiddenTop = (cx: number, cy: number) => {
      const h = drawnHeight(map, picture.grid[cy * 32 + cx]);
      const [mx, my] = cellCenter(map, picture.grid, cx, cy, true);
      let face = 0;
      for (let py = my - 24; py < my + 24; py++) for (let px = mx - 24; px < mx + 24; px++) if (onTopFace(px, py, cx, cy, h)) face++;
      const shown = drawnOf(cx, cy).filter((i) => onTopFace(i % FIELD_W, (i / FIELD_W) | 0, cx, cy, h)).length;
      return shown < face / 4;
    };
    const hidden = new Map<number, boolean>();
    const h = drawnHeight(map, picture.grid[y * 32 + x]);
    const own = drawnOf(x, y);
    const wrong: string[] = [];
    for (const i of own) {
      const [px, py] = [i % FIELD_W, (i / FIELD_W) | 0];
      const c = pickCell(picture, px, py);
      if (c?.x === x && c.y === y) continue;
      if (c && !onTopFace(px, py, x, y, h) && c.y > y) {
        const k = c.y * 32 + c.x;
        if (!hidden.has(k)) hidden.set(k, hiddenTop(c.x, c.y));
        if (hidden.get(k)) continue;
      }
      wrong.push(`${px},${py}→${c ? `${c.x},${c.y}` : 'null'}`);
    }
    expect(own.length, `맵 ${index + 1} (${x}, ${y})`).toBeGreaterThan(50);
    expect(wrong.slice(0, 5), `맵 ${index + 1} (${x}, ${y}) 틀린 픽셀 ${wrong.length}`).toEqual([]);
  }
});

it('맵 에디터 칸 고르기: 그림 밖(끌기가 캔버스를 벗어남)은 칸이 없다', () => {
  const picture = mapPicture({ exe, read }, loadMap(exe, read, 0));
  for (const [px, py] of [[-1, 500], [-23, 500], [1560, 500], [700, -1], [700, 1008]]) expect(pickCell(picture, px, py), `${px}, ${py}`).toBeNull();
});

it('맵 에디터 칸 고르기: 앞 이웃보다 낮아 가린 구덩이는 이웃 높이의 빈 육각형 자리를 가리키면 고른다', () => {
  const base = loadMap(exe, read, 3);
  const grid = new Uint16Array(32 * 32).fill(28); // 평지, 높이 8
  grid[20 * 32 + 10] = 12; // 구덩이: 평지, 높이 4
  const picture = mapPicture({ exe, read }, toGameMap(base, { ...customFromMap(base), grid, stones: [] }));
  const [cx] = cellCenter(picture.art.map, picture.grid, 10, 20);
  const cy = (20 * 2 + 0x18 - 8) * 12 - 0x10; // 이웃 높이(8)로 본 구덩이 윗면 가운데
  for (const [dx, dy] of [[0, 0], [-12, 0], [12, 0], [0, -6], [0, 6]]) expect(pickCell(picture, cx + dx, cy + dy), `${dx}, ${dy}`).toEqual({ x: 10, y: 20 });
  // 이웃의 윗면은 그대로 그 이웃
  expect(pickCell(picture, ...cellCenter(picture.art.map, picture.grid, 10, 19))).toEqual({ x: 10, y: 19 });
  expect(pickCell(picture, ...cellCenter(picture.art.map, picture.grid, 9, 21))).toEqual({ x: 9, y: 21 });
});

it('strokeCells: 한 번에 멀리 끌어도(이벤트 두 개) 사이 칸을 건너뛰지 않는다', () => {
  const base = loadMap(exe, read, 3);
  const picture = mapPicture({ exe, read }, toGameMap(base, { ...customFromMap(base), grid: new Uint16Array(32 * 32).fill(12), stones: [] }));
  const at = (x: number, y: number) => cellCenter(picture.art.map, picture.grid, x, y);
  // 같은 줄 5 → 15: 시작 칸은 빼고 6~15 차례대로
  expect(strokeCells(picture, ...at(5, 10), ...at(15, 10))).toEqual(Array.from({ length: 10 }, (_, i) => ({ x: 6 + i, y: 10 })));
  // 앞으로(아래로) 10줄: 이어진 칸끼리는 이웃(빈 칸 없음)
  const down = strokeCells(picture, ...at(10, 10), ...at(10, 20));
  expect(down.at(-1)).toEqual({ x: 10, y: 20 });
  for (const [a, b] of down.slice(1).map((c, i) => [down[i], c])) expect(Math.abs(a.y - b.y) + Math.abs(a.x - b.x), JSON.stringify([a, b])).toBeLessThanOrEqual(2);
  expect(new Set(down.map((c) => c.y)).size).toBe(10);
});

it('맵 에디터 칸 고르기: 윗면이 잘 보이는 구덩이는 빈 육각형 자리를 가져가지 않는다(그 자리는 그려진 칸)', () => {
  const map = loadMap(exe, read, 3);
  const picture = mapPicture({ exe, read }, map);
  // 맵 4 (25, 15): 높이 7, 앞 이웃 중 낮은 쪽 높이 13 — 그래도 윗면 1,152픽셀 중 607픽셀이 보인다
  const v = Math.min(drawnHeight(map, picture.grid[16 * 32 + 25]), drawnHeight(map, picture.grid[16 * 32 + 26]));
  expect([drawnHeight(map, picture.grid[15 * 32 + 25]), v]).toEqual([7, 13]);
  const [px, py] = [(1 + 1 + 25 * 2) * 24, (15 * 2 + 0x18 - v) * 12 - 0x10]; // 높이 13으로 본 빈 육각형 가운데
  expect(pickCell(picture, px, py)).not.toEqual({ x: 25, y: 15 });
  expect(pickCell(picture, ...cellCenter(map, picture.grid, 25, 15, true))).toEqual({ x: 25, y: 15 }); // 보이는 윗면은 그대로 고른다
});

it('mapPreview: 시작 배치 전장 그림을 6 × 6 칸 평균으로 줄인 260 × 168(원작 맵 정보 창 미리보기 크기)', () => {
  const picture = mapPicture({ exe, read }, loadMap(exe, read, 5));
  const full = drawPicture(picture);
  const small = mapPreview(picture);
  expect(small.length).toBe(260 * 168 * 4);
  for (const [x, y] of [[0, 0], [130, 84], [259, 167], [17, 101]]) {
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let dy = 0; dy < 6; dy++) for (let dx = 0; dx < 6; dx++) sum += full[((y * 6 + dy) * FIELD_W + x * 6 + dx) * 4 + c];
      expect(small[(y * 260 + x) * 4 + c], `${x},${y} ${c}`).toBe(Math.round(sum / 36));
    }
  }
});
