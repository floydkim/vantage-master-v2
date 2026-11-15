import { expect, it } from 'vitest';
import { cpuTurn } from '../../src/ai/play.ts';
import { initialMemory } from '../../src/ai/think.ts';
import { cpuBattle } from './manyGame.ts';
import { ACT } from '../../src/engine/command.ts';
import { enemyOf, team } from '../../src/engine/rules/team.ts';

// 확장판 1:N(설계 2026-11-15 §3): CPU 여럿의 AI

it('enemyOf: 진영 둘이면 1 − side, CPU의 상대는 진영 0, 진영 0의 상대는 가장 가까운 살아 있는 CPU', () => {
  const at = (x: number, y: number) => ({ x, y });
  expect(enemyOf([at(0, 0), at(5, 5)], 0)).toBe(1);
  expect(enemyOf([at(0, 0), at(5, 5)], 1)).toBe(0);
  expect(enemyOf([at(0, 0), at(9, 9), at(3, 3)], 2)).toBe(0);
  expect(enemyOf([at(0, 0), at(9, 9), at(3, 3)], 0)).toBe(2);
  expect(enemyOf([at(0, 0), at(9, 9), null], 0)).toBe(1);
  expect(enemyOf([at(0, 0), at(3, 3), at(3, 3)], 0)).toBe(1);
});

it('1:3 첫 CPU 생각이 명령을 내고 엔진이 받는다', () => {
  const { data, turn } = cpuBattle(0, 3);
  if (!('actor' in turn)) throw new Error('판이 이미 끝났습니다');
  const t = cpuTurn(data, turn, 'standard', initialMemory(data, turn.state, 1));
  expect(t.command).toBeDefined();
});

const HARMFUL = new Set([0, 2]); // 행동 종류: 데미지, 상태 이상
const SELF_KINDS = new Set([4, 5]); // 범위 종류: 자기 칸 둘레, 자기 칸

/** 진영을 모두 CPU로 둔 1:cpus 판을 끝까지(상한 limit 명령). 아군 편을 해치는 단일 대상 명령을 모은다 */
function playOut(m: number, cpus: number, limit = 3000) {
  const { data, turn } = cpuBattle(m, cpus);
  let result = turn;
  let memory = initialMemory(data, turn.state, m * 7 + cpus);
  const allyHits: string[] = [];
  let n = 0;
  while ('actor' in result && n < limit) {
    const self = result.actor;
    const actor = result.state.units[self]!;
    const t = cpuTurn(data, result, 'standard', memory);
    const c = t.command;
    const a = c.kind === ACT ? data.actions[c.number] : null;
    if (a && HARMFUL.has(a.kind) && a.areaRadius === 0 && !SELF_KINDS.has(a.rangeKind)) {
      const target = result.state.units.find((u, i) => u && i !== self && u.x === c.target.x && u.y === c.target.y);
      if (target && team(target.side) === team(actor.side)) allyHits.push(`명령 ${n}: 진영 ${actor.side} → 진영 ${target.side}`);
    }
    result = t.result;
    memory = t.memory;
    n++;
  }
  return { result, n, allyHits };
}

for (const [m, cpus] of [
  [0, 2],
  [3, 3],
  [13, 2],
  [30, 3],
] as const) {
  it(`CPU끼리 1:${cpus}(맵 ${m})이 끝까지 가고, 아군 편을 해치는 대상을 고르지 않는다`, () => {
    const { result, n, allyHits } = playOut(m, cpus);
    expect(allyHits).toEqual([]);
    expect('winner' in result, `명령 ${n}개 뒤에도 안 끝남`).toBe(true);
  }, 300_000);
}
