import { expect, it } from 'vitest';
import { readFreeModeNames, readMasterNames, readMasterTable } from '../../src/formats/masterTable.ts';
import { partByte } from '../../src/engine/rules/terrain.ts';
import { engineData } from '../../src/ui/battle/data.ts';
import { runCommand } from '../../src/ui/battle/flow.ts';
import { loadBattleArt } from '../../src/ui/battle/screen.ts';
import { Stage } from '../../src/ui/battle/stage.ts';
import { readActionNames } from '../../src/formats/actionTable.ts';
import { readNatialTable } from '../../src/formats/natialTable.ts';
import { datFileName, openVmDat } from '../../src/formats/vmFiles.ts';
import { u32 } from '../../src/ui/battle/attack.ts';
import { exhibits, perform, scene, soundUses, STAGE_BASE, stageMap, stageOf } from '../../src/ui/gallery/gallery.ts';
import { readOriginal } from '../original.ts';
import { exe, mapOf, read } from './screenCases.ts';

const terrain = engineData(exe, read, mapOf(0)).terrain;
const stages = { land: engineData(exe, read, stageMap(mapOf(STAGE_BASE.land), terrain, 'land')), water: engineData(exe, read, stageMap(mapOf(STAGE_BASE.water), terrain, 'water')) };
const battle = { masters: readMasterTable(exe), oa: stages.land.oa, names: readFreeModeNames(exe) };

it('무대 맵은 모든 칸이 한 부품이고 마정석이 없다. 물에만 서는 네이티얼(이동 타입 2)은 물 무대', () => {
  for (const { map } of Object.values(stages)) {
    expect(new Set(map.grid).size).toBe(1);
    expect(partByte(map, map.grid[0], 0x63) & 0x80).toBe(0);
  }
  expect(stages.land.map.grid[0]).not.toBe(stages.water.map.grid[0]);
  expect(exhibits().filter((e) => stageOf(stages.land.natials, e) === 'water')).toEqual([{ master: false, type: 9 }]);
});

// 설계 2026-12-22 §3: 마스터 27·네이티얼 24의 모든 연출이 엔진 규칙을 통과하고 전투와 같은 차례 흐름이 끝까지 돈다
it('유닛마다 모든 연출이 엔진을 통과하고 연출 틀에서 끝까지 돈다', () => {
  const arts = { land: loadBattleArt(exe, read, stages.land.map), water: loadBattleArt(exe, read, stages.water.map) };
  const wrong: string[] = [];
  const list = exhibits();
  expect(list.filter((e) => e.master)).toHaveLength(27);
  expect(list.filter((e) => !e.master)).toHaveLength(24);
  for (const exhibit of list) {
    const kind = stageOf(stages.land.natials, exhibit);
    const data = stages[kind];
    const art = arts[kind];
    const shows = scene(data, battle, exhibit).shows;
    if (shows.length < (exhibit.master ? 8 : 1)) wrong.push(`${JSON.stringify(exhibit)}: 연출 ${shows.length}개`);
    for (const show of shows) {
      const name = `${exhibit.master ? '마스터' : '네이티얼'} ${exhibit.type} ${JSON.stringify(show)}`;
      try {
        const s = scene(data, battle, exhibit, show);
        const p = perform(data, s, show);
        if (show.kind === 'act' && p.trace.length === 0) wrong.push(`${name}: 타격 기록 없음`);
        // 회복·풀기가 아닌 네이티얼 연출은 뒤의 내 마스터(0)를 맞히지 않는다
        if (!exhibit.master && show.kind === 'act' && ![1, 3].includes(data.actions[show.action].kind) && p.trace.some((r) => r.unit === 0)) wrong.push(`${name}: 내 마스터가 맞음`);
        const stage = new Stage(art, s.state);
        let end: boolean | null = null;
        runCommand(stage, data, s.state, s.actor, p.command, false, p.trace, p.steps, { show: () => {}, done: (e) => (end = e) });
        for (let k = 0; k < 3000 && end === null; k++) stage.tick();
        if (end === null) wrong.push(`${name}: 끝나지 않음`);
      } catch (e) {
        wrong.push(`${name}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
  expect(wrong).toEqual([]);
}, 120_000);

// 설계 2026-12-22 §4: DATA13 항목마다 원작 표·스크립트(맨 앞 효과음 미리 읽기)에서 센 쓰는 곳
it('효과음 쓰는 곳: 154줄, 쓰지 않는 것은 133번 하나, 화면 효과음·소환·공용 소리', () => {
  const masters = readMasterNames(exe);
  const names = { masters, natials: readNatialTable(exe).map((n) => n.name), actions: readActionNames(exe) };
  const uses = soundUses(exe, read, openVmDat(13, readOriginal(datFileName(13))).entryCount, names);
  expect(uses).toHaveLength(154);
  expect(uses.flatMap((u, i) => (u.length ? [] : [i]))).toEqual([133]);
  expect(uses[u32(exe, 0x47446c) & 0xffff]).toContain('화면: 선택 바꿈');
  expect(uses[u32(exe, 0x47446c + 8 * 4) & 0xffff]).toContain('화면: 레벨 업');
  expect(uses[0x86]).toContain('소환(공용)');
  expect(uses[0x87]).toContain('마스터 쓰러짐');
  expect(uses[0x88]).toContain('마스터 쓰러짐');
  expect(uses[u32(exe, 0x45faf4) & 0xffff]).toContain(`${masters[0]} 소환`);
  expect(uses.flat().filter((s) => s.endsWith(' 공격')).length).toBeGreaterThan(40);
});
