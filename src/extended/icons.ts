// 확장판·에디터·BGM 재생기·갤러리 아이콘: 원작 아이콘(사용자 원본의 exe 리소스, 실행 때 읽음) 위에 표식을 그린다. 그림 파일을 저장소에 두지 않는다
export type Badge = 'ex' | 'editor' | 'bgm' | 'gallery';

export interface BadgeArt {
  /** 표식 상자(아이콘 픽셀): 오른쪽 아래, line은 검은 테두리 두께(없으면 0), fill은 상자 바탕색 */
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly line: number; readonly fill: string };
  /** size × size, 칠하지 않는 픽셀은 null */
  readonly pixels: readonly (string | null)[];
}

const BLACK = '#000000';
const WHITE = '#ffffff';
// 픽셀 글자 "EX": 큰 것(32px 아이콘)은 두 줄 굵기, 작은 것(16px)은 한 줄
const EX_BIG = ['#####.##..##', '#####.##..##', '##.....####.', '####....##..', '####....##..', '##.....####.', '#####.##..##', '#####.##..##'];
const EX_SMALL = ['###.#.#', '#...#.#', '##...#.', '#...#.#', '###.#.#'];
// 이은 8분음표(BGM 재생기)
const NOTE_BIG = ['..########', '..########', '..##....##', '..##....##', '..##....##', '..##....##', '.###...###', '####..####', '####..####', '.##....##.'];
const NOTE_SMALL = ['.#####', '.#...#', '.#...#', '.#...#', '##..##', '##..##'];
// 액자 속 해와 산(갤러리)
const FRAME_BIG = ['##########', '#........#', '#.....##.#', '#.....##.#', '#...#....#', '#..###.#.#', '#.########', '##########'];
const FRAME_SMALL = ['######', '#...##', '#.#..#', '######'];
// 16px 아이콘의 연필(8픽셀 상자에는 그려 고른 연필이 넘친다): # 테두리, p 지우개, y 몸통, w 깎은 나무, L 심
const PENCIL_SMALL = ['....#.', '...#p#', '..#y#.', '.#y#..', '#w#...', 'L#....'];
const PENCIL_COLORS: Readonly<Record<string, string>> = { '#': '#000000', p: '#f08aa0', y: '#ffd020', w: '#f0c890', L: '#202020' };

/** 표식 그림을 픽셀마다 정한다(번지지 않게). 글자·연필은 상자 안(테두리 안쪽) 가운데 */
export function badgeArt(kind: Badge, size: number): BadgeArt {
  const pixels: (string | null)[] = new Array(size * size).fill(null);
  const put = (x: number, y: number, c: string) => {
    if (x >= 0 && y >= 0 && x < size && y < size) pixels[y * size + x] = c;
  };
  const glyph = (rows: readonly string[], scale: number) => ({ w: rows[0].length * scale, h: rows.length * scale, at: (x: number, y: number) => rows[Math.floor(y / scale)][Math.floor(x / scale)] === '#' });
  const scale = Math.max(1, Math.floor(size / 32));
  let content: { readonly w: number; readonly h: number; readonly at: (x: number, y: number) => string | null };
  let box: BadgeArt['box'];
  if (kind === 'ex') {
    const g = size >= 32 ? glyph(EX_BIG, scale) : glyph(EX_SMALL, 1);
    const [mx, my] = size >= 32 ? [3 * scale, 2 * scale] : [1, 1];
    box = { x: size - g.w - 2 * mx, y: size - g.h - 2 * my, w: g.w + 2 * mx, h: g.h + 2 * my, line: 0, fill: '#c00000' };
    content = { w: g.w, h: g.h, at: (x, y) => (g.at(x, y) ? WHITE : null) };
  } else {
    // 검은 테두리 상자 안에 연필(파랑)·음표(초록)·액자(보라): 금빛 원작 아이콘 위에서도 보이게
    const inner = size >= 32 ? 16 * scale : 8;
    box = { x: size - inner - 2, y: size - inner - 2, w: inner + 2, h: inner + 2, line: 1, fill: kind === 'editor' ? '#1856c8' : kind === 'bgm' ? '#007030' : '#7030a0' };
    const [big, small] = kind === 'bgm' ? [NOTE_BIG, NOTE_SMALL] : [FRAME_BIG, FRAME_SMALL];
    const mark = size >= 32 ? glyph(big, scale) : glyph(small, 1);
    if (kind !== 'editor') content = { w: mark.w, h: mark.h, at: (x, y) => (mark.at(x, y) ? WHITE : null) };
    else content = size >= 32 ? pencil(inner) : { w: 6, h: 6, at: (x, y) => PENCIL_COLORS[PENCIL_SMALL[y][x]] ?? null };
  }
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) put(x, y, x < box.x + box.line || y < box.y + box.line || x >= box.x + box.w - box.line || y >= box.y + box.h - box.line ? BLACK : box.fill);
  const ox = box.x + box.line + Math.floor((box.w - 2 * box.line - content.w) / 2);
  const oy = box.y + box.line + Math.floor((box.h - 2 * box.line - content.h) / 2);
  for (let y = 0; y < content.h; y++) {
    for (let x = 0; x < content.w; x++) {
      const c = content.at(x, y);
      if (c) put(ox + x, oy + y, c);
    }
  }
  return { box, pixels };
}

/** 연필(inner 픽셀 상자 안에 들어갈 크기): 축은 오른쪽 위 지우개 끝 → 왼쪽 아래 심 끝, 16칸 좌표에서 정하고 실제 픽셀마다 고른 뒤 그린 픽셀의 경계로 오린다 */
function pencil(inner: number): { readonly w: number; readonly h: number; readonly at: (x: number, y: number) => string | null } {
  const k = inner / 16;
  const [ax, ay, bx, by] = [12.5, 3.5, 3.5, 12.5];
  const length = Math.hypot(bx - ax, by - ay);
  const line = 1 / k; // 테두리는 실제 1픽셀
  const cells: [number, number, string][] = [];
  for (let y = -4; y < inner + 4; y++) {
    for (let x = -4; x < inner + 4; x++) {
      const [px, py] = [(x + 0.5) / k - ax, (y + 0.5) / k - ay];
      const t = (px * (bx - ax) + py * (by - ay)) / length; // 지우개 끝에서 축을 따라
      const v = Math.abs(px * (by - ay) - py * (bx - ax)) / length; // 축에서 떨어진 거리
      const half = t < length - 4 ? 1.75 : (1.75 * (length - t)) / 4; // 마지막 4칸은 깎은 끝
      if (t < -line || t > length + 0.5 || v > half + line) continue;
      cells.push([x, y, v > half || t < 0 ? BLACK : t < 2.5 ? '#f08aa0' : t < 3.5 ? '#c8c8c8' : t < length - 4 ? '#ffd020' : t < length - 1.5 ? '#f0c890' : '#202020']);
    }
  }
  const l = Math.min(...cells.map((c) => c[0]));
  const t = Math.min(...cells.map((c) => c[1]));
  const w = Math.max(...cells.map((c) => c[0])) - l + 1;
  const h = Math.max(...cells.map((c) => c[1])) - t + 1;
  const grid: (string | null)[] = new Array(w * h).fill(null);
  for (const [x, y, c] of cells) grid[(y - t) * w + x - l] = c;
  return { w, h, at: (x, y) => grid[y * w + x] };
}

export async function badgedIcon(icon: string, kind: Badge): Promise<string> {
  const img = new Image();
  img.src = icon;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0);
  badgeArt(kind, img.width).pixels.forEach((p, i) => {
    if (!p) return;
    g.fillStyle = p;
    g.fillRect(i % img.width, Math.floor(i / img.width), 1, 1);
  });
  return c.toDataURL();
}
