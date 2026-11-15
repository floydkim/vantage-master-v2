// 확장판 1:N 시험 도우미: 원작 맵에서 진영 2~4개 전투 시작
import { freeModeSide, freeModeSides, startFreeBattle } from '../../src/engine/battleStart.ts';
import { readActionCosts, readSpeedFactors } from '../../src/formats/actionTable.ts';
import { openExeImage } from '../../src/formats/exeImage.ts';
import { loadMap, type ReadResource } from '../../src/formats/mapData.ts';
import { readFreeModeNames, readMasterTable } from '../../src/formats/masterTable.ts';
import { readTerrainTables } from '../../src/formats/terrainTable.ts';
import { openVmDat } from '../../src/formats/vmFiles.ts';
import { readOriginal } from '../original.ts';

export const exe = openExeImage(readOriginal('vmv2.exe'));
const dat10 = openVmDat(10, readOriginal('DATA10.DAT'));
export const read: ReadResource = (id) => dat10.read(id & 0xffff);
export const terrain = readTerrainTables(exe);
export const battleData = {
  masters: readMasterTable(exe),
  oa: { actionCosts: readActionCosts(exe), speedFactors: readSpeedFactors(exe) },
  names: readFreeModeNames(exe),
  terrain,
};

/** 원작 맵 m에서 1:cpus 시작(진영 0 사람, 나머지 CPU, 진영 k ≥ 2는 마스터 k·레벨 5) */
export function startMany(m: number, cpus: number) {
  const map = loadMap(exe, read, m);
  const sides = [...freeModeSides(battleData), ...Array.from({ length: cpus - 1 }, (_, k) => freeModeSide(battleData, 1, { master: 2 + k, level: 4 }))];
  return { map, state: startFreeBattle(battleData, map, { sides, controllers: sides.map((_, s) => (s === 0 ? 0 : 1)), timeLimit: 3 }) };
}
