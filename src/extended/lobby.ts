// 확장판 월드 장면(원작 프리배틀)의 고름을 전투 설정으로 바꾼다. 내 맵은 바탕 맵에 덮은 GameMap과 그 맵에서 계산한 AI 표(0x44c5a2)를 넘긴다
import { buildMapAi } from '../ai/buildMapAi.ts';
import type { ThinkingPattern } from '../ai/think.ts';
import { type BattleData, extraStarts, type FreeBattleSetup, freeModeSide, startFreeBattle } from '../engine/battleStart.ts';
import { type GameMap, loadMap } from '../formats/mapData.ts';
import { readFreeModeNames, readMasterTable } from '../formats/masterTable.ts';
import { readTerrainTables } from '../formats/terrainTable.ts';
import { engineData } from '../ui/battle/data.ts';
import type { GameSetup } from '../ui/battle/game.ts';
import type { Original } from '../ui/battle/original.ts';
import type { WorldPoints } from '../ui/world/worldArt.ts';
import { cp949 } from '../i18n/hangul.ts';
import { type CustomMap, decodeMap, encodeMap, mapProblems, toGameMap } from './customMap.ts';

/** 내 맵의 이름표(바이트 글): 맵 정보 창과 전투 정보창의 원작 시나리오 장(" Phase 1") 자리. 원작처럼 앞을 띄운다 */
export const CUSTOM_LABEL = cp949('  내 맵');

/** 원작 맵 번호, 또는 내 맵·링크로 받은 맵 그 자체 */
export type MapChoice = { readonly kind: 'original'; readonly index: number } | { readonly kind: 'custom'; readonly map: CustomMap };

export interface LobbyChoice {
  readonly map: MapChoice;
  /** 월드 장면의 진영 레코드(마스터 정보 창·마스터 편집), 조종, 시간 제한 */
  readonly battle: FreeBattleSetup;
}

export function lobbySetup(choice: LobbyChoice, original: Pick<Original, 'exe' | 'read'>, pattern: ThinkingPattern): GameSetup | { readonly problems: string[] } {
  const { exe, read } = original;
  const { battle } = choice;
  const terrain = readTerrainTables(exe);
  // 확장판 1:N: 늘어난 CPU를 놓을 칸이 있어야 한다(설계 2026-11-15 §2)
  const placed = (map: GameMap) => {
    try {
      extraStarts(terrain, map, battle.sides.length - 2);
      return true;
    } catch {
      return false;
    }
  };
  const crowded = { problems: ['CPU를 놓을 칸이 없습니다.'] };
  if (choice.map.kind === 'original') return placed(loadMap(exe, read, choice.map.index)) ? { map: choice.map.index, battle, pattern } : crowded;
  const m = choice.map.map;
  const map = toGameMap(loadMap(exe, read, m.base), m);
  const problems = mapProblems(map, m, terrain);
  if (problems.length) return { problems };
  if (!placed(map)) return crowded;
  const data = engineData(exe, read, map);
  // 1:N도 AI 표는 원작처럼 마스터 둘만 둔 시작 상태로(같은 맵이면 1:1과 같은 표)
  const two = { ...battle, sides: battle.sides.slice(0, 2), controllers: battle.controllers.slice(0, 2) };
  const mapAi = buildMapAi(data, startFreeBattle({ masters: readMasterTable(exe), oa: data.oa, names: readFreeModeNames(exe), terrain }, map, two));
  return { map: m.base, battle, pattern, custom: { map, mapAi, label: CUSTOM_LABEL } };
}

/** 확장판 대전 메뉴(1:1·1:2·1:3): 진영 수를 CPU 수 + 1로. 늘린 진영 k ≥ 2는 진영 1 다음 마스터(마스터 수로 돎)·같은 레벨의 프리 모드 레코드,
 *  이름은 그 마스터의 표준 이름(readMasterNames, 편집 대화 상자가 마스터를 바꿀 때와 같음), 조종 CPU */
export function withCpuCount<T extends FreeBattleSetup>(settings: T, cpus: 1 | 2 | 3, data: Pick<BattleData, 'masters' | 'names'> & { readonly masterNames: readonly string[] }): T {
  const n = cpus + 1;
  if (settings.sides.length === n) return settings;
  const one = settings.sides[1];
  const added = (k: number) => {
    const master = (one.master + k - 1) % data.masters.length;
    return { ...freeModeSide(data, 1, { master, level: one.level }), name: data.masterNames[master] };
  };
  const sides = Array.from({ length: n }, (_, k) => settings.sides[k] ?? added(k));
  // 1:N이면 진영 1~N은 CPU로 고정(1:1에서 진영 1을 사람으로 둔 것도), 1:1로 돌아가면 그 조종 그대로
  return { ...settings, sides, controllers: sides.map((_, k) => (k === 0 || n === 2 ? (settings.controllers[k] ?? 1) : 1)) };
}

/** 확장판 월드 창 맵 묶음의 맵 하나 */
export interface ShelfMap {
  readonly custom: CustomMap;
  /** 바탕 맵에 덮은 GameMap(index는 바탕 맵 번호) */
  readonly map: GameMap;
  /** 지도 위 점: 내 맵의 자리, 없으면 바탕 맵의 원작 점 */
  readonly point: readonly [number, number];
}

/** 내 맵 파일 글(encodeMap)들을 월드 창 묶음으로. 읽지 못하는 글(깨졌거나 새 판)은 빼고 그 수를 센다 */
export function shelfMaps(texts: readonly string[], baseOf: (i: number) => GameMap, points: WorldPoints): { readonly maps: ShelfMap[]; readonly unreadable: number } {
  const maps = texts.flatMap((text) => {
    try {
      const custom = decodeMap(text, baseOf);
      return [{ custom, map: toGameMap(baseOf(custom.base), custom), point: custom.point ? ([custom.point.x, custom.point.y] as const) : points[custom.base] }];
    } catch {
      return [];
    }
  });
  return { maps, unreadable: texts.length - maps.length };
}

/** 받은 맵(링크·시험 플레이) 묶음: 그 맵 하나를 골라 둔다. 파일 글로 다시 읽지 못하면 빈 묶음, 고른 맵 없음(−1) */
export function linkShelf(m: CustomMap | null, baseOf: (i: number) => GameMap, points: WorldPoints): { readonly maps: ShelfMap[]; readonly selected: number } {
  const maps = m ? shelfMaps([encodeMap(m)], baseOf, points).maps : [];
  return { maps, selected: maps.length ? 0 : -1 };
}
