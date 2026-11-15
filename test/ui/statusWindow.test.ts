import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { nextActor } from '../../src/engine/rules/turn.ts';
import { decodeState, type GameState, unitOf } from '../../src/engine/state.ts';
import { startMany } from '../engine/many.ts';
import { datFileName, openVmDat } from '../../src/formats/vmFiles.ts';
import { readMapLabel } from '../../src/formats/descriptions.ts';
import { aiData } from '../../src/ui/battle/data.ts';
import { loadBattleArt } from '../../src/ui/battle/screen.ts';
import { formatC, STATUS_H, STATUS_W, StatusWindow, type StatusView, statusHeight } from '../../src/ui/battle/statusWindow.ts';
import { inflateBlock, readGolden } from '../engine/block.ts';
import { readOriginal } from '../original.ts';
import { exe, mapOf, read } from './screenCases.ts';

interface Scene {
  readonly cursor: readonly [number, number] | null;
  readonly unit: number | null;
  readonly water: number;
  readonly rows: readonly number[];
}
interface StatusCase {
  readonly label: string;
  readonly map: number;
  readonly block: string;
  readonly mapLabel: string;
  readonly scenes: readonly Scene[];
}
const cases = readGolden<StatusCase>('statusWindow');
const dat10 = openVmDat(10, readOriginal(datFileName(10)));
const rowsOf = (image: Uint8Array) => Array.from({ length: STATUS_H }, (_, r) => crc32(image.subarray(r * 0x104, r * 0x104 + STATUS_W)));

it('formatC는 원작 sprintf의 쓰는 부분과 같다', () => {
  expect(formatC('%3d', 7)).toBe('  7');
  expect(formatC('%02d', 5)).toBe('05');
  expect(formatC('%*d', 2, 9)).toBe(' 9');
  expect(formatC('B/H%3d', 120)).toBe('B/H120');
  expect(formatC('%3d(+%3d)', 40, 5)).toBe(' 40(+  5)');
  expect(formatC('%s', 'Walk')).toBe('Walk');
});

it('전투 상태 창이 원작과 같다(장면을 차례로 이어 그림)', () => {
  const wrong: string[] = [];
  for (const c of cases) {
    const map = mapOf(c.map);
    const state = decodeState(inflateBlock(c.block));
    expect(readMapLabel(exe, c.map), c.label).toBe(c.mapLabel); // 0x450b40
    const env = { exe, read, art: loadBattleArt(exe, read, map), data: aiData(exe, read, map, dat10), mapLabel: readMapLabel(exe, c.map) };
    const actor = nextActor(state).actor;
    const a = unitOf(state, actor);
    let window: StatusWindow | null = null;
    c.scenes.forEach((s, i) => {
      // 장면 0: 차례 진행(0x40536c → 0x403c8e)이 커서를 차례 유닛 칸에 두고 그린 상태
      const view: StatusView = i === 0 ? { state, cursor: { x: a.x, y: a.y }, unit: actor, water: 0 } : { state, cursor: s.cursor && { x: s.cursor[0], y: s.cursor[1] }, unit: s.unit, water: s.water };
      if (!window) window = new StatusWindow(env, view);
      else window.update(view);
      const diff = rowsOf(window.image).flatMap((v, r) => (v === s.rows[r] ? [] : [r]));
      if (diff.length) wrong.push(`${c.label} 장면 ${i}: 줄 ${diff.slice(0, 6)}${diff.length > 6 ? ` 외 ${diff.length - 6}` : ''}`);
    });
  }
  expect(wrong).toEqual([]);
}, 60_000);

describe('확장판 1:N 상태 창: 진영 1 칸 아래에 CPU 칸을 하나씩 끼운다', () => {
  const env = { exe, read, art: loadBattleArt(exe, read, mapOf(0)), data: aiData(exe, read, mapOf(0), dat10), mapLabel: readMapLabel(exe, 0) };
  const s0 = startMany(0, 3).state;
  const state: GameState = { ...s0, sideStates: s0.sideStates.map((st, n) => ({ ...st, mp: 10 + 20 * n, upkeep: 3 * n })) };
  const pair = (s: GameState, k: number): GameState => ({
    ...s,
    sides: [s.sides[0], s.sides[k]],
    sideStates: [s.sideStates[0], s.sideStates[k]],
    stats: [s.stats[0], s.stats[k]],
    timeExtensions: [s.timeExtensions[0], s.timeExtensions[k]],
    units: [s.units[0], { ...s.units[k]!, side: 1 }],
  });
  const view = (s: GameState): StatusView => ({ state: s, cursor: null, unit: null, water: 0 });
  const rows = (img: Uint8Array, from: number, to: number) => Array.from({ length: to - from }, (_, i) => crc32(img.subarray((from + i) * 0x104, (from + i) * 0x104 + STATUS_W)));
  // 진영 1 칸 띠는 바탕 줄 90~128: CPU k 띠 = [0, k] 2진영 그림의 그 줄
  const expected = (s: GameState, bands: readonly GameState[]) => {
    const two = new StatusWindow(env, view(pair(s, 1))).image;
    return [...rows(two, 0, 129), ...bands.flatMap((b) => rows(new StatusWindow(env, view(b)).image, 90, 129)), ...rows(two, 129, STATUS_H)];
  };

  it('그림 = 진영 0·1 칸까지 + CPU 2·3 띠 + 나머지, 높이 340 + 39 × 2', () => {
    expect([statusHeight(2), statusHeight(3), statusHeight(4)]).toEqual([340, 379, 418]);
    const many = new StatusWindow(env, view(state));
    expect(many.image.length).toBe(0x104 * statusHeight(4));
    expect(rows(many.image, 0, statusHeight(4))).toEqual(expected(state, [pair(state, 2), pair(state, 3)]));
  });

  it('바뀐 값은 그 CPU 띠에 다시 그린다', () => {
    const many = new StatusWindow(env, view(state));
    const next: GameState = { ...state, sideStates: state.sideStates.map((st, n) => (n === 3 ? { ...st, mp: 5, upkeep: 0 } : st)) };
    many.update(view(next));
    expect(rows(many.image, 0, statusHeight(4))).toEqual(expected(next, [pair(next, 2), pair(next, 3)]));
  });

  it('마스터가 쓰러진 CPU 칸은 이름을 남기고 MP 0, 회복 0', () => {
    const out: GameState = {
      ...state,
      units: state.units.map((u, i) => (i === 2 ? null : u)),
      sideStates: state.sideStates.map((st, n) => (n === 2 ? { ...st, unitCount: 0, upkeep: 0, mpMultiplier: 2 } : st)),
    };
    const shown = pair({ ...out, sideStates: out.sideStates.map((st, n) => (n === 2 ? { ...st, mp: 0, mpMultiplier: 0 } : st)), units: state.units }, 2);
    const many = new StatusWindow(env, view(out));
    expect(rows(many.image, 129, 168)).toEqual(rows(new StatusWindow(env, view(shown)).image, 90, 129));
  });
});
