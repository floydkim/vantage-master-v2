import { expect, it } from 'vitest';
import { customFromMap, encodeMap } from '../../src/extended/customMap.ts';
import { deleteMap, listMaps, saveMap } from '../../src/extended/mapStore.ts';
import { loadMap } from '../../src/formats/mapData.ts';
import { exe, read } from '../ui/screenCases.ts';

/** Map 기반 가짜 저장소. full이면 setItem이 던진다(가득 참) */
function fakeStorage(full = false): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => {
      if (full) throw new DOMException('quota', 'QuotaExceededError');
      m.set(k, String(v));
    },
  };
}

const a = customFromMap(loadMap(exe, read, 3));
const b = { ...customFromMap(loadMap(exe, read, 5)), name: '둘째' };

it('저장·덮어쓰기·지우기·최근 순 목록', () => {
  const s = fakeStorage();
  const id1 = saveMap(a, undefined, s, 1000)!;
  const id2 = saveMap(b, undefined, s, 2000)!;
  expect(listMaps(s).map((m) => m.id)).toEqual([id2, id1]);
  expect(listMaps(s)[1]).toEqual({ id: id1, name: a.name, updated: 1000, text: encodeMap(a) });
  expect(saveMap({ ...a, name: '고침' }, id1, s, 3000)).toBe(id1);
  expect(listMaps(s).map((m) => [m.id, m.name])).toEqual([[id1, '고침'], [id2, '둘째']]);
  deleteMap(id2, s);
  expect(listMaps(s).map((m) => m.id)).toEqual([id1]);
  expect(JSON.parse(s.getItem('vmv2.maps')!)).toHaveLength(1);
});

it('목록이 깨졌거나 꼴이 틀리면 빈 목록(던지지 않음)', () => {
  for (const v of ['not json', '{}', '3', '[{"id":1}]', '[null]']) {
    const s = fakeStorage();
    s.setItem('vmv2.maps', v);
    expect(listMaps(s), v).toEqual([]);
  }
});

it('setItem이 던지면(가득 참) null이고 기존 목록은 그대로', () => {
  const s = fakeStorage();
  const id = saveMap(a, undefined, s, 1)!;
  const before = s.getItem('vmv2.maps');
  const full = { ...s, setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); } } as Storage;
  expect(saveMap(b, undefined, full, 2)).toBeNull();
  expect(s.getItem('vmv2.maps')).toBe(before);
  expect(listMaps(s).map((m) => m.id)).toEqual([id]);
});

it('브라우저 저장소를 열 수 없으면(사이트 자료 막힘) 빈 목록·null이고 던지지 않는다', () => {
  // 시험 환경(Node)에는 localStorage가 없어 읽으면 던진다: 막힌 브라우저와 같다
  expect(() => localStorage).toThrow();
  expect(listMaps()).toEqual([]);
  expect(saveMap(a)).toBeNull();
  expect(() => deleteMap('x')).not.toThrow();
});
