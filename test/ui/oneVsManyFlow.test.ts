import { expect, it } from 'vitest';
import { cpuTurn } from '../../src/ai/play.ts';
import { initialMemory } from '../../src/ai/think.ts';
import type { TurnStep } from '../../src/engine/rules/turn.ts';
import type { StrikeRecord } from '../../src/engine/turn.ts';
import { runCommand } from '../../src/ui/battle/flow.ts';
import { loadBattleArt } from '../../src/ui/battle/screen.ts';
import { Stage } from '../../src/ui/battle/stage.ts';
import { cpuBattle } from '../ai/manyGame.ts';
import { exe, mapOf, read } from './screenCases.ts';

// 확장판 1:N(설계 2026-11-15 §4.2): CPU끼리 둔 판의 명령마다 차례 흐름 연출을 끝까지(진영 2·3의 그림, CPU 마스터가 빠지는 out 단계)
it('1:N 판의 모든 명령이 차례 흐름을 끝까지 마치고, CPU 마스터가 빠져도 판이 이어진다', () => {
  const wrong: string[] = [];
  let outs = 0;
  // 진영 0을 강하게(레벨 40), CPU를 약하게(레벨 1) 두어 CPU 마스터가 먼저 쓰러지게
  for (const [m, cpus] of [
    [13, 2],
    [3, 3],
  ] as const) {
    const { data, turn } = cpuBattle(m, cpus, [39, 0]);
    const art = loadBattleArt(exe, read, mapOf(m));
    let result = turn;
    let memory = initialMemory(data, turn.state, m * 7 + cpus);
    for (let n = 0; 'actor' in result && n < 3000; n++) {
      const before = result;
      const trace: StrikeRecord[] = [];
      const steps: TurnStep[] = [];
      const t = cpuTurn(data, before, 'standard', memory, trace, steps);
      const out = steps.find((s) => s.kind === 'out');
      if (out) outs++;
      try {
        const stage = new Stage(art, before.state);
        let end: boolean | null = null;
        let shown = before.state;
        runCommand(stage, data, before.state, before.actor, t.command, true, trace, steps, { show: (s) => (shown = s), done: (e) => (end = e) });
        for (let k = 0; k < 3000 && end === null; k++) stage.tick();
        if (end === null) wrong.push(`맵 ${m} 명령 ${n}: 끝나지 않음`);
        else if (end !== 'winner' in t.result) wrong.push(`맵 ${m} 명령 ${n}: 끝 종류 ${end}`);
        if (out?.kind === 'out' && !out.sides.every((s) => shown.units[s] === null)) wrong.push(`맵 ${m} 명령 ${n}: 빠진 진영 마스터가 보임`);
      } catch (e) {
        wrong.push(`맵 ${m} 명령 ${n}: ${e instanceof Error ? e.message : e}`);
      }
      result = t.result;
      memory = t.memory;
    }
  }
  expect(wrong.slice(0, 5)).toEqual([]);
  expect(outs).toBeGreaterThan(0);
}, 600_000);
