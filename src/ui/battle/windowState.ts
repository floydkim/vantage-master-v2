// 전장 창의 장면 상태 규칙(DOM 없음): 언제 창을 다시 배치하나, 언제 전투가 멈추나
import { WIN98 } from '../frame/frame.ts';
import { battleArrange, outer, type Point, type Rect, type Size } from '../frame/layout.ts';
import type { WindowPlaces } from './continueData.ts';

/**
 * 전장 창들의 처음 자리: 블록의 창 자리가 다 있으면 그 자리에 배치 크기(앞 전투는 0x40e392가 확대 −1일 때만 배치, 되살리기 0x401b12 → 0x40e58f·
 * 0x40ace3·0x40d7ae, 도움말 0x424c2a), 아니면 배치(0x40e3be). 확장판 1:N: 정보 창은 CPU 칸 extra줄만큼 길다
 */
export function battleRects(places: WindowPlaces, client: Size, help: boolean, extra: number): Record<'battle' | 'status' | 'help' | 'view', Rect> {
  const w = places;
  const o = outer(WIN98);
  const at = (p: Point, size: Size): Rect => ({ left: p.x, top: p.y, right: p.x + size.width, bottom: p.y + size.height });
  const r = !w.battle || !w.status || !w.view || !w.help ? battleArrange(client, WIN98, help) : { battle: w.battle, status: at(w.status, o.status), help: at(w.help, o.help), view: at(w.view, o.view) };
  return { ...r, status: { ...r.status, bottom: r.status.bottom + extra } };
}

/** 원작에서 모달인 대화 상자: 닫기 확인 0x84·MessageBox(0x42e7f7·0x44ea4c)·슬롯 대화 상자 0x76. 정보·목록·알림 0x6f~0x82·0x73·0x74는 모달리스 */
const MODAL = new Set(['close', 'abort', 'slots', 'writeError', 'giveup']);

/** 대기 루프 0x44db4f가 48ms 콜백(0x50400c)을 부르지 않는 동안: 모달 상자, 알림판(0x42e186), 결과 창(콜백이 0x4083df로 바뀜). CPU 생각도 멈춘다 */
export function battlePaused(o: { readonly notice: boolean; readonly ending: boolean; readonly dialogs: readonly string[] }): boolean {
  return o.notice || o.ending || o.dialogs.some((d) => MODAL.has(d));
}

/** Free Battle(0x45102d): 창 켬 플래그(블록 +0x288 도움말·+0x2bc 정보 창·+0x2c8 미니맵)를 1로. 나머지는 그대로 */
export function freeBattlePanes<T extends { readonly help: boolean; readonly status: boolean; readonly view: boolean }>(p: T): T {
  return { ...p, help: true, status: true, view: true };
}

export interface ArrangeKey {
  readonly arranged: number;
  readonly width: number;
  readonly height: number;
}

/** Window arrange(0x40e4cd)·MDI 클라이언트 크기가 바뀔 때만 다시 배치한다. 마운트 때(prev 없음)는 처음 값(새 전투는 배치, 되살리기는 블록 자리) */
export function rearrangeNeeded(prev: ArrangeKey | null, next: ArrangeKey): boolean {
  return prev !== null && (prev.arranged !== next.arranged || prev.width !== next.width || prev.height !== next.height);
}
