// 확장판 1:N(설계 2026-11-15 §1): 진영 0 한 편, 진영 1~N CPU 한 편. 진영이 둘이면 편은 진영과 같아 원작 그대로다
import { hexDistance } from './range.ts';

/** 편: 피아(대상, ZOC·통과 막기, 경험치 같은 진영 판정, 마정석 점령, 그림 색)는 이것으로 가른다 */
export const team = (side: number): number => (side === 0 ? 0 : 1);

/** 원작이 상대 진영 하나를 읽는 자리(1 − side)의 일반화. masters[s]는 진영 s의 살아 있는 마스터(빠졌으면 null).
 *  CPU 진영의 상대는 진영 0, 진영 0(구경하기)의 상대는 마스터가 가장 가까운 살아 있는 CPU(같으면 번호가 작은 쪽) */
export function enemyOf(masters: readonly ({ readonly x: number; readonly y: number } | null)[], side: number): number {
  if (masters.length === 2) return 1 - side;
  if (side !== 0) return 0;
  const me = masters[0];
  let best = -1;
  let bestDistance = Infinity;
  masters.forEach((m, s) => {
    if (s === 0 || !m) return;
    const d = me ? hexDistance(me.x, me.y, m.x, m.y) : 0;
    if (d < bestDistance) [best, bestDistance] = [s, d];
  });
  if (best < 0) throw new Error('살아 있는 CPU 진영이 없습니다');
  return best;
}

const SIDE_UNIT_LIMIT = 25; // 진영 유닛 수(마스터 포함)가 이만큼이면 소환 메뉴가 꺼진다(0x40496f)

/** 진영 유닛 한도(마스터 포함). 1:N은 CPU들이 나눠 유닛 칸 50을 넘지 않게 한다 */
export const sideUnitLimit = (sides: number, side: number): number => (sides === 2 || side === 0 ? SIDE_UNIT_LIMIT : Math.floor(SIDE_UNIT_LIMIT / (sides - 1)));
