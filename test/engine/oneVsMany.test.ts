import { expect, it } from 'vitest';
import { extraStarts, startFreeBattle } from '../../src/engine/battleStart.ts';
import { battleData, exe, read, startMany, terrain } from './many.ts';
import { hexDistance } from '../../src/engine/rules/range.ts';
import { sideUnitLimit } from '../../src/engine/rules/team.ts';
import { apply } from '../../src/engine/apply.ts';
import { ACT, SUMMON } from '../../src/engine/command.ts';
import { canTarget } from '../../src/engine/rules/action.ts';
import { damageExp, fighterOf } from '../../src/engine/rules/combat.ts';
import { movementRange, moverOf } from '../../src/engine/rules/movement.ts';
import { canCapture, captureStone } from '../../src/engine/rules/stones.ts';
import { summonNatial } from '../../src/engine/rules/summon.ts';
import { cellHeights, partByte, terrainGraph, workGrid } from '../../src/engine/rules/terrain.ts';
import { advanceTime } from '../../src/engine/rules/time.ts';
import { encodeState, type GameState, type SideState, type UnitRecord } from '../../src/engine/state.ts';
import { battleOutcome, DRAW, startTurn } from '../../src/engine/turn.ts';
import type { TurnStep } from '../../src/engine/rules/turn.ts';
import { menuEnabled, startInput } from '../../src/ui/battle/session.ts';
import { engineData } from '../ui/engineData.ts';
import { loadMap, type ReadResource } from '../../src/formats/mapData.ts';

// 확장판 1:N(설계 2026-11-15): 진영 2~4개 상태
const data = battleData;

it('진영 유닛 한도: 1:1은 25·25, 그 밖은 진영 0이 25, CPU마다 ⌊25 / (S − 1)⌋', () => {
  expect([sideUnitLimit(2, 0), sideUnitLimit(2, 1), sideUnitLimit(3, 0), sideUnitLimit(3, 1), sideUnitLimit(4, 3)]).toEqual([25, 25, 25, 12, 8]);
});

it('1:3 전투 시작: 마스터 넷이 칸 0~3, 진영 2·3은 진영 1 시작 칸에서 가까운 순', () => {
  const { map, state } = startMany(0, 3);
  const masters = state.units.slice(0, 4).map((u) => u!);
  expect(masters.map((u) => u.side)).toEqual([0, 1, 2, 3]);
  expect(state.units.length).toBe(4);
  const cells = extraStarts(terrain, map, 2);
  expect(masters.slice(2).map((u) => ({ x: u.x, y: u.y }))).toEqual(cells);
  const key = (c: { x: number; y: number }) => `${c.x},${c.y}`;
  expect(new Set(masters.map(key)).size).toBe(4);
  for (const c of cells) expect(partByte(map, map.grid[c.y * 32 + c.x], 0x63) & 0x80).toBe(0);
  const d = cells.map((c) => hexDistance(masters[1].x, masters[1].y, c.x, c.y));
  expect(d).toEqual([...d].sort((a, b) => a - b));
  expect(masters.slice(2).map((u) => [u.direction, u.pose])).toEqual([
    [masters[1].direction, masters[1].pose],
    [masters[1].direction, masters[1].pose],
  ]);
  expect([state.sides.length, state.sideStates.length, state.stats.length, state.timeExtensions.length]).toEqual([4, 4, 4, 4]);
  expect(state.sideStates.map((s) => s.controller)).toEqual([0, 1, 1, 1]);
});

it('extraStarts 순서: 거리 → y → x', () => {
  const map = loadMap(exe, read, 3);
  const one = startFreeBattle(data, map).units[1]!;
  const cells = extraStarts(terrain, map, 12);
  const rank = cells.map((c) => [hexDistance(one.x, one.y, c.x, c.y), c.y, c.x]);
  const sorted = [...rank].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  expect(rank).toEqual(sorted);
  expect(cells.length).toBe(12);
});

it('놓을 칸이 없으면 오류', () => {
  expect(() => extraStarts(terrain, loadMap(exe, read, 0), 1100)).toThrow('CPU를 놓을 칸이 없습니다.');
});

it('encodeState는 진영 둘만', () => {
  expect(() => encodeState(startMany(0, 3).state)).toThrow('진영 둘만');
});

const put = (state: GameState, index: number, change: Partial<UnitRecord> | null): GameState => ({
  ...state,
  units: state.units.map((u, i) => (i === index ? (change === null ? null : { ...u!, ...change }) : u)),
});
const side = (state: GameState, n: number, change: Partial<SideState>): GameState => ({ ...state, sideStates: state.sideStates.map((s, i) => (i === n ? { ...s, ...change } : s)) });
const ground = (map: ReturnType<typeof loadMap>, state: GameState) => ({ map, grid: workGrid(map, state), state });

it('아군 CPU는 공격 대상이 아니고 적은 대상이다(회복은 그 반대)', () => {
  const { map, state } = startMany(0, 3);
  const data = engineData(map);
  const attack = data.actions[state.sides[1].attackAction];
  const heal = { ...attack, kind: 1 };
  const at = { x: state.units[2]!.x, y: state.units[2]!.y };
  const enemyThere = put(put(state, 2, { x: 0, y: 0 }), 0, at);
  expect(canTarget(ground(map, state), 1, attack, 2)).toBe(false);
  expect(canTarget(ground(map, enemyThere), 1, attack, 0)).toBe(true);
  expect(canTarget(ground(map, state), 1, heal, 2)).toBe(true);
  expect(canTarget(ground(map, enemyThere), 1, heal, 0)).toBe(false);
});

it('아군 CPU는 ZOC·통과 막기를 만들지 않는다', () => {
  const { map, state } = startMany(0, 3);
  const data = engineData(map);
  const range = (s: GameState) => {
    const grid = workGrid(map, s);
    const mover = moverOf(s, data.natials, 1);
    return [...movementRange(data.terrain, terrainGraph(data.terrain, map, grid, mover.moveType), cellHeights(map, grid), s, 1, mover)];
  };
  const asOwn = range(put(state, 2, { side: 1 }));
  expect(range(state)).toEqual(asOwn);
  expect(range(put(state, 2, { side: 0 }))).not.toEqual(asOwn);
});

it('아군 편 마정석은 점령하지 않고, 남의 것을 빼앗으면 두 진영 회복 배수가 바뀐다', () => {
  const { map, state: s0 } = startMany(0, 3);
  const stone = s0.stones[0];
  let state = side({ ...s0, stones: s0.stones.map((t, i) => (i === 0 ? { ...t, owner: 3 } : t)) }, 2, { mpMultiplier: 3 });
  const grid = workGrid(map, state);
  expect(canCapture(map, grid, state, stone.x, stone.y, 1)).toBe(false);
  expect(canCapture(map, grid, state, stone.x, stone.y, 3)).toBe(false);
  expect(canCapture(map, grid, state, stone.x, stone.y, 0)).toBe(true);
  const before = state.sideStates.map((s) => s.mpMultiplier);
  state = captureStone(state, stone.x, stone.y, 0);
  expect(state.sideStates.map((s) => s.mpMultiplier)).toEqual([before[0] + 1, before[1], before[2] - 1, before[3]]);
  expect(state.stones[0].owner).toBe(1);
});

it('마정석 그림은 편으로(진영 2 소유는 진영 1 그림 +24)', () => {
  const { map, state: s0 } = startMany(0, 3);
  const stone = s0.stones[0];
  const state = { ...s0, stones: s0.stones.map((t, i) => (i === 0 ? { ...t, owner: 3 } : t)) };
  expect(workGrid(map, state)[stone.y * 32 + stone.x]).toBe(map.grid[stone.y * 32 + stone.x] + 24);
});

it('경험치 같은 진영 판정은 편으로(아군 CPU 회복은 회복량 식)', () => {
  const { map, state } = startMany(0, 3);
  const data = engineData(map);
  const f = (i: number) => fighterOf(state, data.natials, data.lightBonus, 0, i);
  const healer = { ...f(1), natial: true };
  const hurtAlly = { ...f(2), hp: 5 };
  expect(damageExp(data.combat, healer, hurtAlly, -3)).toBe(damageExp(data.combat, healer, { ...hurtAlly, side: 1 }, -3));
  expect(damageExp(data.combat, healer, hurtAlly, -3)).not.toBe(damageExp(data.combat, healer, { ...hurtAlly, side: 0 }, -3));
});

it('소환은 칸 S부터 빈칸을 쓰고 소환 순번은 모든 진영 유닛 수의 합이다', () => {
  const { map, state: s0 } = startMany(0, 3);
  const data = engineData(map);
  const state = side(put(s0, 2, null), 2, { unitCount: 0 });
  const m = state.units[1]!;
  const after = summonNatial(data.oa, data.natials, state, 1, 1, m.x, m.y);
  expect(after.units[2]).toBeNull();
  expect(after.units.length).toBe(5);
  expect(after.units[4]!.summonOrder).toBe(3);
  expect(after.sideStates[1].unitCount).toBe(2);
});

it('진영 유닛 한도: 1:3의 CPU는 8, 진영 0은 25', () => {
  const { map, state: s0 } = startMany(0, 3);
  const data = engineData(map);
  const turnOf = (n: number, count: number) => {
    const s = side(
      { ...s0, units: s0.units.map((u, i) => u && { ...u, oa: i === n ? 0 : 500 }) },
      n,
      { unitCount: count },
    );
    const t = startTurn(data, s);
    if (!('actor' in t) || t.actor !== n) throw new Error('차례가 그 마스터가 아닙니다');
    return t;
  };
  const summon = (t: { state: GameState; actor: number }) => {
    const m = t.state.units[t.actor]!;
    return apply(data, t.state, { to: { x: m.x, y: m.y }, direction: m.direction, kind: SUMMON, number: 1, target: { x: m.x, y: m.y } });
  };
  const full = turnOf(1, 8);
  expect(summon(full).ok).toBe(false);
  expect(menuEnabled(data, startInput(full))[3]).toBe(false);
  expect(menuEnabled(data, startInput(turnOf(1, 7)))[3]).toBe(true);
  expect(menuEnabled(data, startInput(turnOf(0, 24)))[3]).toBe(true);
  expect(menuEnabled(data, startInput(turnOf(0, 25)))[3]).toBe(false);
});

it('정각 MP 회복은 모든 진영', () => {
  const { map, state: s0 } = startMany(0, 3);
  const data = engineData(map);
  let state: GameState = { ...s0, timeOfDay: 59 };
  for (const n of [2, 3]) state = side(state, n, { mp: 0 });
  const after = advanceTime(state, data.natials, 1).state;
  for (const n of [2, 3]) expect(after.sideStates[n].mp).toBe(state.sides[n].magic * state.sideStates[n].mpMultiplier - state.sideStates[n].upkeep);
});

// Task 3: 마스터 쓰러짐과 편 승패
const near = (state: GameState, x: number, y: number) =>
  Array.from({ length: 32 * 32 }, (_, i) => ({ x: i & 31, y: i >> 5 })).filter((c) => hexDistance(x, y, c.x, c.y) === 1 && !state.units.some((u) => u && u.x === c.x && u.y === c.y));
/** attacker 마스터 차례로 두고(나머지 OA 500), victim 유닛을 HP 1로 그 옆 공격할 수 있는 칸에 옮겨 공격한다 */
function strikeDown(map: ReturnType<typeof loadMap>, s0: GameState, attacker: number, victim: number) {
  const data = engineData(map);
  const a = s0.units[attacker]!;
  const attack = data.actions[s0.sides[a.side].attackAction];
  for (const c of near(s0, a.x, a.y)) {
    const placed = put({ ...s0, units: s0.units.map((u, i) => u && { ...u, oa: i === attacker ? 0 : 500 }) }, victim, { x: c.x, y: c.y, hp: 1 });
    const t = startTurn(data, placed);
    if (!('actor' in t) || t.actor !== attacker || !canTarget(ground(map, t.state), attacker, attack, victim)) continue;
    const steps: TurnStep[] = [];
    const r = apply(data, t.state, { to: { x: a.x, y: a.y }, direction: a.direction, kind: ACT, number: s0.sides[a.side].attackAction, target: c }, 'ui', undefined, steps);
    if (!r.ok) throw new Error(r.reason);
    return { r, steps };
  }
  throw new Error('공격할 칸이 없습니다');
}

it('CPU 마스터 하나가 쓰러지면 판이 이어진다: 칸 비움, 네이티얼 쓰러짐, 마정석 주인 없음', () => {
  const { map, state: s0 } = startMany(0, 2);
  const data = engineData(map);
  const m2 = s0.units[2]!;
  const spot = near(s0, m2.x, m2.y)[0];
  let state = summonNatial(data.oa, data.natials, s0, 2, 1, spot.x, spot.y);
  state = { ...state, stones: state.stones.map((t, i) => (i === 0 ? { ...t, owner: 3 } : t)) };
  state = side(state, 2, { mpMultiplier: state.sideStates[2].mpMultiplier + 1 });
  const { r, steps } = strikeDown(map, state, 0, 2);
  if (!r.ok) throw new Error();
  expect('actor' in r).toBe(true);
  expect(r.state.units[2]).toBeNull();
  expect(r.state.units.some((u) => u && u.side === 2)).toBe(false);
  expect(r.state.stones[0].owner).toBe(0);
  expect(r.state.sideStates[2]).toMatchObject({ unitCount: 0, upkeep: 0, mpMultiplier: 2 });
  expect([0, 1].map((n) => r.state.sideStates[n].mpMultiplier)).toEqual([0, 1].map((n) => state.sideStates[n].mpMultiplier)); // 빠진 진영만 되돌린다
  const kinds = steps.map((s) => s.kind);
  expect(kinds.indexOf('out')).toBeGreaterThan(kinds.indexOf('fall'));
  expect(steps.find((s) => s.kind === 'out')).toMatchObject({ sides: [2] });
  const orders = r.state.units.flatMap((u) => (u ? [u.summonOrder] : []));
  expect(new Set(orders).size).toBe(orders.length);
});

it('빠진 진영은 정각 MP 회복이 없다', () => {
  const { map, state: s0 } = startMany(0, 2);
  const { r } = strikeDown(map, s0, 0, 2);
  if (!r.ok) throw new Error();
  expect('actor' in r).toBe(true);
  const before = side({ ...r.state, timeOfDay: 59 }, 2, { mp: 0 });
  expect(advanceTime(before, engineData(map).natials, 1).state.sideStates[2].mp).toBe(0);
});

it('CPU 마스터가 모두 쓰러지면 편 0이, 플레이어 마스터가 쓰러지면 편 1이 이긴다', () => {
  const { map, state: s0 } = startMany(0, 2);
  const first = strikeDown(map, s0, 0, 2).r;
  if (!first.ok) throw new Error();
  const last = strikeDown(map, first.state, 0, 1).r;
  expect(last.ok && 'winner' in last && last.winner).toBe(0);
  const lost = strikeDown(map, startMany(0, 3).state, 1, 0).r;
  expect(lost.ok && 'winner' in lost && lost.winner).toBe(1);
});

it('편 승패: 두 편이 함께 다하면 무승부, 한 편이라도 남으면 이어짐', () => {
  const { state: s0 } = startMany(0, 2);
  const out2 = put(s0, 2, null);
  expect(battleOutcome(put(put(out2, 0, { hp: 0 }), 1, { hp: 0 }))).toBe(DRAW);
  expect(battleOutcome(put(out2, 1, { hp: 0 }))).toBe(0);
  expect(battleOutcome(put(s0, 1, { hp: 0 }))).toBeNull();
  expect(battleOutcome(put(s0, 0, { hp: 0 }))).toBe(1);
});

it('차례 시작 지형 피해로 쓰러진 CPU 마스터도 빠진다', () => {
  const { map, state: s0 } = startMany(0, 3);
  const data = engineData(map);
  const cell = Array.from({ length: 32 * 32 }, (_, i) => ({ x: i & 31, y: i >> 5 })).find((c) => {
    const id = map.grid[c.y * 32 + c.x];
    const kind = partByte(map, id, 0x62);
    return !(partByte(map, id, 0x63) & 0x80) && (kind === 5 || !data.terrain.stoppable[1 * 17 + kind]) && !s0.units.some((u) => u && u.x === c.x && u.y === c.y);
  })!;
  const state = put({ ...s0, units: s0.units.map((u, i) => u && { ...u, oa: i === 3 ? 0 : 500 }) }, 3, { x: cell.x, y: cell.y, hp: 1 });
  const steps: TurnStep[] = [];
  const r = startTurn(data, state, steps);
  expect('actor' in r).toBe(true);
  expect(r.state.units[3]).toBeNull();
  expect(steps.find((s) => s.kind === 'out')).toMatchObject({ sides: [3] });
});
