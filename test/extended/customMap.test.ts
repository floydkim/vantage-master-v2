import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { customFromMap, type CustomMap, decodeMap, encodeMap, MapFileError, mapLink, mapProblems, readMapLink, toGameMap } from '../../src/extended/customMap.ts';
import { loadMap, MAP_COUNT } from '../../src/formats/mapData.ts';
import { readTerrainTables } from '../../src/formats/terrainTable.ts';
import { datFileName, openVmDat } from '../../src/formats/vmFiles.ts';
import { koreanRead } from '../../src/ui/battle/original.ts';
import { exe, read } from '../ui/screenCases.ts';

const base = (i: number) => loadMap(exe, read, i);
const maps = Array.from({ length: MAP_COUNT }, (_, i) => base(i));
const terrain = readTerrainTables(exe);
const i32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(at, true);
const SITE = 'https://example.test/vm2/';

/** 맵 3 바탕에서 몇 가지를 바꾼 내 맵 */
function sample(): CustomMap {
  const m = customFromMap(maps[3]);
  const grid = m.grid.slice();
  grid[0] = grid[33];
  const stone = m.stones[0];
  return { ...m, name: '나의 첫 맵', grid, startMinute: 600, light: 2, point: { x: 300, y: 200 }, masters: [{ ...m.masters[0], direction: 4 }, m.masters[1]], stones: [{ ...stone, owner: stone.owner === 1 ? 2 : 1 }, ...m.stones.slice(1)] };
}

/** 구조체 +0x2c8의 소유 기록 가운데 게임이 쓰는 것(마정석 칸, 0x401019) */
const owners = (map: { struct: Uint8Array; grid: Uint16Array; parts: Uint8Array }) => {
  const out: number[][] = [];
  for (let at = 0x2c8; i32(map.struct, at) !== -1; at += 12) {
    const [x, y, o] = [i32(map.struct, at), i32(map.struct, at + 4), i32(map.struct, at + 8)];
    if (map.parts[map.grid[y * 32 + x] * 100 + 0x63] & 0x80) out.push([x, y, o]);
  }
  return out;
};

it('원작 맵 52개: customFromMap → toGameMap이 구조체·격자를 되돌린다(맵 15·20·42의 마정석 아닌 칸 소유 기록은 게임이 쓰지 않아 뺀다)', () => {
  const dropped: number[] = [];
  for (const map of maps) {
    const back = toGameMap(map, customFromMap(map));
    expect([...back.struct.subarray(0, 0x2c8)], `맵 ${map.index}`).toEqual([...map.struct.subarray(0, 0x2c8)]);
    expect(owners(back), `맵 ${map.index}`).toEqual(owners(map));
    if (!back.struct.every((b, i) => b === map.struct[i])) dropped.push(map.index);
    expect([...back.grid], `맵 ${map.index}`).toEqual([...map.grid]);
    expect(back.header).toEqual(map.header);
  }
  expect(dropped).toEqual([15, 20, 42]);
});

it('encodeMap → decodeMap, mapLink → readMapLink가 같은 맵을 돌려준다', async () => {
  for (const m of [...maps.map(customFromMap), sample()]) {
    const back = decodeMap(encodeMap(m), base);
    expect({ ...back, grid: [...back.grid] }).toEqual({ ...m, grid: [...m.grid] });
  }
  const link = await mapLink(sample(), SITE);
  expect(link.startsWith(`${SITE}#map=`)).toBe(true);
  const back = await readMapLink(new URL(link).hash, base);
  expect(back && encodeMap(back)).toBe(encodeMap(sample()));
});

it('지도 위 자리: 파일에 [x, y]로 담고, 없는 파일(전에 만든 것)은 자리 없이 읽는다(바탕 맵 점)', () => {
  expect(JSON.parse(encodeMap(sample())).point).toEqual([300, 200]);
  const { point: _, ...rest } = JSON.parse(encodeMap(sample())) as Record<string, unknown>;
  expect(decodeMap(JSON.stringify(rest), base).point).toBeUndefined();
  expect('point' in JSON.parse(encodeMap(customFromMap(maps[3])))).toBe(false);
});

it('toGameMap이 이름·시각·밝기·마스터 자리·마정석 소유를 구조체에 쓴다', () => {
  const m = sample();
  const g = toGameMap(maps[3], m);
  const s = g.struct;
  expect(new TextDecoder('euc-kr').decode(s.subarray(0, s.indexOf(0)))).toBe('나의 첫 맵');
  expect(s.subarray(s.indexOf(0), 24).every((b) => b === 0)).toBe(true);
  expect([i32(s, 0x34), i32(s, 0x38), i32(s, 0x3c)]).toEqual([0, 2, 600]);
  expect([i32(s, 0x5c), i32(s, 0x60), i32(s, 0x64)]).toEqual([m.masters[0].x, m.masters[0].y, 4]);
  expect([i32(s, 0x68), i32(s, 0x6c), i32(s, 0x70)]).toEqual([m.masters[1].x, m.masters[1].y, m.masters[1].direction]);
  const list = m.stones.flatMap((t, k) => [i32(s, 0x2c8 + k * 12), i32(s, 0x2cc + k * 12), i32(s, 0x2d0 + k * 12)]);
  expect(list).toEqual(m.stones.flatMap((t) => [t.x, t.y, t.owner]));
  expect(i32(s, 0x2c8 + m.stones.length * 12)).toBe(-1);
  expect(g.grid[0]).toBe(m.grid[0]);
  expect([g.header.lightChanges, g.header.fixedLight]).toEqual([false, 2]);
  expect(toGameMap(maps[3], { ...m, light: 'auto' }).header.lightChanges).toBe(true);
});

describe('받은 쪽 검사', () => {
  const good = JSON.parse(encodeMap(sample())) as Record<string, unknown>;
  const bad = (change: Record<string, unknown>) => JSON.stringify({ ...good, ...change });
  const gridOf = (f: (b: Uint8Array) => Uint8Array) => btoa(String.fromCharCode(...f(Uint8Array.from(atob(good.grid as string), (c) => c.charCodeAt(0)))));
  const nonStone = (() => {
    const m = sample();
    for (let c = 0; c < 1024; c++) if (!(maps[3].parts[m.grid[c] * 100 + 0x63] & 0x80)) return [c % 32, Math.floor(c / 32)];
    throw new Error('마정석이 아닌 칸이 없음');
  })();

  it('망가진 것은 까닭과 함께 거절한다', () => {
    const cases: [string, string][] = [
      ['JSON 아님', 'not json {'],
      ['kind 다름', bad({ kind: 'other' })],
      ['version 2', bad({ version: 2 })],
      ['base 52', bad({ base: 52 })],
      ['base −1', bad({ base: -1 })],
      ['base 문자열', bad({ base: '3' })],
      ['격자 base64 망가짐', bad({ grid: '%%%' })],
      ['격자 2,046바이트', bad({ grid: gridOf((b) => b.subarray(0, 2046)) })],
      ['부품 512', bad({ grid: gridOf((b) => Uint8Array.from(b, (v, i) => (i === 0 ? 0 : i === 1 ? 2 : v))) })],
      ['좌표 32', bad({ masters: [[32, 0, 0], (good.masters as unknown[])[1]] })],
      ['방향 6', bad({ masters: [[1, 1, 6], (good.masters as unknown[])[1]] })],
      ['소유 3', bad({ stones: [[...(good.stones as number[][])[0].slice(0, 2), 3]] })],
      ['마정석이 아닌 칸에 소유', bad({ stones: [[...nonStone, 1]] })],
      ['같은 마정석 두 번', bad({ stones: [(good.stones as unknown[])[0], (good.stones as unknown[])[0]] })],
      ['이름 CP949 24바이트', bad({ name: '가'.repeat(12) })],
      ['이름에 쓸 수 없는 글자', bad({ name: '맵😀' })],
      ['시각 1440', bad({ startMinute: 1440 })],
      ['밝기 3', bad({ light: 3 })],
      ['필드 빠짐', JSON.stringify({ ...good, masters: undefined })],
      ['지도 자리 x 11', bad({ point: [11, 200] })],
      ['지도 자리 y 500', bad({ point: [300, 500] })],
      ['지도 자리 소수', bad({ point: [300.5, 200] })],
      ['지도 자리 하나', bad({ point: [300] })],
    ];
    for (const [what, text] of cases) expect(() => decodeMap(text, base), what).toThrow(MapFileError);
    expect(() => decodeMap(bad({ name: '가'.repeat(11) + 'a' }), base)).not.toThrow(); // 23바이트까지
    expect(decodeMap(bad({ point: [12, 499] }), base).point).toEqual({ x: 12, y: 499 });
    expect(decodeMap(bad({ point: [755, 12] }), base).point).toEqual({ x: 755, y: 12 });
  });

  it('링크 검사: 64KB 넘는 글, 풀리지 않는 압축은 MapFileError, #map= 없으면 null', async () => {
    await expect(readMapLink(`#map=${'A'.repeat(65 * 1024)}`, base)).rejects.toThrow(MapFileError);
    await expect(readMapLink('#map=bm90LWRlZmxhdGU', base)).rejects.toThrow(MapFileError);
    await expect(readMapLink('#map=***', base)).rejects.toThrow(MapFileError);
    expect(await readMapLink('#play', base)).toBeNull();
    expect(await readMapLink('', base)).toBeNull();
  });
});

it('mapProblems: 같은 칸의 두 마스터, 마스터가 설 수 없는 칸을 알린다(원작 맵 52개는 문제 없음)', () => {
  for (const map of maps) expect(mapProblems(map, customFromMap(map), terrain), `맵 ${map.index}`).toEqual([]);
  const m = sample();
  const same: CustomMap = { ...m, masters: [m.masters[0], { ...m.masters[1], x: m.masters[0].x, y: m.masters[0].y }] };
  expect(mapProblems(toGameMap(maps[3], same), same, terrain)).toHaveLength(1);
  const blocked = (() => {
    for (let c = 0; c < 1024; c++) if (!terrain.stoppable[1 * 17 + maps[3].parts[maps[3].grid[c] * 100 + 0x62]]) return { x: c % 32, y: Math.floor(c / 32) };
    throw new Error('마스터가 설 수 없는 칸이 없음');
  })();
  const off: CustomMap = { ...m, masters: [{ ...m.masters[0], ...blocked }, m.masters[1]] };
  expect(mapProblems(toGameMap(maps[3], off), off, terrain)).toHaveLength(1);
});

const KO = new URL('../../original/KO/', import.meta.url);
describe.skipIf(!existsSync(new URL(datFileName(10), KO)))('한국어판', () => {
  it('한국어판 DATA10으로 읽은 바탕 맵에서도 toGameMap 결과의 격자·자리가 같다', () => {
    const ko10 = openVmDat(10, new Uint8Array(readFileSync(new URL(datFileName(10), KO))));
    const koRead = koreanRead(read, (id) => (id >>> 16 === 10 ? ko10.read(id & 0xffff) : read(id)));
    const m = sample();
    const en = toGameMap(maps[3], m);
    const kr = toGameMap(loadMap(exe, koRead, 3), m);
    expect([...kr.grid]).toEqual([...en.grid]);
    // +0x78~+0x2c8은 맵 설명 글 칸이라 판마다 다르다
    expect([...kr.struct.subarray(0x18, 0x78), ...kr.struct.subarray(0x2c8)]).toEqual([...en.struct.subarray(0x18, 0x78), ...en.struct.subarray(0x2c8)]);
  });
});
