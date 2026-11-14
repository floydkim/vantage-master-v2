// 확장판 월드 장면(원작 프리배틀)의 고름을 전투 설정으로 바꾼다. 내 맵은 바탕 맵에 덮은 GameMap과 그 맵에서 계산한 AI 표(0x44c5a2)를 넘긴다
import { buildMapAi } from '../ai/buildMapAi.ts';
import type { ThinkingPattern } from '../ai/think.ts';
import { type FreeBattleSetup, startFreeBattle } from '../engine/battleStart.ts';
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
  if (choice.map.kind === 'original') return { map: choice.map.index, battle, pattern };
  const m = choice.map.map;
  const map = toGameMap(loadMap(exe, read, m.base), m);
  const problems = mapProblems(map, m, readTerrainTables(exe));
  if (problems.length) return { problems };
  const data = engineData(exe, read, map);
  const mapAi = buildMapAi(data, startFreeBattle({ masters: readMasterTable(exe), oa: data.oa, names: readFreeModeNames(exe) }, map, battle));
  return { map: m.base, battle, pattern, custom: { map, mapAi, label: CUSTOM_LABEL } };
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
