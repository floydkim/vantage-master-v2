import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { buildMapAi } from '../../src/ai/buildMapAi.ts';
import { startFreeBattle } from '../../src/engine/battleStart.ts';
import type { GameMap } from '../../src/formats/mapData.ts';
import { readFreeModeNames, readMasterTable } from '../../src/formats/masterTable.ts';
import { engineData } from '../../src/ui/battle/data.ts';
import { readGolden } from '../engine/block.ts';
import { exe, mapOf, read } from '../ui/screenCases.ts';

interface Case {
  readonly args: { readonly map: number; readonly patch: 'rows-swapped' | 'stone-ring' | null };
  readonly expected: Record<'penalty' | 'value' | 'penaltyMax' | 'valueMax', string>;
}

/** tools/oracle/gen_build_map_ai.py의 patch와 같은 규칙 */
function patchGrid(map: GameMap, name: Case['args']['patch']): GameMap {
  if (!name) return map;
  let grid = map.grid.slice();
  if (name === 'rows-swapped') grid = grid.map((_, i) => map.grid[(31 - Math.floor(i / 32)) * 32 + (i % 32)]);
  else {
    const stone = [...map.grid].find((p) => map.parts[p * 100 + 0x63] & 0x80)!;
    for (let x = 10; x <= 20; x++) grid[10 * 32 + x] = stone;
  }
  return { ...map, grid };
}

const sha = (a: Int32Array) => createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');

it('원작 0x44c5a2와 같은 맵 AI 표(원래 격자 5개, 바꾼 격자 2개)', () => {
  const cases = readGolden<Case>('buildMapAi');
  expect(cases).toHaveLength(7);
  for (const c of cases) {
    const map = patchGrid(mapOf(c.args.map), c.args.patch);
    const data = engineData(exe, read, map);
    const state = startFreeBattle({ masters: readMasterTable(exe), oa: data.oa, names: readFreeModeNames(exe) }, map);
    const ai = buildMapAi(data, state);
    const got = { penalty: sha(ai.penalty), value: sha(ai.value), penaltyMax: sha(ai.penaltyMax), valueMax: sha(ai.valueMax) };
    expect(got, `맵 ${c.args.map} ${c.args.patch ?? ''}`).toEqual(c.expected);
  }
}, 120_000);
