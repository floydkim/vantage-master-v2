// 갤러리(설계 2026-12-22): 유닛 하나를 평평한 무대에 세워 전투와 같은 명령 연출을 보인다. 상태는 프리 배틀 시작 상태를 고쳐 만들고,
// 명령은 엔진이 실행한다(타격 기록·차례 흐름 기록이 전투와 같다). 효과음 쪽은 DATA13 항목마다 쓰는 곳을 원작 표에서 센다
import { ACTION_COUNT } from '../../formats/actionTable.ts';
import type { ExeImage } from '../../formats/exeImage.ts';
import { ACTION_SCRIPTS, CAST_SCRIPTS, CHARGE_SOUNDS, SCRIPTS, u32, words } from '../battle/attack.ts';
import { SUMMON_SOUNDS } from '../battle/flow.ts';
import type { ReadAny } from '../battle/sheet.ts';
import { IDS as UI_SOUNDS, NUMBERS as UI_SOUND_COUNT } from '../battle/sound.ts';
import { apply } from '../../engine/apply.ts';
import { type BattleData, FREE_MODE_LEVEL, startFreeBattle } from '../../engine/battleStart.ts';
import { ACT, type Cell, type Command, SUMMON } from '../../engine/command.ts';
import { actionTargets } from '../../engine/rules/action.ts';
import { natialOf, summonCells, summonNatial } from '../../engine/rules/summon.ts';
import { GRID, partByte, step, workGrid } from '../../engine/rules/terrain.ts';
import type { TurnStep } from '../../engine/rules/turn.ts';
import { type GameState, unitOf } from '../../engine/state.ts';
import { type EngineData, facing, startTurn, type StrikeRecord } from '../../engine/turn.ts';
import { customFromMap, toGameMap } from '../../extended/customMap.ts';
import type { GameMap } from '../../formats/mapData.ts';
import { MASTER_COUNT } from '../../formats/masterTable.ts';
import { NATIAL_COUNT, type NatialType } from '../../formats/natialTable.ts';
import { TERRAIN_KINDS, type TerrainTables } from '../../formats/terrainTable.ts';

export const GALLERY_TITLE = 'VM2 갤러리';

/** 볼 유닛: 마스터(표 번호 0~26) 또는 네이티얼(종류 1~24) */
export interface Exhibit {
  readonly master: boolean;
  readonly type: number;
}

export type Show = { readonly kind: 'act'; readonly action: number } | { readonly kind: 'summon' };

export interface Scene {
  /** 차례 시작을 마친 상태(주체 차례) */
  readonly state: GameState;
  readonly actor: number;
  /** 연출의 대상 칸(연출 없이 만든 무대는 첫 연출의 것) */
  readonly target: Cell;
  /** 이 유닛이 보일 연출: 공격, 마법, (마스터면) 소환 */
  readonly shows: readonly Show[];
}

export const exhibits = (): Exhibit[] => [
  ...Array.from({ length: MASTER_COUNT }, (_, type) => ({ master: true, type })),
  ...Array.from({ length: NATIAL_COUNT }, (_, i) => ({ master: false, type: i + 1 })),
];

const CENTER: Cell = { x: 12, y: 14 }; // 주체 칸
const SUMMONED = 1; // 소환 연출의 네이티얼
const LATER = 99; // 주체 밖 유닛의 OA: 주체가 먼저
const BRIGHT = 1; // 밝기 늘 밝음
const STONE = 0x80; // 부품 +0x63
const HEAL = 1;
const CURE = 3;
const SELF_AREA = 4;
const SELF = 5;

/** 땅 무대, 물 무대(물에만 서는 네이티얼) */
export type StageKind = 'land' | 'water';
/** 무대 바탕 맵(테마): 땅은 밝은 풀밭(15), 물은 파란 물(16). 맵 52개의 무대를 그려 보고 골랐다 */
export const STAGE_BASE: Readonly<Record<StageKind, number>> = { land: 15, water: 16 };
// 무대 칸에 멈출 수 있어야 하는 이동 타입. 모두가 멈추는 지형은 없다(이동 타입 2는 물에만). 과녁 마스터(1)는 둘 다
const STANDS: Readonly<Record<StageKind, readonly number[]>> = { land: [0, 1, 3, 4], water: [1, 2] };

/** 유닛이 설 무대: 물에만 멈추는 네이티얼은 물 무대 */
export const stageOf = (natials: readonly NatialType[], exhibit: Exhibit): StageKind =>
  !exhibit.master && STANDS.land.every((m) => m !== natialOf(natials, exhibit.type).moveType) ? 'water' : 'land';

/** 바탕 맵의 테마로 격자를 그 무대의 이동 타입이 모두 멈추는 가장 많은 마정석 아닌 부품 하나로 채운 평평한 맵(마정석 없음, 늘 밝음) */
export function stageMap(base: GameMap, terrain: TerrainTables, kind: StageKind): GameMap {
  const counts = new Map<number, number>();
  const fits = (p: number) => !(partByte(base, p, 0x63) & STONE) && STANDS[kind].every((m) => terrain.stoppable[m * TERRAIN_KINDS + partByte(base, p, 0x62)]);
  for (const p of base.grid) if (fits(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
  if (!counts.size) throw new Error(`맵 ${base.index}에는 ${kind} 무대에 쓸 부품이 없습니다`);
  const part = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const m = customFromMap(base);
  return toGameMap(base, { ...m, grid: new Uint16Array(GRID * GRID).fill(part), stones: [], light: BRIGHT, masters: [{ ...CENTER, direction: 0 }, { x: CENTER.x + 3, y: CENTER.y, direction: 0 }] });
}

// 칸 c에서 방향 d로 n걸음(격자 밖이면 null)
function walk(data: EngineData, c: Cell, d: number, n: number): Cell | null {
  let at: Cell | null = c;
  for (let i = 0; i < n && at; i++) at = step(data.terrain, at.x, at.y, d);
  return at;
}

// 유닛 slot을 칸 c에 세우고 toward 쪽으로 돌린다
function stand(s: GameState, slot: number, c: Cell, toward: Cell): GameState {
  return {
    ...s,
    units: s.units.map((u, i) => {
      if (i !== slot || !u) return u;
      const direction = facing(u.direction, c.x, c.y, toward.x, toward.y);
      return { ...u, x: c.x, y: c.y, direction, pose: direction * 3 + (u.pose % 3) };
    }),
  };
}

/** 유닛의 무대(차례 시작을 마친 상태). show를 주면 그 연출의 대상에 맞춰 과녁 마스터(진영 1)를 세운다 */
export function scene(data: EngineData, battle: BattleData, exhibit: Exhibit, show?: Show): Scene {
  const east = [0, 1, 2, 3, 4, 5].find((d) => walk(data, CENTER, d, 1)?.y === CENTER.y && walk(data, CENTER, d, 1)!.x > CENTER.x)!;
  const behind = walk(data, CENTER, (east + 3) % 6, 1)!;
  const own = exhibit.master ? exhibit.type : 0;
  let s = startFreeBattle(battle, data.map, [
    { master: own, level: FREE_MODE_LEVEL },
    { master: own === 0 ? 1 : 0, level: FREE_MODE_LEVEL },
  ]);
  const natial = exhibit.master ? null : natialOf(data.natials, exhibit.type);
  const shows: Show[] = natial
    ? [natial.attackAction, ...(natial.magicAction ? [natial.magicAction] : [])].map((action) => ({ kind: 'act', action }))
    : [...[s.sides[0].attackAction, ...s.sides[0].spells].map((action): Show => ({ kind: 'act', action })), { kind: 'summon' }];
  const pick = show ?? shows[0];
  let actor = 0;
  if (exhibit.master) s = stand(s, 0, CENTER, walk(data, CENTER, east, 1)!);
  else {
    // 마스터는 바로 뒤. 회복·풀기가 아닌 범위 마법이면 범위 밖(주체에서 반경+1)에 서서 내 네이티얼의 마법을 맞지 않는다
    const act = pick.kind === 'act' ? data.actions[pick.action] : null;
    const away = act && act.kind !== HEAL && act.kind !== CURE ? act.areaRadius + 1 : 1;
    s = stand(s, 0, walk(data, CENTER, (east + 3) % 6, away)!, CENTER);
    s = summonNatial(data.oa, data.natials, s, 0, exhibit.type, CENTER.x, CENTER.y);
    actor = s.units.findIndex((u, i) => u && i >= s.sides.length);
  }
  s = {
    ...s,
    sideStates: s.sideStates.map((st, i) => (i === 0 ? { ...st, mp: s.sides[0].maxMp } : st)),
    units: s.units.map((u, i) => u && { ...u, oa: i === actor ? 0 : LATER, statusMinutes: 0 }),
  };
  const placed = aim(data, s, actor, pick, east, behind);
  const r = startTurn(data, placed.state);
  if (!('actor' in r) || r.actor !== actor) throw new Error(`무대의 첫 차례가 주체(${actor})가 아닙니다`);
  return { state: r.state, actor, target: placed.target, shows };
}

// 과녁 마스터(진영 1)를 주체 동쪽 d칸에 세우고 대상 칸을 고른다. d는 대상 칸 규칙을 만족하는 첫 거리
function aim(data: EngineData, s: GameState, actor: number, show: Show, east: number, behind: Cell): { state: GameState; target: Cell } {
  const at = (n: number) => walk(data, CENTER, east, n);
  if (show.kind === 'summon') {
    const state = stand(s, 1, at(2)!, CENTER);
    const cells = summonCells(data.map, data.terrain, workGrid(data.map, state), data.natials, state, actor, SUMMONED);
    const near = at(1)!;
    return { state, target: cells.find((c) => c.x === near.x && c.y === near.y) ?? cells[0] };
  }
  const act = data.actions[show.action];
  const self = act.rangeKind === SELF_AREA || act.rangeKind === SELF;
  const ally = act.areaRadius === 0 && (act.kind === HEAL || act.kind === CURE);
  for (const n of self || act.range <= 1 ? [1, 2, 3, 4, 5, 6, 7] : [2, 3, 1, 4, 5, 6, 7]) {
    const cell = at(n);
    if (!cell) continue;
    const state = stand(s, 1, cell, CENTER);
    const targets = actionTargets({ map: data.map, grid: workGrid(data.map, state), state }, actor, act);
    const want = self ? CENTER : ally ? behind : cell;
    if (targets.some((c) => c.x === want.x && c.y === want.y)) return { state, target: want };
  }
  const state = stand(s, 1, at(2)!, CENTER);
  const targets = actionTargets({ map: data.map, grid: workGrid(data.map, state), state }, actor, act);
  if (!targets.length) throw new Error(`행동 ${show.action}의 대상 칸이 없습니다`);
  return { state, target: targets[0] };
}

/** 무대에서 연출 하나를 엔진으로 실행한 명령·타격 기록·차례 흐름 기록. 엔진이 거부하면 예외 */
export function perform(data: EngineData, scene: Scene, show: Show): { command: Command; trace: StrikeRecord[]; steps: TurnStep[] } {
  const u = unitOf(scene.state, scene.actor);
  const t = scene.target;
  const command: Command = {
    to: { x: u.x, y: u.y },
    direction: facing(u.direction, u.x, u.y, t.x, t.y),
    kind: show.kind === 'act' ? ACT : SUMMON,
    number: show.kind === 'act' ? show.action : SUMMONED,
    target: t,
  };
  const trace: StrikeRecord[] = [];
  const steps: TurnStep[] = [];
  const r = apply(data, scene.state, command, 'ui', trace, steps);
  if (!r.ok) throw new Error(`엔진이 갤러리 명령을 거부했습니다(${r.reason}): ${JSON.stringify(command)}`);
  return { command, trace, steps };
}

const DATA13 = 0xd;
const SUMMON_COMMON = 0x86; // 소환 연출 칸 0(0x414059)
const MASTER_FALL = [0x87, 0x88]; // 마스터 소멸 칸 1·0(0x41461a)
// 화면 효과음 번호(0x47446c)의 쓰임: 선택(0x44589e), 결정·취소·잘못된 입력(대화 상자·메뉴), 칸 고르기·내 차례(입력 단계), 경험치·레벨 업(0x4147f2),
// 남은 시간 경고·초읽기·연장·끝(0x407926). 9는 쓰는 곳을 찾지 못했다
const UI_ROLES = ['선택 바꿈', '결정', '취소', '잘못된 입력', '칸 고르기', '내 차례', '경험치 오름', '경험치 끝', '레벨 업', '9번', '남은 시간 경고', '초읽기', '시간 연장', '시간 끝'];

/**
 * DATA13 항목(count개)마다 쓰는 곳. 이름은 원본에서 읽어 화면 글로 푼 것(마스터 표 차례, 네이티얼 종류 1~24 차례, 행동 번호 차례). 빈 목록은 쓰지 않는 소리.
 * 연출 스크립트는 맨 앞의 효과음 미리 읽기(0x33 리소스 칸, 0x4157bf)만 본다
 */
export function soundUses(exe: ExeImage, read: ReadAny, count: number, names: { readonly masters: readonly string[]; readonly natials: readonly string[]; readonly actions: readonly (string | null)[] }): string[][] {
  const uses: string[][] = Array.from({ length: count }, () => []);
  const add = (resource: number, label: string) => {
    const n = resource & 0xffff;
    if (resource >>> 16 === DATA13 && n < count && !uses[n].includes(label)) uses[n].push(label);
  };
  const leading = (table: number, index: number, label: string) => {
    const at = u32(exe, table + index * 4);
    if (!at) return;
    const w = words(read(at));
    for (let pc = 0; w[pc] === 0x33; pc += 3) add(w[pc + 1], label);
  };
  const unitName = (graphic: number) => (graphic < MASTER_COUNT ? names.masters[graphic] : names.natials[graphic - MASTER_COUNT]);
  for (let g = 0; g < MASTER_COUNT + NATIAL_COUNT; g++) {
    leading(SCRIPTS, g, `${unitName(g)} 공격`);
    leading(CAST_SCRIPTS, g, `${unitName(g)} 마법 시전`);
  }
  for (let a = 0; a < ACTION_COUNT; a++) leading(ACTION_SCRIPTS, a, `${names.actions[a] ?? `행동 ${a}`} 효과`);
  for (let m = 0; m < MASTER_COUNT; m++) {
    add(u32(exe, CHARGE_SOUNDS + m * 4), `${names.masters[m]} 마법 기 모으기`);
    add(u32(exe, SUMMON_SOUNDS + m * 4), `${names.masters[m]} 소환`);
  }
  add((DATA13 << 16) | SUMMON_COMMON, '소환(공용)');
  for (const n of MASTER_FALL) add((DATA13 << 16) | n, '마스터 쓰러짐');
  for (let i = 0; i < UI_SOUND_COUNT; i++) add(u32(exe, UI_SOUNDS + i * 4), `화면: ${UI_ROLES[i]}`);
  return uses;
}
