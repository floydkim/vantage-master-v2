import { expect, it } from 'vitest';
import { captureArt } from '../../src/ui/battle/flow.ts';
import { effectArt } from '../../src/ui/battle/attack.ts';

// 확장판 1:N(설계 2026-11-15 §4.2): 그림 색은 편

it('점령·마법 효과 그림은 편 색: 진영 2·3은 진영 1 그림(표 밖을 읽지 않는다)', () => {
  expect(captureArt(2)).toEqual(captureArt(1));
  expect(captureArt(3)).toEqual(captureArt(1));
  expect(captureArt(0)).not.toEqual(captureArt(1));
  expect(effectArt(10, 3)).toEqual(effectArt(10, 1));
  expect(effectArt(10, 2)).toEqual(effectArt(10, 1));
  expect(effectArt(10, 0)).not.toEqual(effectArt(10, 1));
});
