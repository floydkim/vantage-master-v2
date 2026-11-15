// 확장판 1:N 시험 도우미: 원작 맵에서 진영을 모두 CPU로 둔 1:N 판(구경하기)
import { freeModeSide, startFreeBattle } from '../../src/engine/battleStart.ts';
import { startTurn, type TurnResult } from '../../src/engine/turn.ts';
import { readActionCosts, readSpeedFactors } from '../../src/formats/actionTable.ts';
import { readFreeModeNames, readMasterTable } from '../../src/formats/masterTable.ts';
import { readTerrainTables } from '../../src/formats/terrainTable.ts';
import { openVmDat } from '../../src/formats/vmFiles.ts';
import { aiData } from '../../src/ui/battle/data.ts';
import { readOriginal } from '../original.ts';
import { exe, mapOf, read } from '../ui/screenCases.ts';

const dat10 = openVmDat(10, readOriginal('DATA10.DAT'));
const battleData = {
  masters: readMasterTable(exe),
  oa: { actionCosts: readActionCosts(exe), speedFactors: readSpeedFactors(exe) },
  names: readFreeModeNames(exe),
  terrain: readTerrainTables(exe),
};

/** 원작 맵 m에서 1:cpus, 진영을 모두 CPU로(구경하기). levels를 주면 [진영 0, CPU들]의 레벨(0~39) */
export function cpuBattle(m: number, cpus: number, levels?: readonly [number, number]) {
  const map = mapOf(m);
  const [p, c] = levels ?? [24, 24];
  const sides = [
    freeModeSide(battleData, 0, { master: 0, level: p }),
    freeModeSide(battleData, 1, { master: 1, level: c }),
    ...Array.from({ length: cpus - 1 }, (_, k) => freeModeSide(battleData, 1, { master: (3 + k * 5) % 27, level: c })),
  ];
  const state = startFreeBattle(battleData, map, { sides, controllers: sides.map(() => 1), timeLimit: 3 });
  const data = aiData(exe, read, map, dat10);
  return { data, state, turn: startTurn(data, state) as TurnResult };
}
