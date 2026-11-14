// 내 맵(확장판): 원작 맵 하나를 테마(배경·팔레트·부품 집합·나머지 구조체)로 빌리고 격자·마스터 자리·마정석 소유·이름·시각·밝기를 바꾼 맵.
// 파일(.vm2map)과 공유 링크(#map=)에는 원작 맵 번호와 부품 번호만 들어간다. 받은 것은 모두 검사한다(설계 2026-11-11 §4).
import { partByte } from '../engine/rules/terrain.ts';
import type { GameMap, MapHeader } from '../formats/mapData.ts';
import { MAP_COUNT, PART_COUNT, PART_SIZE } from '../formats/mapData.ts';
import type { TerrainTables } from '../formats/terrainTable.ts';
import { TERRAIN_KINDS } from '../formats/terrainTable.ts';
import { cp949 } from '../i18n/hangul.ts';

export type Light = 'auto' | 0 | 1 | 2;
export interface MasterStart {
  readonly x: number;
  readonly y: number;
  readonly direction: number;
}
export interface StoneOwner {
  readonly x: number;
  readonly y: number;
  readonly owner: 1 | 2;
}
export interface CustomMap {
  readonly base: number;
  readonly name: string;
  /** 1,024칸(행 우선)의 부품 번호 */
  readonly grid: Uint16Array;
  readonly masters: readonly [MasterStart, MasterStart];
  readonly stones: readonly StoneOwner[];
  readonly startMinute: number;
  readonly light: Light;
  /** 확장판 월드 창(768 × 512)에서 이 맵의 점. 없으면 바탕 맵의 원작 점 */
  readonly point?: WorldPoint;
}
export interface WorldPoint {
  readonly x: number;
  readonly y: number;
}
/** 지도 위 자리 범위: 점 그림(24 × 24, 가운데 기준)이 지도 768 × 512 안에 다 들어간다 */
export const POINT_MIN = 12;
export const POINT_MAX = { x: 768 - 13, y: 512 - 13 } as const;

/** 받은 파일·링크가 맞지 않는다. 메시지는 사용자에게 그대로 보인다 */
export class MapFileError extends Error {}

const KIND = 'vm2-map';
const VERSION = 1;
const CELLS = 32 * 32;
const NAME_BYTES = 24; // 구조체 +0x00, 끝 0 포함
const LIGHT_CHANGES = 0x34;
const FIXED_LIGHT = 0x38;
const START_MINUTE = 0x3c;
const MASTERS = 0x5c; // 진영마다 x, y, 방향(i32 셋)
const STONES = 0x2c8; // (x, y, 소유) i32 셋, −1로 끝
const MAX_STONES = Math.floor((0x8c8 - STONES - 4) / 12);
const STONE_FLAG = 0x80; // 부품 +0x63
const MASTER_MOVE_TYPE = 1;
const LINK = '#map=';
const MAX_LINK = 64 * 1024;
const MAX_INFLATED = 64 * 1024;

const decoder = new TextDecoder('euc-kr');
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** 원작 맵 그대로의 내 맵. 마정석이 아닌 칸의 소유 기록(맵 15·20·42)은 게임이 쓰지 않아(0x401019) 뺀다 */
export function customFromMap(map: GameMap): CustomMap {
  const s = map.struct;
  const v = view(s);
  const stones: StoneOwner[] = [];
  for (let at = STONES; v.getInt32(at, true) !== -1; at += 12) {
    const t = { x: v.getInt32(at, true), y: v.getInt32(at + 4, true), owner: v.getInt32(at + 8, true) as 1 | 2 };
    if (map.parts[map.grid[t.y * 32 + t.x] * PART_SIZE + 0x63] & STONE_FLAG) stones.push(t);
  }
  const master = (side: number): MasterStart => ({ x: v.getInt32(MASTERS + side * 12, true), y: v.getInt32(MASTERS + side * 12 + 4, true), direction: v.getInt32(MASTERS + side * 12 + 8, true) });
  return {
    base: map.index,
    name: decoder.decode(s.subarray(0, s.indexOf(0))),
    grid: map.grid.slice(),
    masters: [master(0), master(1)],
    stones,
    startMinute: v.getInt32(START_MINUTE, true),
    light: v.getInt32(LIGHT_CHANGES, true) !== 0 ? 'auto' : (v.getInt32(FIXED_LIGHT, true) as 0 | 1 | 2),
  };
}

/** 바탕 맵의 구조체 사본에 내 맵을 덮은 GameMap. index는 바탕 맵 번호(그림·맵 글을 읽는 곳이 쓴다) */
export function toGameMap(base: GameMap, m: CustomMap): GameMap {
  if (m.stones.length > MAX_STONES) throw new RangeError(`마정석이 너무 많습니다: ${m.stones.length}`);
  const struct = base.struct.slice();
  const v = view(struct);
  const name = cp949(m.name);
  if (name !== base.header.name) {
    struct.fill(0, 0, NAME_BYTES);
    struct.set(Uint8Array.from(name.slice(0, NAME_BYTES - 1), (c) => c.charCodeAt(0)), 0);
  }
  if (m.light === 'auto') {
    if (v.getInt32(LIGHT_CHANGES, true) === 0) v.setInt32(LIGHT_CHANGES, 1, true);
  } else {
    v.setInt32(LIGHT_CHANGES, 0, true);
    v.setInt32(FIXED_LIGHT, m.light, true);
  }
  v.setInt32(START_MINUTE, m.startMinute, true);
  m.masters.forEach((p, side) => [p.x, p.y, p.direction].forEach((n, k) => v.setInt32(MASTERS + side * 12 + k * 4, n, true)));
  m.stones.forEach((t, k) => [t.x, t.y, t.owner].forEach((n, j) => v.setInt32(STONES + k * 12 + j * 4, n, true)));
  v.setInt32(STONES + m.stones.length * 12, -1, true);
  const header: MapHeader = {
    ...base.header,
    name: String.fromCharCode(...struct.subarray(0, struct.indexOf(0))),
    lightChanges: v.getInt32(LIGHT_CHANGES, true) !== 0,
    fixedLight: v.getInt32(FIXED_LIGHT, true) as MapHeader['fixedLight'],
  };
  return { index: base.index, struct, header, parts: base.parts, grid: Uint16Array.from(m.grid) };
}

const gridText = (grid: Uint16Array) => {
  const b = new Uint8Array(CELLS * 2);
  for (let i = 0; i < CELLS; i++) view(b).setUint16(i * 2, grid[i], true);
  return btoa(String.fromCharCode(...b));
};

/** 파일(.vm2map) JSON */
export function encodeMap(m: CustomMap): string {
  return JSON.stringify({
    kind: KIND,
    version: VERSION,
    base: m.base,
    name: m.name,
    grid: gridText(m.grid),
    masters: m.masters.map((p) => [p.x, p.y, p.direction]),
    stones: m.stones.map((t) => [t.x, t.y, t.owner]),
    startMinute: m.startMinute,
    light: m.light,
    ...(m.point ? { point: [m.point.x, m.point.y] } : {}),
  });
}

const isInt = (n: unknown, lo: number, hi: number): n is number => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
const triple = (a: unknown): a is [unknown, unknown, unknown] => Array.isArray(a) && a.length === 3;

/** 파일 JSON을 읽는다. 맞지 않으면 까닭을 담은 MapFileError */
export function decodeMap(text: string, baseOf: (index: number) => GameMap): CustomMap {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new MapFileError('맵 파일 형식(JSON)이 아닙니다.');
  }
  if (!o || typeof o !== 'object' || o.kind !== KIND) throw new MapFileError('맵 파일이 아닙니다.');
  if (o.version !== VERSION) throw new MapFileError(`지원하지 않는 맵 파일 판입니다(${String(o.version)}).`);
  if (!isInt(o.base, 0, MAP_COUNT - 1)) throw new MapFileError('바탕 맵 번호가 잘못되었습니다.');
  if (typeof o.name !== 'string' || o.name.includes('\0')) throw new MapFileError('맵 이름이 잘못되었습니다.');
  const name = cp949(o.name);
  if (decoder.decode(Uint8Array.from(name, (c) => c.charCodeAt(0))) !== o.name) throw new MapFileError('맵 이름에 쓸 수 없는 글자가 있습니다.');
  if (name.length > NAME_BYTES - 1) throw new MapFileError(`맵 이름이 너무 깁니다(${NAME_BYTES - 1}바이트까지).`);
  if (typeof o.grid !== 'string') throw new MapFileError('격자 자료가 없습니다.');
  let raw: string;
  try {
    raw = atob(o.grid);
  } catch {
    throw new MapFileError('격자 자료가 망가졌습니다.');
  }
  if (raw.length !== CELLS * 2) throw new MapFileError('격자 칸 수가 1,024가 아닙니다.');
  const grid = Uint16Array.from({ length: CELLS }, (_, i) => raw.charCodeAt(i * 2) | (raw.charCodeAt(i * 2 + 1) << 8));
  if (grid.some((p) => p >= PART_COUNT)) throw new MapFileError(`부품 번호가 범위(0~${PART_COUNT - 1}) 밖입니다.`);
  if (!Array.isArray(o.masters) || o.masters.length !== 2) throw new MapFileError('마스터 자리가 없습니다.');
  const masters = o.masters.map((p) => {
    if (!triple(p) || !isInt(p[0], 0, 31) || !isInt(p[1], 0, 31) || !isInt(p[2], 0, 5)) throw new MapFileError('마스터 자리가 잘못되었습니다.');
    return { x: p[0], y: p[1], direction: p[2] };
  }) as unknown as [MasterStart, MasterStart];
  if (!Array.isArray(o.stones) || o.stones.length > MAX_STONES) throw new MapFileError('마정석 정보가 잘못되었습니다.');
  const parts = baseOf(o.base).parts;
  const seen = new Set<number>();
  const stones = o.stones.map((t): StoneOwner => {
    if (!triple(t) || !isInt(t[0], 0, 31) || !isInt(t[1], 0, 31) || !isInt(t[2], 1, 2)) throw new MapFileError('마정석 정보가 잘못되었습니다.');
    const c = t[1] * 32 + t[0];
    if (!(parts[grid[c] * PART_SIZE + 0x63] & STONE_FLAG)) throw new MapFileError('마정석이 아닌 칸에 소유가 적혀 있습니다.');
    if (seen.has(c)) throw new MapFileError('같은 마정석이 두 번 적혀 있습니다.');
    seen.add(c);
    return { x: t[0], y: t[1], owner: t[2] as 1 | 2 };
  });
  if (!isInt(o.startMinute, 0, 1439)) throw new MapFileError('시작 시각이 잘못되었습니다(0~1439분).');
  if (o.light !== 'auto' && !isInt(o.light, 0, 2)) throw new MapFileError('밝기 값이 잘못되었습니다.');
  const p = o.point;
  if (p !== undefined && !(Array.isArray(p) && p.length === 2 && isInt(p[0], POINT_MIN, POINT_MAX.x) && isInt(p[1], POINT_MIN, POINT_MAX.y))) throw new MapFileError('지도 위 자리가 잘못되었습니다.');
  return { base: o.base, name: o.name, grid, masters, stones, startMinute: o.startMinute, light: o.light as Light, ...(p ? { point: { x: p[0] as number, y: p[1] as number } } : {}) };
}

const base64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const reader = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) {
      await reader.cancel();
      throw new MapFileError('링크 자료가 너무 큽니다.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const c of chunks) out.set(c, (at += c.length) - c.length);
  return out;
}

/** 공유 링크: site#map=<base64url(deflate-raw(파일 JSON))> */
export async function mapLink(m: CustomMap, site: string): Promise<string> {
  const packed = await pipe(new TextEncoder().encode(encodeMap(m)), new CompressionStream('deflate-raw'), Infinity);
  return `${site}${LINK}${base64url(packed)}`;
}

/** 주소의 해시(#map=…)에서 맵을 읽는다. 맵 링크가 아니면 null, 망가졌으면 MapFileError */
export async function readMapLink(hash: string, baseOf: (index: number) => GameMap): Promise<CustomMap | null> {
  if (!hash.startsWith(LINK)) return null;
  const payload = hash.slice(LINK.length);
  if (payload.length > MAX_LINK) throw new MapFileError('링크가 너무 깁니다.');
  if (!/^[A-Za-z0-9_-]*$/.test(payload)) throw new MapFileError('링크 자료가 망가졌습니다.');
  let bytes: Uint8Array;
  try {
    const raw = atob(payload.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (payload.length % 4)) % 4));
    bytes = await pipe(Uint8Array.from(raw, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw'), MAX_INFLATED);
  } catch (e) {
    if (e instanceof MapFileError) throw e;
    throw new MapFileError('링크 자료가 망가졌습니다.');
  }
  return decodeMap(new TextDecoder().decode(bytes), baseOf);
}

/** 플레이할 수 있는지: 빈 배열이면 된다(설계 §4.4) */
export function mapProblems(map: GameMap, m: CustomMap, terrain: TerrainTables): string[] {
  const problems: string[] = [];
  const [a, b] = m.masters;
  if (a.x === b.x && a.y === b.y) problems.push('두 마스터가 같은 칸에 있습니다.');
  m.masters.forEach((p, side) => {
    const kind = partByte(map, map.grid[p.y * 32 + p.x], 0x62);
    if (!terrain.stoppable[MASTER_MOVE_TYPE * TERRAIN_KINDS + kind]) problems.push(`진영 ${side + 1} 마스터가 설 수 없는 칸에 있습니다.`);
  });
  return problems;
}
