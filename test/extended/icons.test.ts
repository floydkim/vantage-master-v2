import { expect, it } from 'vitest';
import { badgeArt } from '../../src/extended/icons.ts';

/** 표식 상자 안(테두리 안쪽)에서 상자 색이 아닌 픽셀(글자·연필)의 경계 */
function contentBox(art: ReturnType<typeof badgeArt>, size: number) {
  const { x, y, w, h, line } = art.box;
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let py = y + line; py < y + h - line; py++) {
    for (let px = x + line; px < x + w - line; px++) {
      if (art.pixels[py * size + px] === art.box.fill) continue;
      [l, t, r, b] = [Math.min(l, px), Math.min(t, py), Math.max(r, px + 1), Math.max(b, py + 1)];
    }
  }
  return { left: l - (x + line), right: x + w - line - r, top: t - (y + line), bottom: y + h - line - b };
}

it('표식은 아이콘 안에 다 들어가고, 글자·연필은 상자 안 가운데(양쪽 여백 차이 1픽셀 이하)', () => {
  for (const size of [32, 16]) {
    for (const kind of ['ex', 'editor', 'bgm', 'gallery'] as const) {
      const art = badgeArt(kind, size);
      const { x, y, w, h } = art.box;
      expect(x >= 0 && y >= 0 && x + w <= size && y + h <= size, `${kind} ${size}`).toBe(true);
      const m = contentBox(art, size);
      expect(Math.min(m.left, m.right, m.top, m.bottom), `${kind} ${size} ${JSON.stringify(m)}`).toBeGreaterThanOrEqual(1);
      expect(Math.abs(m.left - m.right), `${kind} ${size} ${JSON.stringify(m)}`).toBeLessThanOrEqual(1);
      expect(Math.abs(m.top - m.bottom), `${kind} ${size} ${JSON.stringify(m)}`).toBeLessThanOrEqual(1);
    }
  }
});

it('연필·음표·액자 상자는 네 변 모두 검은 테두리(오른쪽·아래가 잘려 보이지 않게)', () => {
  for (const [size, kind] of [[32, 'editor'], [16, 'editor'], [32, 'bgm'], [16, 'bgm'], [32, 'gallery'], [16, 'gallery']] as const) {
    const art = badgeArt(kind, size);
    expect(art.box).toEqual({ ...badgeArt('editor', size).box, fill: art.box.fill });
    const { x, y, w, h } = art.box;
    expect(art.box.line).toBe(1);
    for (let i = 0; i < w; i++) {
      expect(art.pixels[y * size + x + i], `${size} 위 ${i}`).toBe('#000000');
      expect(art.pixels[(y + h - 1) * size + x + i], `${size} 아래 ${i}`).toBe('#000000');
    }
    for (let i = 0; i < h; i++) {
      expect(art.pixels[(y + i) * size + x], `${size} 왼쪽 ${i}`).toBe('#000000');
      expect(art.pixels[(y + i) * size + x + w - 1], `${size} 오른쪽 ${i}`).toBe('#000000');
    }
  }
});

it('표식 상자 색은 앱마다 다르고, 음표·액자는 흰 그림', () => {
  for (const size of [32, 16]) {
    expect(new Set((['ex', 'editor', 'bgm', 'gallery'] as const).map((k) => badgeArt(k, size).box.fill)).size).toBe(4);
    const art = badgeArt('gallery', size);
    const inside = art.pixels.filter((p, i) => p && p !== art.box.fill && p !== '#000000' && i % size > art.box.x && Math.floor(i / size) > art.box.y);
    expect(new Set(inside)).toEqual(new Set(['#ffffff']));
  }
});
