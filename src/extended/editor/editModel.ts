// 맵 에디터의 편집(설계 §6): 도구 하나를 칸 하나에 쓰고, 되돌리기·다시를 둔다. 맵은 바꾸지 않고 새로 만든다
import type { GameMap } from '../../formats/mapData.ts';
import { PART_SIZE } from '../../formats/mapData.ts';
import { STONE_PART_STEP } from '../../engine/rules/terrain.ts';
import { type CustomMap, customFromMap, type StoneOwner } from '../customMap.ts';

export type Tool =
  | { readonly kind: 'paint'; readonly part: number }
  | { readonly kind: 'pick' }
  | { readonly kind: 'height'; readonly step: 1 | -1 }
  | { readonly kind: 'master'; readonly side: 0 | 1 }
  | { readonly kind: 'stone' };

export interface Edit {
  readonly map: CustomMap;
  readonly undo: readonly CustomMap[];
  readonly redo: readonly CustomMap[];
  /** 마지막 저장 뒤 바뀌었는가 */
  readonly dirty: boolean;
}

const UNDO_LIMIT = 200;
const STONE = 0x80; // 부품 +0x63
const DIRECTIONS = 6;
const ANIMATED = 2; // 부품 +0x63: 물결처럼 프레임마다 다음 번호 부품을 그린다
const HEIGHT_STEP = 4; // 높이 한 단 다른 같은 모양 부품의 번호 차(물높이 바꿈 0x63 & 4·8도 ±4)

export const startEdit = (map: CustomMap): Edit => ({ map, undo: [], redo: [], dirty: false });

const isStone = (base: GameMap, part: number) => (base.parts[part * PART_SIZE + 0x63] & STONE) !== 0;

/** continuing이면 끌기 중(눌렀을 때 넣은 되돌리기 칸에 묶는다). 바뀐 것이 없으면 e를 그대로 돌려준다 */
export function applyTool(e: Edit, base: GameMap, tool: Tool, x: number, y: number, continuing = false): { edit: Edit; picked?: number } {
  const m = e.map;
  const c = y * 32 + x;
  if (tool.kind === 'pick') return { edit: e, picked: m.grid[c] };
  let next: CustomMap | null = null;
  if (tool.kind === 'paint' && m.grid[c] !== tool.part) {
    const grid = m.grid.slice();
    grid[c] = tool.part;
    next = { ...m, grid, stones: isStone(base, tool.part) ? m.stones : m.stones.filter((s) => s.x !== x || s.y !== y) };
  } else if (tool.kind === 'height') {
    const part = heightVariant(base, m.grid[c], tool.step);
    if (part !== null) {
      const grid = m.grid.slice();
      grid[c] = part;
      next = { ...m, grid };
    }
  } else if (tool.kind === 'master') {
    const p = m.masters[tool.side];
    const moved = p.x === x && p.y === y ? { ...p, direction: (p.direction + 1) % DIRECTIONS } : { ...p, x, y };
    next = { ...m, masters: tool.side === 0 ? [moved, m.masters[1]] : [m.masters[0], moved] };
  } else if (tool.kind === 'stone' && isStone(base, m.grid[c])) {
    const owner = m.stones.find((s) => s.x === x && s.y === y)?.owner ?? 0;
    const rest = m.stones.filter((s) => s.x !== x || s.y !== y);
    next = { ...m, stones: owner === 2 ? rest : [...rest, { x, y, owner: (owner + 1) as StoneOwner['owner'] }] };
  }
  if (!next) return { edit: e };
  const undo = continuing ? e.undo : [...e.undo, m].slice(-UNDO_LIMIT);
  return { edit: { map: next, undo, redo: [], dirty: true } };
}

export function undo(e: Edit): Edit {
  const prev = e.undo[e.undo.length - 1];
  return prev ? { map: prev, undo: e.undo.slice(0, -1), redo: [...e.redo, e.map], dirty: true } : e;
}

export function redo(e: Edit): Edit {
  const next = e.redo[e.redo.length - 1];
  return next ? { map: next, undo: [...e.undo, e.map], redo: e.redo.slice(0, -1), dirty: true } : e;
}

/** 바탕 맵 격자에 쓰인 부품 */
export const usedParts = (base: GameMap): number[] => [...new Set(base.grid)].sort((a, b) => a - b);

const NO_CHIP = 0x7ff;
const MAX_KIND = 17; // 지형 종류 0~16(상태 창 이름 표)
const MAX_HEIGHT = 23; // 칩 줄 24개(+0x61 높이와 윗면 칩 두 줄)
const PART_CHIPS = 48; // 열 홀짝 2 × 칩 줄 24의 u16

/** 칠할 수 있는 부품(설계 §6): 바탕 맵 격자에 쓰인 것과, 부품 표에서 칩이 있고 모두 그 맵의 칩 수(chipCount) 안이며
 *  지형 종류 17 미만·높이 23 이하인 것(움직이는 부품은 첫 프레임만, 다음 프레임 p+1~p+3은 그림이 따라 돈다). 오름차순 */
export function paletteParts(base: GameMap, chipCount: number): number[] {
  const out = new Set(usedParts(base));
  const b = (p: number, o: number) => base.parts[p * PART_SIZE + o];
  for (let p = 0; p < base.parts.length / PART_SIZE; p++) {
    if (b(p, 0x62) >= MAX_KIND || b(p, 0x61) > MAX_HEIGHT || (b(p, 0x63) & ANIMATED && p % HEIGHT_STEP)) continue;
    const chips = Array.from({ length: PART_CHIPS }, (_, k) => b(p, k * 2) | (b(p, k * 2 + 1) << 8)).filter((c) => c !== NO_CHIP);
    // 마정석: 소유 기록이 그림 번호를 +12·+24 더한다(마정석 도구로). 그래서 진영 소유 그림(-12가 같은 높이·종류 마정석)은 격자에 두지 않고,
    // 소유 그림 짝(+12·+24)이 같은 종류·높이 마정석이 아니면(소유를 정하면 다른 모양·높이가 된다) 고르지 않는다
    if (b(p, 0x63) & STONE) {
      const same = (o: number) => o >= 0 && o * PART_SIZE < base.parts.length && (b(o, 0x63) & STONE) !== 0 && b(o, 0x62) === b(p, 0x62) && b(o, 0x60) === b(p, 0x60) && b(o, 0x61) === b(p, 0x61);
      if (same(p - STONE_PART_STEP) || !same(p + STONE_PART_STEP) || !same(p + 2 * STONE_PART_STEP)) continue;
    }
    if (chips.length && chips.every((c) => c < chipCount)) out.add(p);
  }
  return [...out].sort((a, b) => a - b);
}

/** 팔레트 묶음: parts 안에서 heightVariant로 한 단씩 올라가는 사슬(모양이 같고 높이만 다름), 사슬마다 낮은 것부터 */
export function heightChains(base: GameMap, parts: readonly number[]): number[][] {
  const has = new Set(parts);
  const up = (p: number) => {
    const q = heightVariant(base, p, 1);
    return q !== null && has.has(q) ? q : null;
  };
  const above = new Set(parts.map(up).filter((q) => q !== null));
  return parts
    .filter((p) => !above.has(p))
    .map((p) => {
      const chain = [p];
      for (let q = up(p); q !== null; q = up(q)) chain.push(q);
      return chain;
    });
}

/** 속성 바꾸기처럼 맵 전체를 바꾼다(되돌릴 수 있게) */
export const replaceMap = (e: Edit, next: CustomMap): Edit => ({ map: next, undo: [...e.undo, e.map].slice(-UNDO_LIMIT), redo: [], dirty: true });

/** 새 맵: 바탕 맵을 그대로 빌리고 이름은 우리 글(원작 맵 이름은 공유 파일·링크에 넣지 않는다, 설계 §2) */
export const newMap = (base: GameMap): CustomMap => ({ ...customFromMap(base), name: `새 맵 (바탕 ${base.index + 1})` });

/** 끌기 한 획의 한 칸: 처음 실제로 바뀐 칸에서 되돌리기 칸을 넣고(changed가 거짓일 때) 그 뒤는 같은 획으로 묶는다 */
export function stroke(e: Edit, base: GameMap, tool: Tool, x: number, y: number, changed: boolean): { edit: Edit; changed: boolean; picked?: number } {
  const r = applyTool(e, base, tool, x, y, changed);
  return { ...r, changed: changed || r.edit !== e };
}

/** 모양이 같고 높이만 step 단 다른 부품: 번호 ±4, 지형 종류·성질(+0x63)이 같고 두 높이 바이트(+0x60·+0x61)가 함께 ±1.
 *  움직이지 않는 부품은 윗면 칩도 한 줄 밀려 같아야 한다(움직이는 부품은 프레임마다 칩이 달라 보지 않음). 없으면 null */
export function heightVariant(base: GameMap, part: number, step: 1 | -1): number | null {
  const q = part + step * HEIGHT_STEP;
  if (q < 0 || q >= base.parts.length / PART_SIZE) return null;
  const b = (p: number, o: number) => base.parts[p * PART_SIZE + o];
  if (b(q, 0x62) !== b(part, 0x62) || b(q, 0x63) !== b(part, 0x63) || b(q, 0x60) !== b(part, 0x60) + step || b(q, 0x61) !== b(part, 0x61) + step) return null;
  // 마정석은 소유가 부품 번호 +12·+24로 그려진다: 그 짝들까지 같은 높이·종류여야(다른 마정석 묶음의 진영 그림이 아니어야)
  if (b(part, 0x63) & STONE) {
    for (const k of [1, 2]) {
      const o = q + k * STONE_PART_STEP;
      if (o * PART_SIZE >= base.parts.length || b(o, 0x62) !== b(q, 0x62) || b(o, 0x60) !== b(q, 0x60) || b(o, 0x61) !== b(q, 0x61)) return null;
    }
  }
  if (b(part, 0x63) & ANIMATED) return q;
  // 칩 번호 표: 열 홀짝 2 × 칩 줄 24의 u16(0x43be78), 윗면은 줄 h~h+2
  const chip = (p: number, k: number) => b(p, k * 2) | (b(p, k * 2 + 1) << 8);
  const h = b(part, 0x61);
  for (let col = 0; col < 2; col++) {
    for (let r = h; r <= h + 2 && r + step >= 0 && r + step < 24 && r < 24; r++) if (chip(q, col * 24 + r + step) !== chip(part, col * 24 + r)) return null;
  }
  return q;
}
