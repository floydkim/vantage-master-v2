// 맵별 AI 표 계산. vmv2.exe 0x0044c5a2: 원작은 DATA10에 표가 없을 때만 부르고, 52맵 모두 표가 있어 쓰이지 않는다.
// 다만 DATA10 표는 이 함수가 만든 것과 같다(오라클로 맵 0·3·13·30·51 확인). 내 맵(확장판)은 표가 없어 이것으로 만든다.
// 층 0은 진영 1 마스터(진영 0 마스터는 치운다), 층 1~24는 진영 1의 평가용 네이티얼(0x40fb43)이다. 층마다 칸을 차례로 보며
// 아직 어느 탐색에도 닿지 않은 칸만 그 칸에서 탐색해 값(0x44c06e)을 세고, 이미 닿은 칸은 경로를 거슬러 그 탐색을 시작한 칸의 값을 빌린다.
import { RangeSearch } from '../engine/rules/movement.ts';
import { inArea, inRange } from '../engine/rules/range.ts';
import { CELL_SIZE, GRID, step } from '../engine/rules/terrain.ts';
import type { GameState } from '../engine/state.ts';
import type { EngineData } from '../engine/turn.ts';
import { AI_LAYERS, type MapAi } from '../formats/mapAi.ts';
import { DIRECTIONS, TERRAIN_KINDS } from '../formats/terrainTable.ts';
import { initialWeights } from './analysis.ts';
import { ground, openCell } from './value.ts';
import { type SimUnit, World } from './world.ts';

const CELLS = GRID * GRID;
const UNREACHABLE = -5000; // 0x44c5a2가 0x44c2d5에 넘기는 값
const HURT_KIND = 5; // 0x44c4fa: 지형 종류 5 칸은 유닛 +0x60 × −3
const HURT_FACTOR = -3;
const MOVE_FACTOR = 0x4755b0; // i32[이동 타입]: 0x44c06e이 센 값에 곱한다
const NO_MAX = -2000000000; // 0x88ca6c00
const CPU_SIDE = 1;
const REACHED = 8;
const COUNTED = 0x80;
const STONE = 0x80; // 부품 +0x63
const SELF_AREA = 4; // 범위 종류 4: 자기 칸 둘레
const SKIPPED_RANGE = 5; // 0x44bff0은 범위 종류 5인 마법을 보지 않는다
const EMPTY_AI: MapAi = { ints: new Int32Array(0), penalty: new Int32Array(0), value: new Int32Array(0), penaltyMax: new Int32Array(0), valueMax: new Int32Array(0) };

export function buildMapAi(data: EngineData, state: GameState): MapAi {
  const world = new World({ ...data, mapAi: EMPTY_AI }, state, initialWeights(data, state));
  const penalty = new Int32Array(AI_LAYERS * CELLS);
  const value = new Int32Array(AI_LAYERS * CELLS);
  const total = new Int32Array(CELLS); // AI 작업 버퍼 분석 격자의 합계 칸(칸마다 +8): 탐색을 시작한 칸의 값
  const free = (u: SimUnit) => (world.units[world.units.indexOf(u)] = null); // 0x41752e + 0x40f50d

  for (let layer = 0; layer < AI_LAYERS; layer++) {
    let unit: SimUnit;
    if (layer === 0) {
      free(world.master(0));
      unit = world.master(CPU_SIDE);
    } else {
      // 0x40fb43: 위치 객체는 방향 0, 위치는 칸마다 정한다
      const u = world.newNatial(layer, CPU_SIDE);
      u.temp = true;
      unit = world.allocate(u);
      world.refreshStats(unit);
    }
    fillLayer(world, unit, penalty.subarray(layer * CELLS, (layer + 1) * CELLS), value.subarray(layer * CELLS, (layer + 1) * CELLS), total);
    free(unit);
  }

  let top = NO_MAX;
  for (const v of value) if (v > top) top = v;
  if (top < 1) top = 1;
  const penaltyMax = new Int32Array(AI_LAYERS).fill(NO_MAX);
  const valueMax = new Int32Array(AI_LAYERS).fill(NO_MAX);
  for (let layer = 0; layer < AI_LAYERS; layer++) {
    for (let c = layer * CELLS; c < (layer + 1) * CELLS; c++) {
      if (penalty[c] > penaltyMax[layer]) penaltyMax[layer] = penalty[c];
      value[c] = ((value[c] << 10) / top) | 0; // SHL 뒤 IDIV(0 쪽으로 버림)
      if (value[c] > valueMax[layer]) valueMax[layer] = value[c];
    }
  }
  const ints = new Int32Array(AI_LAYERS * CELLS * 2 + AI_LAYERS * 2);
  ints.set(penalty, 0);
  ints.set(value, AI_LAYERS * CELLS);
  ints.set(penaltyMax, AI_LAYERS * CELLS * 2);
  ints.set(valueMax, AI_LAYERS * CELLS * 2 + AI_LAYERS);
  return { ints, penalty, value, penaltyMax, valueMax };
}

// vmv2.exe 0x0044c2d5(층, 유닛, −5000) + 0x0044c4fa(층, 유닛)
function fillLayer(world: World, unit: SimUnit, penalty: Int32Array, value: Int32Array, total: Int32Array): void {
  const { terrain } = world.data;
  const index = world.units.indexOf(unit);
  const search = new RangeSearch(terrain, world.graphs[unit.moveType], world.heights, world.units, index, unit, false); // 0x4404f7
  const w = search.w;
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const c = y * GRID + x;
      let at = c * CELL_SIZE;
      if (!(w[at + 0x12] & REACHED)) {
        if (!terrain.stoppable[unit.moveType * TERRAIN_KINDS + world.part(x, y, 0x62)]) penalty[c] += UNREACHABLE;
        else {
          unit.x = x;
          unit.y = y;
          total[c] = cellValue(world, search, unit);
          value[c] += total[c];
        }
        continue;
      }
      // 앞선 탐색이 닿은 칸: 도착 방향의 반대로 한 칸씩 거슬러 시작 칸(+0x1e = 1)까지
      let cost = 0;
      do {
        const dir = w[at + 8 + cost];
        cost = w[at + 0x14 + cost];
        const d = (dir + 3) % DIRECTIONS;
        at += (terrain.stepY[d] * GRID + terrain.stepX[(w[at + 1] & 1) * DIRECTIONS + d]) * CELL_SIZE;
      } while (w[at + 0x1e] !== 1);
      value[c] += total[w[at + 1] * GRID + w[at]];
    }
  }
  for (let c = 0; c < CELLS; c++) {
    if (world.part(c % GRID, (c / GRID) | 0, 0x62) === HURT_KIND) penalty[c] += unit.w60 * HURT_FACTOR;
  }
}

// vmv2.exe 0x0044c06e: 그 칸에서 끝까지 넓혀 새로 닿은 칸(마정석 40, 그 밖 1)과 공격·마법이 닿는 마정석(80)을 센다
function cellValue(world: World, search: RangeSearch, unit: SimUnit): number {
  const reach = new Uint8Array(CELLS);
  const hit = new Uint8Array(CELLS);
  search.start(unit);
  do search.advance(unit.movement, 2);
  while (search.relax());
  const w = search.w;
  for (let c = 0; c < CELLS; c++) {
    const at = c * CELL_SIZE + 0x12;
    if (w[at] & REACHED && !(w[at] & COUNTED)) {
      w[at] |= COUNTED;
      reach[c] = 1;
    }
  }
  markActions(world, unit, reach, hit);
  let n = 0;
  for (let c = 0; c < CELLS; c++) {
    const stone = world.part(c % GRID, (c / GRID) | 0, 0x63) & STONE;
    if (reach[c]) n += stone ? 0x28 : 1;
    if (hit[c] && stone) n += 0x50;
  }
  if (n > 0x3d4) n = (((n - 0x3d4) / 2) | 0) + 0x3d4;
  if (n > 0x5be) n = (((n - 0x5be) / 2) | 0) + 0x5be;
  return Math.imul(n, world.data.combat.i32At(MOVE_FACTOR + unit.moveType * 4));
}

// vmv2.exe 0x0044bff0: 마법(범위 종류 5 빼고)과 공격 행동마다 0x44bf21
function markActions(world: World, unit: SimUnit, reach: Uint8Array, hit: Uint8Array): void {
  for (const n of unit.spells) if (world.data.actions[n].rangeKind !== SKIPPED_RANGE) markAction(world, unit, n, reach, hit);
  markAction(world, unit, unit.attackAction, reach, hit);
}

// vmv2.exe 0x0044bf21: 닿은 칸마다 유닛을 옮겨 세우고(0x417542) 0x44bc1f, 끝나면 제자리
function markAction(world: World, unit: SimUnit, n: number, reach: Uint8Array, hit: Uint8Array): void {
  const { x, y } = unit;
  for (let c = 0; c < CELLS; c++) {
    if (!reach[c]) continue;
    unit.x = c % GRID;
    unit.y = (c / GRID) | 0;
    world.updatePosition(unit);
    markTargets(world, unit, n, hit);
  }
  unit.x = x;
  unit.y = y;
  world.updatePosition(unit);
}

// vmv2.exe 0x0044bc1f: 그 자리에서 행동이 닿는 칸. 효과 반경 0은 사거리(0x41074b), 1은 사거리 칸과 그 둘레의 효과 범위(0x410d77), 범위 종류 4는 자기 둘레
function markTargets(world: World, unit: SimUnit, n: number, hit: Uint8Array): void {
  const action = world.data.actions[n];
  const g = ground(world);
  const { x, y } = unit;
  for (let ty = 0; ty < GRID; ty++) {
    for (let tx = 0; tx < GRID; tx++) {
      const c = ty * GRID + tx;
      if (!openCell(world, tx, ty)) continue;
      if (action.rangeKind === SELF_AREA) {
        if (!hit[c] && inArea(g, action, x, y, tx, ty)) hit[c] = 1;
      } else if (action.areaRadius === 0) {
        if (!hit[c] && inRange(g, x, y, action, tx, ty)) hit[c] = 1;
      } else if (action.areaRadius === 1 && inRange(g, x, y, action, tx, ty)) {
        if (inArea(g, action, tx, ty, tx, ty)) hit[c] = 1;
        for (let d = 0; d < DIRECTIONS; d++) {
          const s = step(world.data.terrain, tx, ty, d);
          if (s && openCell(world, s.x, s.y) && !hit[s.y * GRID + s.x] && inArea(g, action, tx, ty, s.x, s.y)) hit[s.y * GRID + s.x] = 1;
        }
      }
    }
  }
}
