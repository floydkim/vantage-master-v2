// 내 맵 목록(브라우저 저장소 vmv2.maps, JSON 배열). 맵 하나는 파일 JSON(encodeMap)을 그대로 둔다(약 3KB).
import { type CustomMap, encodeMap } from './customMap.ts';

export interface StoredMap {
  readonly id: string;
  readonly name: string;
  readonly updated: number;
  /** encodeMap 결과 */
  readonly text: string;
}

const KEY = 'vmv2.maps';

const isStored = (v: unknown): v is StoredMap => {
  const m = v as StoredMap | null;
  return !!m && typeof m.id === 'string' && typeof m.name === 'string' && typeof m.updated === 'number' && typeof m.text === 'string';
};

/** 최근 고친 것부터. 저장소가 없거나 목록이 깨졌으면 빈 목록 */
export function listMaps(storage?: Storage): StoredMap[] {
  try {
    const v = JSON.parse((storage ?? localStorage).getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) && v.every(isStored) ? [...v].sort((a, b) => b.updated - a.updated) : [];
  } catch {
    return [];
  }
}

/** id가 있으면 덮어쓰고 없으면 새로 만든다. 저장하지 못하면(가득 참·막힘) null이고 목록은 그대로 */
export function saveMap(m: CustomMap, id?: string, storage?: Storage, now = Date.now()): string | null {
  const key = id ?? crypto.randomUUID();
  const entry: StoredMap = { id: key, name: m.name, updated: now, text: encodeMap(m) };
  try {
    const s = storage ?? localStorage; // 사이트 자료가 막히면 여기서 던진다
    s.setItem(KEY, JSON.stringify([entry, ...listMaps(s).filter((m) => m.id !== key)]));
    return key;
  } catch {
    return null;
  }
}

export function deleteMap(id: string, storage?: Storage): void {
  try {
    const s = storage ?? localStorage;
    s.setItem(KEY, JSON.stringify(listMaps(s).filter((m) => m.id !== id)));
  } catch {
    // 저장소를 못 쓰면 지우지 못한다
  }
}
