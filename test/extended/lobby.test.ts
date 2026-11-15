import { expect, it } from 'vitest';
import { buildMapAi } from '../../src/ai/buildMapAi.ts';
import { type FreeBattleSetup, freeModeSides, startFreeBattle, toggleItem } from '../../src/engine/battleStart.ts';
import { customFromMap, toGameMap } from '../../src/extended/customMap.ts';
import { CUSTOM_LABEL, type LobbyChoice, linkShelf, lobbySetup, shelfMaps, withCpuCount } from '../../src/extended/lobby.ts';
import { encodeMap } from '../../src/extended/customMap.ts';
import { readWorldPoints } from '../../src/ui/world/worldArt.ts';
import { cp949 } from '../../src/i18n/hangul.ts';
import { loadMap } from '../../src/formats/mapData.ts';
import { readFreeModeNames, readMasterNames, readMasterTable } from '../../src/formats/masterTable.ts';
import { engineData } from '../../src/ui/battle/data.ts';
import { exe, read } from '../ui/screenCases.ts';

const original = { exe, read };
const sides = freeModeSides({ masters: readMasterTable(exe), names: readFreeModeNames(exe) }, [{ master: 4, level: 10 }, { master: 9, level: 30 }]);
const battle: FreeBattleSetup = { sides, controllers: [0, 1], timeLimit: 2 };
const choice = (map: LobbyChoice['map'], b = battle): LobbyChoice => ({ map, battle: b });

it('lobbySetup: 원작 맵은 custom 없이 map 번호, 내 맵은 custom(toGameMap + buildMapAi)', () => {
  const plain = lobbySetup(choice({ kind: 'original', index: 7 }), original, 'standard');
  expect(plain).toMatchObject({ map: 7, pattern: 'standard' });
  expect('custom' in plain && plain.custom).toBeFalsy();

  const base = loadMap(exe, read, 3);
  const grid = base.grid.slice();
  for (let i = 0; i < 32; i++) grid[i] = base.grid[(31 - Math.floor(i / 32)) * 32 + i];
  const mine = { ...customFromMap(base), grid };
  const setup = lobbySetup(choice({ kind: 'custom', map: mine }), original, 'noGuard');
  if (!('battle' in setup)) throw new Error(setup.problems.join(' '));
  const map = toGameMap(base, mine);
  expect(setup.map).toBe(3);
  expect([...setup.custom!.map.grid]).toEqual([...map.grid]);
  const data = engineData(exe, read, map);
  const want = buildMapAi(data, startFreeBattle({ masters: readMasterTable(exe), oa: data.oa, names: readFreeModeNames(exe) }, map, setup.battle));
  expect([...setup.custom!.mapAi.valueMax]).toEqual([...want.valueMax]);
  expect(setup.custom!.mapAi.penalty).toEqual(want.penalty);
}, 30_000);

it('lobbySetup: 문제 있는 맵(mapProblems)이면 problems', () => {
  const m = customFromMap(loadMap(exe, read, 3));
  const same = { ...m, masters: [m.masters[0], { ...m.masters[1], x: m.masters[0].x, y: m.masters[0].y }] as const };
  expect(lobbySetup(choice({ kind: 'custom', map: same }), original, 'standard')).toEqual({ problems: ['두 마스터가 같은 칸에 있습니다.'] });
});

it('lobbySetup: 월드 장면의 진영 레코드(마스터 편집·아이템 넣고 빼기 포함)·조종·시간 제한을 그대로 넘긴다', () => {
  const edited: FreeBattleSetup = { sides: [toggleItem(sides[0], 3), { ...sides[1], name: 'Rival' }], controllers: [1, 0], timeLimit: 0 };
  const setup = lobbySetup(choice({ kind: 'original', index: 0 }, edited), original, 'standard');
  if (!('battle' in setup)) throw new Error('problems');
  expect(setup.battle).toEqual(edited);
});

it('shelfMaps: 저장한 내 맵 글을 월드 창 묶음으로(자리가 없으면 바탕 맵의 원작 점, 읽지 못하는 글은 뺀다)', () => {
  const points = readWorldPoints(exe);
  const a = customFromMap(loadMap(exe, read, 3));
  const b = { ...customFromMap(loadMap(exe, read, 7)), name: 'B', point: { x: 100, y: 50 } };
  const { maps: shelf, unreadable } = shelfMaps([encodeMap(a), '{ broken', encodeMap(b)], (i) => loadMap(exe, read, i), points);
  expect(shelf.map((s) => s.point)).toEqual([points[3], [100, 50]]);
  expect(shelf.map((s) => s.custom.name)).toEqual([a.name, 'B']);
  expect([...shelf[1].map.grid]).toEqual([...toGameMap(loadMap(exe, read, 7), b).grid]);
  expect(shelf[1].map.index).toBe(7);
  expect(unreadable).toBe(1); // 빠진 것은 수를 알린다(도움말)
});

it('linkShelf: 받은 맵 묶음은 그 맵 하나를 골라 둔다. 다시 읽지 못하면 빈 묶음이고 고른 맵 없음', () => {
  const points = readWorldPoints(exe);
  const baseOf = (i: number) => loadMap(exe, read, i);
  const m = customFromMap(loadMap(exe, read, 3));
  expect(linkShelf(m, baseOf, points)).toMatchObject({ selected: 0, maps: [{ custom: { base: 3 } }] });
  expect(linkShelf({ ...m, point: { x: 5, y: 5 } }, baseOf, points)).toEqual({ maps: [], selected: -1 }); // 지도 밖 자리: decodeMap이 거절
  expect(linkShelf(null, baseOf, points)).toEqual({ maps: [], selected: -1 });
});

it('lobbySetup: 내 맵은 전투 정보창 이름표도 맵 정보 창과 같은 "내 맵"(바탕 맵의 시나리오 장 대신)', () => {
  const setup = lobbySetup(choice({ kind: 'custom', map: customFromMap(loadMap(exe, read, 3)) }), original, 'standard');
  if (!('battle' in setup)) throw new Error('problems');
  expect(CUSTOM_LABEL).toBe(cp949('  내 맵'));
  expect(setup.custom?.label).toBe(CUSTOM_LABEL);
});

// 확장판 1:N(설계 2026-11-15 §4.1)
const data = { masters: readMasterTable(exe), names: readFreeModeNames(exe), masterNames: readMasterNames(exe) };

it('withCpuCount: 늘리면 진영 1 다음 마스터·같은 레벨·CPU, 줄이면 뒤에서 자른다', () => {
  const three = withCpuCount(battle, 3, data);
  expect(three.sides.length).toBe(4);
  expect(three.controllers).toEqual([0, 1, 1, 1]);
  expect(three.sides.slice(0, 2)).toEqual(battle.sides);
  expect(three.sides.slice(2).map((s) => [s.master, s.level, s.name, s.standardName])).toEqual([
    [10, 30, data.masterNames[10], 1],
    [11, 30, data.masterNames[11], 1],
  ]);
  const two = withCpuCount(three, 2, data);
  expect(two.sides).toEqual(three.sides.slice(0, 3));
  expect(two.controllers).toEqual([0, 1, 1]);
  expect(withCpuCount(battle, 1, data)).toEqual(battle);
  const wrap = withCpuCount({ ...battle, sides: [battle.sides[0], { ...battle.sides[1], master: 26 }] }, 2, data);
  expect(wrap.sides[2].master).toBe(0);
});

it('lobbySetup: 1:3 원작 맵은 진영 넷인 전투 설정', () => {
  const setup = lobbySetup(choice({ kind: 'original', index: 0 }, withCpuCount(battle, 3, data)), original, 'standard');
  if ('problems' in setup) throw new Error(setup.problems.join());
  expect(setup.battle.sides.length).toBe(4);
});

it('lobbySetup: 1:2·1:3 내 맵의 AI 표는 1:1과 같다(진영 0·1만 둔 시작 상태로 만든다)', () => {
  const mine = customFromMap(loadMap(exe, read, 3));
  const mapAi = (b: FreeBattleSetup) => {
    const setup = lobbySetup(choice({ kind: 'custom', map: mine }, b), original, 'standard');
    if ('problems' in setup) throw new Error(setup.problems.join());
    return setup.custom!.mapAi;
  };
  const one = mapAi(battle);
  expect(mapAi(withCpuCount(battle, 2, data))).toEqual(one);
  expect(mapAi(withCpuCount(battle, 3, data))).toEqual(one);
});

it('withCpuCount: 1:N이면 진영 1~N은 CPU로(1:1에서 진영 1을 사람으로 둔 채 늘려도)', () => {
  const humanOne = { ...battle, controllers: [0, 0] };
  expect(withCpuCount(humanOne, 2, data).controllers).toEqual([0, 1, 1]);
  expect(withCpuCount(humanOne, 3, data).controllers).toEqual([0, 1, 1, 1]);
  expect(withCpuCount({ ...battle, controllers: [1, 0] }, 2, data).controllers).toEqual([1, 1, 1]);
});
