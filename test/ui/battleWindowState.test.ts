import { expect, it } from 'vitest';
import { battlePaused, battleRects, freeBattlePanes, rearrangeNeeded } from '../../src/ui/battle/windowState.ts';
import { battleArrange, outer } from '../../src/ui/frame/layout.ts';
import { WIN98 } from '../../src/ui/frame/frame.ts';

it('창 다시 배치는 Window arrange·클라이언트 크기가 바뀔 때만(마운트 때는 처음 값: 되살린 블록 자리를 덮지 않는다)', () => {
  const at = { arranged: 0, width: 1016, height: 690 };
  expect(rearrangeNeeded(null, at)).toBe(false);
  expect(rearrangeNeeded(at, at)).toBe(false);
  expect(rearrangeNeeded(at, { ...at, arranged: 1 })).toBe(true);
  expect(rearrangeNeeded(at, { ...at, width: 800 })).toBe(true);
  expect(rearrangeNeeded(at, { ...at, height: 500 })).toBe(true);
});

it('원작에서 모달인 것(0x84·MessageBox·슬롯 대화 상자·알림판·결과 창) 동안 전투 콜백·CPU 생각이 멈춘다. 모달리스 정보 대화 상자는 멈추지 않는다', () => {
  const none = { notice: false, ending: false, dialogs: [] };
  expect(battlePaused(none)).toBe(false);
  for (const kind of ['close', 'abort', 'slots', 'writeError', 'giveup']) expect(battlePaused({ ...none, dialogs: [kind] }), kind).toBe(true);
  for (const kind of ['magic', 'summon', 'natial', 'master', 'magicList', 'summonList', 'mp', 'confirm']) expect(battlePaused({ ...none, dialogs: [kind] }), kind).toBe(false);
  expect(battlePaused({ ...none, notice: true })).toBe(true);
  expect(battlePaused({ ...none, ending: true })).toBe(true);
});

it('Free Battle(0x45102d)은 도움말·정보 창·미니맵을 켬으로 되돌린다(채팅은 프리 배틀에 없음). 확대 등 나머지는 그대로', () => {
  const p = { status: false, help: false, view: false, zoom: 2 as const, arranged: 3 };
  expect(freeBattlePanes(p)).toEqual({ status: true, help: true, view: true, zoom: 2, arranged: 3 });
});

it('battleRects: 블록 자리가 다 있으면 그 자리에 배치 크기, 아니면 배치. 확장판 1:N 정보 창은 두 길 모두 extra줄 더 길다', () => {
  const client = { width: 1016, height: 690 };
  const arranged = battleArrange(client, WIN98, true);
  expect(battleRects({}, client, true, 0)).toEqual(arranged);
  expect(battleRects({}, client, true, 78).status).toEqual({ ...arranged.status, bottom: arranged.status.bottom + 78 });
  const o = outer(WIN98);
  const places = { battle: { left: 0, top: 0, right: 500, bottom: 400 }, status: { x: 600, y: 120 }, view: { x: 600, y: 0 }, help: { x: 0, y: 500 } };
  const saved = battleRects(places, client, true, 0);
  expect(saved.battle).toEqual(places.battle);
  expect(saved.status).toEqual({ left: 600, top: 120, right: 600 + o.status.width, bottom: 120 + o.status.height });
  expect(saved.view).toEqual({ left: 600, top: 0, right: 600 + o.view.width, bottom: o.view.height });
  expect(saved.help).toEqual({ left: 0, top: 500, right: o.help.width, bottom: 500 + o.help.height });
  expect(battleRects(places, client, true, 78).status).toEqual({ ...saved.status, bottom: saved.status.bottom + 78 });
});
