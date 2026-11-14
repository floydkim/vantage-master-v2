import { expect, it } from 'vitest';
import { customFromMap } from '../../src/extended/customMap.ts';
import { applyTool, heightChains, heightVariant, newMap, paletteParts, redo, replaceMap, startEdit, stroke, undo, usedParts } from '../../src/extended/editor/editModel.ts';
import { loadMap, MAP_COUNT } from '../../src/formats/mapData.ts';
import { backgroundChips, buildSheet } from '../../src/ui/battle/sheet.ts';
import { exe, read } from '../ui/screenCases.ts';

const base = loadMap(exe, read, 3);
const isStone = (p: number) => (base.parts[p * 100 + 0x63] & 0x80) !== 0;
const plainPart = [...base.grid].find((p) => !isStone(p))!;
const stonePart = [...base.grid].find(isStone)!;
const fresh = () => startEdit(customFromMap(base));

it('paint는 칸 부품을 바꾸고 되돌리기·다시가 된다', () => {
  const e0 = fresh();
  const c = 5 * 32 + 6;
  const other = usedParts(base).find((p) => p !== e0.map.grid[c] && !isStone(p))!;
  const { edit: e1 } = applyTool(e0, base, { kind: 'paint', part: other }, 6, 5);
  expect([e1.map.grid[c], e1.dirty, e1.undo.length]).toEqual([other, true, 1]);
  expect(e0.map.grid[c]).not.toBe(other); // 앞 상태는 그대로
  const e2 = undo(e1);
  expect([e2.map.grid[c], e2.redo.length]).toEqual([e0.map.grid[c], 1]);
  expect(redo(e2).map.grid[c]).toBe(other);
  // 끌기: continuing이면 되돌리기 칸을 더하지 않는다
  const { edit: e3 } = applyTool(e1, base, { kind: 'paint', part: other }, 7, 5, true);
  expect([e3.map.grid[5 * 32 + 7], e3.undo.length]).toEqual([other, 1]);
  expect(undo(e3).map.grid[5 * 32 + 7]).toBe(e0.map.grid[5 * 32 + 7]);
  // 같은 부품이면 바뀐 것 없음
  expect(applyTool(e1, base, { kind: 'paint', part: other }, 6, 5).edit).toBe(e1);
});

it('master는 자리를 옮기고 같은 칸이면 방향을 돌린다', () => {
  const e0 = fresh();
  const { edit: e1 } = applyTool(e0, base, { kind: 'master', side: 1 }, 2, 3);
  expect(e1.map.masters[1]).toEqual({ x: 2, y: 3, direction: e0.map.masters[1].direction });
  expect(e1.map.masters[0]).toEqual(e0.map.masters[0]);
  const { edit: e2 } = applyTool(e1, base, { kind: 'master', side: 1 }, 2, 3);
  expect(e2.map.masters[1].direction).toBe((e0.map.masters[1].direction + 1) % 6);
  let e = e2;
  for (let k = 0; k < 5; k++) e = applyTool(e, base, { kind: 'master', side: 1 }, 2, 3).edit;
  expect(e.map.masters[1].direction).toBe((e0.map.masters[1].direction + 6) % 6);
});

it('stone은 마정석 칸에서만 소유를 돌린다', () => {
  const e0 = fresh();
  const c = [...e0.map.grid].findIndex(isStone);
  const [x, y] = [c % 32, Math.floor(c / 32)];
  const owner = (e: typeof e0) => e.map.stones.find((s) => s.x === x && s.y === y)?.owner ?? 0;
  const seq = [owner(e0)];
  let e = e0;
  for (let k = 0; k < 3; k++) {
    e = applyTool(e, base, { kind: 'stone' }, x, y).edit;
    seq.push(owner(e));
  }
  const next = (o: number) => (o + 1) % 3;
  expect(seq).toEqual([seq[0], next(seq[0]), next(next(seq[0])), seq[0]]);
  const p = [...e0.map.grid].findIndex((q) => !isStone(q));
  expect(applyTool(e0, base, { kind: 'stone' }, p % 32, Math.floor(p / 32)).edit).toBe(e0);
});

it('마정석이 아닌 부품으로 칠하면 소유 기록이 지워진다', () => {
  const e0 = fresh();
  const s = e0.map.stones[0];
  const { edit } = applyTool(e0, base, { kind: 'paint', part: plainPart }, s.x, s.y);
  expect(edit.map.stones.some((t) => t.x === s.x && t.y === s.y)).toBe(false);
  const kept = applyTool(e0, base, { kind: 'paint', part: stonePart }, s.x, s.y).edit;
  expect(kept.map.stones.some((t) => t.x === s.x && t.y === s.y)).toBe(true);
});

it('pick은 그 칸 부품을 돌려준다', () => {
  const e0 = fresh();
  const r = applyTool(e0, base, { kind: 'pick' }, 9, 4);
  expect([r.picked, r.edit]).toEqual([e0.map.grid[4 * 32 + 9], e0]);
});

it('usedParts는 중복 없이 오름차순', () => {
  const parts = usedParts(base);
  expect(parts).toEqual([...new Set(base.grid)].sort((a, b) => a - b));
  expect(parts.length).toBeGreaterThan(1);
});

it('replaceMap(속성 바꾸기)은 되돌릴 수 있고 저장 표시를 세운다', () => {
  const e0 = fresh();
  const e1 = replaceMap(e0, { ...e0.map, name: '새 이름', startMinute: 90 });
  expect([e1.map.name, e1.map.startMinute, e1.dirty, e1.undo.length]).toEqual(['새 이름', 90, true, 1]);
  expect(undo(e1).map.name).toBe(e0.map.name);
});

it('newMap: 바탕 맵을 그대로 빌리되 이름은 우리 글(공유물에 원작 맵 이름이 들어가지 않게)', () => {
  const m = newMap(base);
  expect(m.name).toBe('새 맵 (바탕 4)');
  expect({ ...m, name: '' }).toEqual({ ...customFromMap(base), name: '' });
});

it('stroke: 같은 부품 칸에서 시작한 끌기도 처음 실제로 바뀐 칸에서 되돌리기 칸을 하나 넣는다', () => {
  const e0 = fresh();
  const same = e0.map.grid[5 * 32 + 6];
  const other = usedParts(base).find((p) => p !== same && !isStone(p) && p !== e0.map.grid[5 * 32 + 7])!;
  const tool = { kind: 'paint', part: same } as const;
  const s1 = stroke(e0, base, tool, 6, 5, false); // 누른 칸은 이미 그 부품
  expect([s1.changed, s1.edit]).toEqual([false, e0]);
  const s2 = stroke(s1.edit, base, { kind: 'paint', part: other }, 7, 5, s1.changed);
  expect([s2.changed, s2.edit.undo.length]).toEqual([true, 1]);
  const s3 = stroke(s2.edit, base, { kind: 'paint', part: other }, 8, 5, s2.changed);
  expect(s3.edit.undo.length).toBe(1); // 같은 획
  expect([...undo(s3.edit).map.grid]).toEqual([...e0.map.grid]);
});

it('heightVariant: 모양이 같고 높이만 한 단 다른 부품(번호 ±4, 종류·성질 같고 두 높이 바이트가 함께 ±1)', () => {
  expect(heightVariant(base, 12, 1)).toBe(16); // 평지 높이 4 → 5
  expect(heightVariant(base, 16, -1)).toBe(12);
  expect(heightVariant(base, 28, 1)).toBe(32); // 바탕 격자에 안 쓰인 부품도 같은 모양이면
  expect(heightVariant(base, 216, 1)).toBe(220); // 물결 움직이는 부품(칩은 프레임마다 달라 비교하지 않음)
  expect(heightVariant(base, 12, -1)).toBe(8);
  expect(heightVariant(base, 68, -1)).toBeNull(); // 높이 13 장벽의 아래 짝 없음
  expect(heightVariant(base, 0, -1)).toBeNull();
  expect(heightVariant(base, 508, 1)).toBeNull(); // 표 밖
});

it('height 도구는 칸 높이만 바꾸고(짝이 없으면 그대로) 마정석 소유는 둔다', () => {
  const at = base.grid.indexOf(12);
  const [x, y] = [at % 32, (at / 32) | 0];
  const up = applyTool(fresh(), base, { kind: 'height', step: 1 }, x, y).edit;
  expect(up.map.grid[at]).toBe(16);
  expect(up.undo).toHaveLength(1);
  expect(applyTool(up, base, { kind: 'height', step: -1 }, x, y).edit.map.grid[at]).toBe(12);
  const top = base.grid.indexOf(68);
  const same = fresh();
  expect(applyTool(same, base, { kind: 'height', step: -1 }, top % 32, (top / 32) | 0).edit).toBe(same);
  const s = customFromMap(base).stones[0];
  const raised = applyTool(fresh(), base, { kind: 'height', step: 1 }, s.x, s.y).edit.map;
  expect(raised.stones).toEqual(customFromMap(base).stones);
});

it('heightVariant: 마정석은 소유 짝(+12·+24)까지 같은 높이·종류여야 짝이다(다른 마정석 묶음의 진영 그림을 고르지 않게)', () => {
  const map7 = loadMap(exe, read, 6);
  expect(map7.parts[436 * 100 + 0x61]).toBe(6);
  expect(map7.parts[448 * 100 + 0x61]).toBe(10); // 436의 진영 2 짝은 높이가 다르다
  expect(heightVariant(map7, 440, -1)).toBeNull();
});

it('paletteParts: 바탕 맵 부품 표에서 칠할 수 있는 부품(격자에 쓰인 것 + 칩이 있고 모두 칩 범위 안인 지형 종류 17 미만·높이 23 이하, 움직이는 부품은 첫 프레임)', () => {
  const counts: number[] = [];
  for (let i = 0; i < MAP_COUNT; i++) {
    const m = loadMap(exe, read, i);
    const chips = backgroundChips(read, m);
    const parts = paletteParts(m, chips);
    for (const u of usedParts(m)) expect(parts, `맵 ${i + 1} 쓰인 ${u}`).toContain(u);
    expect([...parts].sort((a, b) => a - b)).toEqual(parts);
    for (const p of parts) {
      if (usedParts(m).includes(p)) continue;
      const b = (o: number) => m.parts[p * 100 + o];
      expect(b(0x62) < 17 && b(0x61) <= 23 && !(b(0x63) & 2 && p % 4), `맵 ${i + 1} 부품 ${p}`).toBe(true);
      const chipsOf = Array.from({ length: 48 }, (_, k) => b(k * 2) | (b(k * 2 + 1) << 8)).filter((c) => c !== 0x7ff);
      expect(chipsOf.length > 0 && chipsOf.every((c) => c < chips), `맵 ${i + 1} 부품 ${p}`).toBe(true);
    }
    counts.push(parts.length);
  }
  expect(counts[3]).toBeLessThan(197);
});

it('backgroundChips: 테마 배경 칩 수(DATA 배경 그림, 시트의 배경 칸 0x400 안). 그 밖 칩 번호는 시트의 빈(검은) 칸을 그린다', () => {
  for (const i of [0, 3, 10, 38]) {
    const m = loadMap(exe, read, i);
    const n = backgroundChips(read, m);
    expect(n, `맵 ${i + 1}`).toBe(Math.min(0x400, read(m.header.backgroundId).length / 288));
    expect(n).toBeLessThan(buildSheet(exe, read, m).chips.length / 288);
  }
});

it('paletteParts: 마정석은 소유 그림 짝(+12·+24)이 같은 종류·높이 마정석일 때만(소유를 정해도 모양·높이가 그대로)', () => {
  for (let i = 0; i < MAP_COUNT; i++) {
    const m = loadMap(exe, read, i);
    const b = (p: number, o: number) => m.parts[p * 100 + o];
    const used = usedParts(m);
    for (const p of paletteParts(m, backgroundChips(read, m))) {
      if (used.includes(p) || !(b(p, 0x63) & 0x80)) continue;
      for (const o of [p + 12, p + 24]) expect(o < 512 && b(o, 0x63) & 0x80 && b(o, 0x62) === b(p, 0x62) && b(o, 0x60) === b(p, 0x60) && b(o, 0x61) === b(p, 0x61), `맵 ${i + 1} 부품 ${p} → ${o}`).toBeTruthy();
    }
  }
  expect(paletteParts(loadMap(exe, read, 10), backgroundChips(read, loadMap(exe, read, 10)))).not.toContain(452); // 맵 11: +12·+24가 높이 6·7인 다른 마정석
});

it('paletteParts: 마정석의 진영 소유 그림(같은 높이·종류 마정석의 +12·+24)은 빼고 소유 없는 것만(소유는 마정석 도구로)', () => {
  const parts = paletteParts(base, backgroundChips(read, base));
  expect([292, 296, 324, 328].every((p) => parts.includes(p))).toBe(true); // 맵 4의 소유 없는 마정석(보라)
  expect([304, 308, 316, 320, 336, 348].some((p) => parts.includes(p))).toBe(false); // 진영 1(파랑)·2(빨강)
});

it('heightChains: 높이 도구(heightVariant)로 한 단씩 이어지는 부품 사슬, 낮은 것부터. 부품은 사슬 하나에만', () => {
  const parts = paletteParts(base, backgroundChips(read, base));
  const chains = heightChains(base, parts);
  expect(chains.flat().sort((a, b) => a - b)).toEqual(parts);
  for (const c of chains) for (let k = 1; k < c.length; k++) expect(heightVariant(base, c[k - 1], 1), JSON.stringify(c)).toBe(c[k]);
  for (const c of chains) expect(heightVariant(base, c[0], -1) === null || !parts.includes(heightVariant(base, c[0], -1)!), JSON.stringify(c)).toBe(true);
  expect(chains.length).toBeLessThan(74);
  expect(Math.max(...chains.map((c) => c.length))).toBeGreaterThan(5);
});
