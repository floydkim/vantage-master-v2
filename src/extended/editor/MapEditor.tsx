// 맵 에디터(VM2 맵 에디터, 설계 §6): 원작 맵을 테마로 고른 내 맵을 원작 전장 그림 위에서 칠한다.
// 저장은 브라우저(내 맵 목록), 나누기는 파일(.vm2map)과 링크. 시험 플레이는 확장판 준비 화면으로 넘긴다
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Cell } from '../../engine/command.ts';
import type { GameMap } from '../../formats/mapData.ts';
import { loadMap, MAP_COUNT, PART_SIZE } from '../../formats/mapData.ts';
import type { MenuItem } from '../../formats/menus.ts';
import { BLOCKED, MOVE_TYPES, readTerrainTables, TERRAIN_KINDS } from '../../formats/terrainTable.ts';
import { cp949, htmlText } from '../../i18n/hangul.ts';
import type { Original } from '../../ui/battle/original.ts';
import { FIELD_H, FIELD_W } from '../../ui/battle/raster.ts';
import { backgroundChips } from '../../ui/battle/sheet.ts';
import { dibColors, worldPalette } from '../../ui/battle/palette.ts';
import { toRgba } from '../../ui/battle/screen.ts';
import { ScreenLayer } from '../../ui/frame/Desktop.tsx';
import { DialogBox } from '../../ui/frame/DialogBox.tsx';
import { centerDialog, dialogLayout } from '../../ui/frame/dialogLayout.ts';
import { type MenuFlags, WIN98 } from '../../ui/frame/frame.ts';
import { FrameWindow } from '../../ui/frame/FrameWindow.tsx';
import type { Size } from '../../ui/frame/layout.ts';
import { IDNO, IDOK, IDYES, messageBox } from '../../ui/frame/messageBox.ts';
import { loadWorldArt, readWorldPoints, WORLD_H, WORLD_W, worldImage } from '../../ui/world/worldArt.ts';
import { type CustomMap, decodeMap, encodeMap, type Light, MapFileError, mapLink, mapProblems, POINT_MAX, POINT_MIN, toGameMap, type WorldPoint } from '../customMap.ts';
import { shelfMaps } from '../lobby.ts';
import { deleteMap, listMaps, type StoredMap, saveMap } from '../mapStore.ts';
import { drawPicture, mapPicture, THUMB_H, THUMB_W, thumbOrigin, THUMBS_PER_SHEET, thumbSheet } from '../picture.ts';
import { type Edit, heightChains, newMap, paletteParts, redo, replaceMap, startEdit, stroke, type Tool, undo, usedParts } from './editModel.ts';
import { Field, MAX_ZOOM, MIN_ZOOM } from './Field.tsx';
import './editor.css';

export const EDITOR_TITLE = 'VM2 맵 에디터';
const C = { QUIT: 1, NEW: 10, OPEN: 11, SAVE: 12, SAVE_AS: 13, EXPORT: 14, IMPORT: 15, LINK: 16, PROPS: 20, TEST: 21 } as const;
const MENU: readonly MenuItem[] = [
  {
    id: 0,
    text: '파일',
    flags: 0,
    items: [
      { id: C.NEW, text: '새 맵…', flags: 0 },
      { id: C.OPEN, text: '열기…', flags: 0 },
      { id: C.SAVE, text: '저장', flags: 0 },
      { id: C.SAVE_AS, text: '다른 이름으로 저장…', flags: 0 },
      { id: C.EXPORT, text: '파일로 내보내기', flags: 0 },
      { id: C.IMPORT, text: '파일 가져오기…', flags: 0 },
      { id: C.LINK, text: '공유 링크 복사', flags: 0 },
      { id: C.QUIT, text: '끝내기', flags: 0 },
    ],
  },
  { id: 0, text: '맵', flags: 0, items: [{ id: C.PROPS, text: '속성…', flags: 0 }, { id: C.TEST, text: '시험 플레이', flags: 0 }] },
];
const TERRAIN_NAMES = 0x45f210; // 지형 종류 17개(원작 상태 창과 같은 표)
const MOVE_TYPE_NAMES = 0x45f254; // 이동 타입 5개(상태 창)
const DEFENSE = 0x45f268; // 지형 종류별 i32, 상태 창은 100 − 이 값을 방어로 보인다
const TOOL_TIPS: Record<string, string> = {
  칠하기: '고른 부품으로 칸을 칠합니다. 끌면 지나간 칸을 이어서 칠합니다.',
  스포이드: '누른 칸의 부품을 집어 칠할 부품으로 고릅니다.',
  '높이 올리기': '칸의 모양은 두고 높이만 한 단 올립니다. 끌면 지나간 칸마다 한 번씩. 같은 모양의 더 높은 부품이 없으면 그대로입니다.',
  '높이 내리기': '칸의 모양은 두고 높이만 한 단 내립니다. 끌면 지나간 칸마다 한 번씩. 같은 모양의 더 낮은 부품이 없으면 그대로입니다.',
  '진영 1 마스터': '진영 1 마스터가 시작할 칸을 정합니다. 그 칸을 다시 누르면 방향을 돌립니다.',
  '진영 2 마스터': '진영 2 마스터가 시작할 칸을 정합니다. 그 칸을 다시 누르면 방향을 돌립니다.',
  '마정석 소유': '마정석을 누를 때마다 소유가 없음 → 진영 1 → 진영 2 → 없음으로 바뀝니다.',
  되돌리기: '마지막 편집을 되돌립니다(Ctrl+Z).',
  다시: '되돌린 편집을 다시 합니다(Ctrl+Y).',
};
const ZOOM_TIP = '맵 그림의 배율. 막대, 트랙패드 핀치, Ctrl+휠, 두 손가락으로 바꿉니다. 맞춤은 영역에 꼭 맞춥니다.';
const sameTool = (a: Tool, b: Tool) => a.kind === b.kind && (a as { side?: number }).side === (b as { side?: number }).side && (a as { step?: number }).step === (b as { step?: number }).step;
const LIGHTS: readonly [Light, string][] = [['auto', '시각에 따라'], [0, '늘 흐림'], [1, '늘 밝음'], [2, '늘 어두움']];
const DISCARD = '저장하지 않은 변경이 있습니다. 버릴까요?';
const NAME_BYTES = 23;

type Dialog = 'new' | 'open' | 'props' | 'link' | 'saveAs' | null;
/** 메시지 상자(원작 MessageBox 틀): yes가 있으면 예·아니요, 없으면 확인만 */
interface Ask {
  readonly text: string;
  readonly yes?: () => void;
}
interface Doc {
  readonly edit: Edit;
  /** 내 맵 목록의 id(아직 저장 안 했으면 null) */
  readonly id: string | null;
}

const nameProblem = (name: string) => {
  const bytes = cp949(name);
  if (new TextDecoder('euc-kr').decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0))) !== name) return '맵 이름에 쓸 수 없는 글자가 있습니다.';
  return bytes.length > NAME_BYTES ? `맵 이름이 너무 깁니다(${NAME_BYTES}바이트까지).` : null;
};

export function MapEditor({
  original,
  icon,
  screen,
  onTestPlay,
  onClose,
}: {
  readonly original: Original;
  readonly icon: string;
  readonly screen: Size;
  /** 확장판 준비 화면을 이 맵으로 연다 */
  readonly onTestPlay: (m: CustomMap) => void;
  readonly onClose: () => void;
}) {
  const { exe, read } = original;
  const baseOf = (i: number) => loadMap(exe, read, i);
  const terrain = useMemo(() => readTerrainTables(exe), [exe]);
  const terrainNames = useMemo(() => {
    const v = new DataView(exe.read(TERRAIN_NAMES, 17 * 4).buffer);
    return Array.from({ length: 17 }, (_, i) => htmlText(exe.cString(v.getUint32(i * 4, true))));
  }, [exe]);
  /** 부품 설명(원작 상태 창과 같은 값에 이동 타입별 비용): 이름 · 높이 · 방어 · 깊이 · 이동 */
  const partInfo = useMemo(() => {
    const moves = new DataView(exe.read(MOVE_TYPE_NAMES, MOVE_TYPES * 4).buffer);
    const moveNames = Array.from({ length: MOVE_TYPES }, (_, i) => htmlText(exe.cString(moves.getUint32(i * 4, true))).trim());
    const d = new DataView(exe.read(DEFENSE, TERRAIN_KINDS * 4).buffer);
    /** heights가 있으면 높이 대신 사슬의 높이 범위 */
    return (b: GameMap, part: number, heights?: readonly [number, number]) => {
      const kind = b.parts[part * PART_SIZE + 0x62];
      const depth = kind === 7 || kind === 13 ? 1 : kind === 8 || kind === 14 ? 2 : kind === 9 || kind === 15 ? 3 : 0; // 상태 창 0x40bd52
      const costs = moveNames.map((n, t) => {
        const c = terrain.costs[t * TERRAIN_KINDS + kind];
        return `${n} ${c === BLOCKED ? '×' : c}`;
      });
      return [`부품 ${part}`, terrainNames[kind] ?? String(kind), heights ? `높이 ${heights[0]}~${heights[1]}` : `높이 ${b.parts[part * PART_SIZE + 0x61]}`, `방어 ${100 - d.getInt32(kind * 4, true)}%`, ...(depth ? [`깊이 ${depth}`] : []), `이동 ${costs.join(', ')}`].join(' · ');
    };
  }, [exe, terrain, terrainNames]);
  const mapNames = useMemo(() => Array.from({ length: MAP_COUNT }, (_, i) => htmlText(loadMap(exe, read, i).header.name).trim()), [exe, read]);
  const [doc, setDoc] = useState<Doc | null>(null);
  const docRef = useRef(doc); // 빠른 끌기에서도 마지막 상태에 칠한다(렌더를 기다리지 않음)
  docRef.current = doc;
  const [dialog, setDialog] = useState<Dialog>('new');
  const [tool, setTool] = useState<Tool>({ kind: 'paint', part: 0 });
  const lastPart = useRef(0); // 다른 도구를 쓰다 칠하기로 돌아오면 마지막에 고른 부품
  if (tool.kind === 'paint') lastPart.current = tool.part;
  const [hover, setHover] = useState<Cell | null>(null);
  const [zoom, setZoom] = useState<number | null>(null); // null: 영역에 맞춤
  const [fit, setFit] = useState(0.5);
  const shownZoom = zoom ?? fit;
  const [tip, setTip] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null); // 상태 표시줄 알림
  const [ask, setAsk] = useState<Ask | null>(null);
  const layer = useContext(ScreenLayer);
  const [link, setLink] = useState('');
  const [saved, setSaved] = useState(() => listMaps());
  const file = useRef<HTMLInputElement>(null);
  const base: GameMap | null = useMemo(() => (doc ? baseOf(doc.edit.map.base) : null), [doc?.edit.map.base, exe, read]);
  const gameMap = useMemo(() => (doc && base ? toGameMap(base, doc.edit.map) : null), [doc, base]);
  const problems = useMemo(() => (doc && gameMap ? mapProblems(gameMap, doc.edit.map, terrain) : []), [doc, gameMap, terrain]);
  const picture = useMemo(() => (gameMap ? mapPicture(original, gameMap) : null), [gameMap, exe, read]);
  // 팔레트: 바탕 맵 부품 표에서 칠할 수 있는 부품을 높이 사슬(모양 하나)로 묶는다. 견본은 사슬의 가장 낮은 부품
  const chains = useMemo(() => (base ? heightChains(base, paletteParts(base, backgroundChips(read, base))) : []), [base, exe, read]);
  const thumbs = useMemo(() => (base ? partThumbs(original, base, chains.map((c) => c[0])) : new Map<number, string>()), [base, chains]);
  const heightOf = (p: number) => base?.parts[p * PART_SIZE + 0x61] ?? 0;
  const chain = chains.find((c) => c.includes(lastPart.current)) ?? null;
  const dirty = doc?.edit.dirty ?? false;

  // 개발 빌드에서만 편집 상태를 내보인다(브라우저 확인용, __vmv2Battle과 같은 방식)
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __vmv2Editor?: unknown }).__vmv2Editor = { grid: doc ? Array.from(doc.edit.map.grid) : null, masters: doc?.edit.map.masters ?? null, zoom: shownZoom };
  }, [doc, shownZoom]);
  // 새로 고침·탭 닫기 전에도 묻는다
  const leaving = useRef(false); // 끝내기에서 버리기로 답했다: 페이지를 다시 열 때 또 묻지 않는다
  useEffect(() => {
    if (!dirty) return;
    const stop = (e: BeforeUnloadEvent) => !leaving.current && e.preventDefault();
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [dirty]);
  // Ctrl(⌘)+Z 되돌리기, Ctrl+Y·Ctrl+Shift+Z 다시
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || dialog || ask || (e.target as HTMLElement | null)?.closest?.('input, textarea')) return;
      const k = e.key.toLowerCase();
      if (k !== 'z' && k !== 'y') return;
      e.preventDefault();
      setDoc((d) => d && { ...d, edit: k === 'y' || e.shiftKey ? redo(d.edit) : undo(d.edit) });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [dialog, ask]);

  /** 단추에 올리거나 고르면 설명을 상태줄에 바로 보인다(브라우저 풍선 도움말은 늦게 떠서) */
  const tipOf = (text: string | undefined) => ({
    title: text,
    onPointerEnter: () => setTip(text ?? null),
    onPointerLeave: () => setTip(null),
    onFocus: () => setTip(text ?? null),
    onBlur: () => setTip(null),
  });
  /** 저장하지 않은 변경이 있으면 버릴지 묻고 나서 */
  const guard = (then: () => void) => (dirty ? setAsk({ text: DISCARD, yes: then }) : then());
  const close = () =>
    guard(() => {
      leaving.current = true;
      onClose();
    });
  const open = (m: CustomMap, id: string | null, isDirty = false) => {
    setDoc({ edit: { ...startEdit(m), dirty: isDirty }, id });
    const b = baseOf(m.base);
    setTool({ kind: 'paint', part: usedParts(b)[0] ?? 0 });
    setDialog(null);
  };
  /** 저장했으면 true. asName이 있으면 그 이름으로 새로 저장(다른 이름으로 저장) */
  const store = (asName?: string): boolean => {
    if (!doc) return false;
    const m = asName === undefined ? doc.edit.map : { ...doc.edit.map, name: asName };
    const id = saveMap(m, asName === undefined ? (doc.id ?? undefined) : undefined);
    if (!id) {
      setAsk({ text: '브라우저 저장소에 저장하지 못했습니다.\n파일로 내보내기를 쓰세요.' });
      return false;
    }
    setDoc({ edit: { ...doc.edit, map: m, dirty: false }, id });
    setSaved(listMaps());
    setMessage('저장했습니다.');
    return true;
  };
  const readyToShare = () => {
    if (!problems.length) return true;
    setAsk({ text: `먼저 고치세요.\n${problems.join('\n')}` });
    return false;
  };
  const command = (id: number) => {
    if (id === C.QUIT) return close();
    if (id === C.NEW) return guard(() => setDialog('new'));
    if (id === C.OPEN) return guard(() => (setSaved(listMaps()), setDialog('open')));
    if (id === C.IMPORT) return guard(() => file.current?.click());
    if (!doc) return;
    if (id === C.SAVE) store();
    else if (id === C.SAVE_AS) setDialog('saveAs');
    else if (id === C.PROPS) setDialog('props');
    else if (id === C.EXPORT) {
      const url = URL.createObjectURL(new Blob([encodeMap(doc.edit.map)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${doc.edit.map.name || 'map'}.vm2map`;
      a.click();
      URL.revokeObjectURL(url);
    } else if (id === C.LINK && readyToShare()) {
      void mapLink(doc.edit.map, location.origin + location.pathname).then((text) => {
        setLink(text);
        navigator.clipboard?.writeText(text).then(
          () => setMessage('공유 링크를 복사했습니다.'),
          () => setDialog('link'), // 복사가 막히면 직접 복사하게 보인다
        ) ?? setDialog('link');
      });
    } else if (id === C.TEST && readyToShare()) {
      const play = doc.edit.map;
      if (dirty) setAsk({ text: '저장하지 않은 변경이 있습니다.\n저장하고 시험 플레이할까요?', yes: () => store() && onTestPlay(play) }); // 저장하지 못하면 남는다(편집을 잃지 않게)
      else onTestPlay(play);
    }
  };
  const needsMap = { enabled: doc !== null, checked: false };
  const flags: Record<number, MenuFlags> = Object.fromEntries([C.SAVE, C.SAVE_AS, C.EXPORT, C.LINK, C.PROPS, C.TEST].map((id) => [id, needsMap]));

  const box = ask && messageBox(EDITOR_TITLE, ask.text, ask.yes ? [{ id: IDYES, text: '예' }, { id: IDNO, text: '아니요' }] : [{ id: IDOK, text: '확인' }]);
  const hoverText = hover && doc && base ? `(${hover.x}, ${hover.y}) ${partInfo(base, doc.edit.map.grid[hover.y * 32 + hover.x])}` : null;
  const tools: readonly [Tool, string][] = [
    [{ kind: 'paint', part: lastPart.current }, '칠하기'],
    [{ kind: 'pick' }, '스포이드'],
    [{ kind: 'height', step: 1 }, '높이 올리기'],
    [{ kind: 'height', step: -1 }, '높이 내리기'],
    [{ kind: 'master', side: 0 }, '진영 1 마스터'],
    [{ kind: 'master', side: 1 }, '진영 2 마스터'],
    [{ kind: 'stone' }, '마정석 소유'],
  ];

  return (
    <>
      <FrameWindow title={`${EDITOR_TITLE}${doc ? ` — ${doc.edit.map.name}${dirty ? ' *' : ''}` : ''}`} icon={icon} menu={MENU} flags={flags} onCommand={command} onClose={close} screen={screen} metrics={WIN98}>
        {() => (
          <div className="ed">
            <input
              ref={file}
              type="file"
              accept=".vm2map,application/json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                void f.text().then((text) => {
                  try {
                    open(decodeMap(text, baseOf), null, true);
                    setMessage(`'${f.name}'을(를) 가져왔습니다. 내 맵에 두려면 저장하세요.`);
                  } catch (err) {
                    setAsk({ text: `가져오지 못했습니다.\n${err instanceof MapFileError ? err.message : String(err)}` });
                  }
                });
              }}
            />
            {doc && base && picture ? (
              <>
                <aside className="ed-tools">
                  <section className="ed-group">
                    <h3>도구</h3>
                    <div className="ed-toolbar" role="toolbar" aria-label="도구">
                      {tools.map(([t, label]) => (
                        <button key={label} type="button" className="ed-tool" aria-pressed={sameTool(tool, t)} onClick={() => setTool(t)} {...tipOf(TOOL_TIPS[label])}>
                          {label}
                        </button>
                      ))}
                      <button type="button" className="ed-tool" disabled={!doc.edit.undo.length} onClick={() => setDoc({ ...doc, edit: undo(doc.edit) })} {...tipOf(TOOL_TIPS.되돌리기)}>
                        되돌리기
                      </button>
                      <button type="button" className="ed-tool" disabled={!doc.edit.redo.length} onClick={() => setDoc({ ...doc, edit: redo(doc.edit) })} {...tipOf(TOOL_TIPS.다시)}>
                        다시
                      </button>
                    </div>
                  </section>
                  <section className="ed-group ed-zoom" {...tipOf(ZOOM_TIP)}>
                    <h3>배율</h3>
                    <div className="row">
                      <span>{Math.round(shownZoom * 100)}%</span>
                      <button type="button" className="ed-tool" aria-pressed={zoom === null} onClick={() => setZoom(null)}>
                        맞춤
                      </button>
                    </div>
                    <input type="range" aria-label="배율" min={MIN_ZOOM * 100} max={MAX_ZOOM * 100} step={5} value={Math.round(shownZoom * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} />
                  </section>
                  <section className="ed-group">
                    <h3>높이</h3>
                    <div className="ed-heights" role="group" aria-label="높이" {...tipOf(chain && chain.length > 1 ? '고른 모양의 높이. 같은 모양의 다른 높이 부품으로 칠합니다.' : '고른 모양은 높이가 하나뿐입니다.')}>
                      {chain && chain.length > 1 ? (
                        chain.map((p) => (
                          <button key={p} type="button" className="ed-tool" aria-pressed={tool.kind === 'paint' && tool.part === p} aria-label={partInfo(base, p)} {...tipOf(partInfo(base, p))} onClick={() => setTool({ kind: 'paint', part: p })}>
                            {heightOf(p)}
                          </button>
                        ))
                      ) : (
                        <span className="none">{chain ? `${heightOf(chain[0])} (하나뿐)` : ''}</span>
                      )}
                    </div>
                  </section>
                  <section className="ed-group ed-parts">
                    <h3>부품</h3>
                    <div className="ed-palette" role="listbox" aria-label="부품">
                      {chains.map((c) => {
                        const label = partInfo(base, c[0], c.length > 1 ? [heightOf(c[0]), heightOf(c[c.length - 1])] : undefined);
                        const thumb = thumbs.get(c[0]);
                        return (
                          <button
                            key={c[0]}
                            type="button"
                            role="option"
                            aria-selected={tool.kind === 'paint' && c.includes(tool.part)}
                            aria-label={label}
                            {...tipOf(label)}
                            style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}
                            // 같은 모양 안에서는 지금 높이에 가장 가까운 부품
                            onClick={() => setTool({ kind: 'paint', part: c.reduce((a, p) => (Math.abs(heightOf(p) - heightOf(lastPart.current)) < Math.abs(heightOf(a) - heightOf(lastPart.current)) ? p : a)) })}
                          >
                            {thumb ? null : c[0]}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                </aside>
                <main className="ed-main">
                  <Field
                    picture={picture}
                    zoom={shownZoom}
                    onZoom={setZoom}
                    onFit={setFit}
                    repeat={tool.kind === 'master'}
                    hover={hover}
                    onHover={(c) => setHover((h) => (h?.x === c?.x && h?.y === c?.y ? h : c))}
                    onUse={(x, y, changed) => {
                      const d = docRef.current;
                      if (!d) return false;
                      const s = stroke(d.edit, base, tool, x, y, changed);
                      if (s.picked !== undefined) {
                        setTool({ kind: 'paint', part: s.picked });
                        return false;
                      }
                      if (s.edit !== d.edit) {
                        const next = { ...d, edit: s.edit };
                        docRef.current = next;
                        setDoc(next);
                      }
                      return s.changed;
                    }}
                  />
                  {problems.length > 0 && (
                    <div className="ed-problems" role="alert">
                      고칠 것: {problems.join(' ')}
                    </div>
                  )}
                </main>
                <footer className="ed-statusbar">
                  <div aria-live="polite">{tip ?? hoverText ?? `바탕: ${mapNames[doc.edit.map.base]}`}</div>
                  <div title={message ?? undefined}>{message ?? ''}</div>
                </footer>
              </>
            ) : (
              <div className="ed-empty">
                <button type="button" className="w98-push ed-big" onClick={() => setDialog('new')}>
                  새 맵…
                </button>
                <button type="button" className="w98-push ed-big" onClick={() => (setSaved(listMaps()), setDialog('open'))}>
                  열기…
                </button>
              </div>
            )}
          </div>
        )}
      </FrameWindow>
      <Covered.Provider value={ask !== null}>
      {dialog === 'new' && <NewMapDialog names={mapNames} onPick={(i) => open(newMap(baseOf(i)), null)} onClose={() => setDialog(null)} />}
      {dialog === 'open' && (
        <OpenDialog
          saved={saved}
          onOpen={(s) => {
            try {
              open(decodeMap(s.text, baseOf), s.id);
            } catch (err) {
              setAsk({ text: `열지 못했습니다.\n${err instanceof MapFileError ? err.message : String(err)}` });
            }
          }}
          onDelete={(s) =>
            setAsk({
              text: `'${s.name || '(이름 없음)'}'을(를) 지울까요?`,
              yes: () => {
                deleteMap(s.id);
                setSaved(listMaps());
              },
            })
          }
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'saveAs' && doc && <SaveAsDialog name={doc.edit.map.name} onSave={(name) => store(name) && setDialog(null)} onClose={() => setDialog(null)} />}
      {dialog === 'props' && doc && (
        <PropsDialog
          original={original}
          map={doc.edit.map}
          docId={doc.id}
          onApply={(m) => {
            setDoc({ ...doc, edit: replaceMap(doc.edit, m) });
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'link' && <LinkDialog link={link} onClose={() => setDialog(null)} />}
      </Covered.Provider>
      {box && (
        <div className="w98-block">
          <DialogBox
            dialog={box}
            at={centerDialog(null, dialogLayout(box, WIN98).outer, layer.size)}
            metrics={WIN98}
            onCommand={(id) => {
              setAsk(null);
              if (id === IDYES) ask?.yes?.();
            }}
          />
        </div>
      )}
    </>
  );
}

/** 부품마다 견본 그림(thumbSheet, 한 장에 THUMBS_PER_SHEET개)에서 오려 낸 견본 data URL */
function partThumbs(original: Original, base: GameMap, parts: readonly number[]): Map<number, string> {
  const field = document.createElement('canvas');
  field.width = FIELD_W;
  field.height = FIELD_H;
  const thumb = document.createElement('canvas');
  thumb.width = THUMB_W;
  thumb.height = THUMB_H;
  const c = thumb.getContext('2d');
  const out = new Map<number, string>();
  for (let from = 0; from < parts.length && c; from += THUMBS_PER_SHEET) {
    const sheet = parts.slice(from, from + THUMBS_PER_SHEET);
    const { picture, at } = thumbSheet(original, base, sheet);
    field.getContext('2d')?.putImageData(new ImageData(drawPicture(picture, null, false), FIELD_W, FIELD_H), 0, 0);
    for (const [k, cell] of at.entries()) {
      const [x, y] = thumbOrigin(picture, cell);
      c.clearRect(0, 0, THUMB_W, THUMB_H);
      c.drawImage(field, x, y, THUMB_W, THUMB_H, 0, 0, THUMB_W, THUMB_H);
      out.set(sheet[k], thumb.toDataURL());
    }
  }
  return out;
}

/** Win98 대화 상자 틀(win98.css의 창·제목줄·단추): 화면 가운데, 뒤를 막는다. Esc는 닫기, Enter는 onOk */
/** 메시지 상자가 폼 대화 상자를 덮고 있는가 */
const Covered = createContext(false);

function EdDialog({ title, width, onClose, onOk, children }: { readonly title: string; readonly width: number; readonly onClose: () => void; readonly onOk?: () => void; readonly children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const covered = useContext(Covered);
  const last = useRef<Element | null>(null); // 메시지 상자가 열릴 때 포커스가 있던 곳(닫히면 그리로 돌아온다)
  useEffect(() => {
    if (covered) {
      last.current = document.activeElement;
      return;
    }
    if (root.current?.contains(document.activeElement)) return;
    const back = last.current instanceof HTMLElement && root.current?.contains(last.current) ? last.current : root.current;
    back?.focus();
  }, [covered]);
  return (
    <div className="ed-modal">
      <div
        ref={root}
        className="w98-window w98-dialog ed-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        style={{ width }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if (e.key === 'Enter' && onOk && !(e.target as HTMLElement).closest('textarea, button')) {
            e.preventDefault();
            onOk();
          }
        }}
      >
        <div className="w98-caption">
          <span className="title">{title}</span>
          <span className="buttons">
            <button type="button" className="w98-button close" aria-label="닫기" onClick={onClose} />
          </span>
        </div>
        <div className="ed-dialog-client">{children}</div>
      </div>
    </div>
  );
}

/** 새 맵: 바탕 맵 목록(두 번 누르면 바로) */
function NewMapDialog({ names, onPick, onClose }: { readonly names: readonly string[]; readonly onPick: (i: number) => void; readonly onClose: () => void }) {
  const [sel, setSel] = useState(0);
  return (
    <EdDialog title="새 맵" width={360} onClose={onClose} onOk={() => onPick(sel)}>
      <p>바탕 맵을 고르세요. 그 맵의 배경·부품을 빌리고 칸·마스터·마정석을 바꿔 새 맵을 만듭니다.</p>
      <div className="w98-list ed-list" role="listbox" aria-label="바탕 맵">
        {names.map((n, i) => (
          <div key={i} role="option" aria-selected={sel === i} className={sel === i ? 'selected' : undefined} onClick={() => setSel(i)} onDoubleClick={() => onPick(i)}>
            <span>{String(i + 1).padStart(2, '\u2007')}</span>
            {n}
          </div>
        ))}
      </div>
      <div className="ed-buttons">
        <button type="button" className="w98-push default" onClick={() => onPick(sel)}>
          확인
        </button>
        <button type="button" className="w98-push" onClick={onClose}>
          취소
        </button>
      </div>
    </EdDialog>
  );
}

/** 열기: 내 맵 목록(최근 것부터), 열기·지우기 */
function OpenDialog({ saved, onOpen, onDelete, onClose }: { readonly saved: readonly StoredMap[]; readonly onOpen: (s: StoredMap) => void; readonly onDelete: (s: StoredMap) => void; readonly onClose: () => void }) {
  const [sel, setSel] = useState(0);
  const pick: StoredMap | undefined = saved[Math.min(sel, saved.length - 1)];
  return (
    <EdDialog title="열기" width={420} onClose={onClose} onOk={() => pick && onOpen(pick)}>
      <p>{saved.length ? '열 맵을 고르세요.' : '저장한 맵이 없습니다.'}</p>
      <div className="w98-list ed-list" role="listbox" aria-label="내 맵">
        {saved.map((s) => (
          <div key={s.id} role="option" aria-selected={s === pick} className={s === pick ? 'selected' : undefined} onClick={() => setSel(saved.indexOf(s))} onDoubleClick={() => onOpen(s)}>
            <span>{s.name || '(이름 없음)'}</span>
            <span className="when">{new Date(s.updated).toLocaleString('ko-KR')}</span>
          </div>
        ))}
      </div>
      <div className="ed-buttons">
        <button type="button" className="w98-push default" disabled={!pick} onClick={() => pick && onOpen(pick)}>
          열기
        </button>
        <button type="button" className="w98-push" disabled={!pick} onClick={() => pick && onDelete(pick)}>
          지우기
        </button>
        <button type="button" className="w98-push" onClick={onClose}>
          취소
        </button>
      </div>
    </EdDialog>
  );
}

/** 다른 이름으로 저장: 새 이름(CP949 23바이트 안) */
function SaveAsDialog({ name: first, onSave, onClose }: { readonly name: string; readonly onSave: (name: string) => void; readonly onClose: () => void }) {
  const [name, setName] = useState(first);
  const bad = nameProblem(name);
  return (
    <EdDialog title="다른 이름으로 저장" width={340} onClose={onClose} onOk={() => !bad && onSave(name)}>
      <div className="ed-field-row">
        <label htmlFor="ed-save-name">새 이름</label>
        <input id="ed-save-name" className="w98-edit" autoFocus spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      {bad && <p className="ed-bad">{bad}</p>}
      <div className="ed-buttons">
        <button type="button" className="w98-push default" disabled={!!bad} onClick={() => onSave(name)}>
          저장
        </button>
        <button type="button" className="w98-push" onClick={onClose}>
          취소
        </button>
      </div>
    </EdDialog>
  );
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 속성: 이름·시작 시각·밝기·지도 위 자리 */
function PropsDialog({ original, map, docId, onApply, onClose }: { readonly original: Original; readonly map: CustomMap; readonly docId: string | null; readonly onApply: (m: CustomMap) => void; readonly onClose: () => void }) {
  const [name, setName] = useState(map.name);
  const [time, setTime] = useState(`${String(Math.floor(map.startMinute / 60)).padStart(2, '0')}:${String(map.startMinute % 60).padStart(2, '0')}`);
  const [light, setLight] = useState<Light>(map.light);
  const [point, setPoint] = useState<WorldPoint | undefined>(map.point);
  const bad = nameProblem(name) ?? (TIME.test(time) ? null : '시작 시각은 00:00~23:59로 적으세요.');
  const apply = () => {
    if (bad) return;
    const [h, mi] = time.split(':').map(Number);
    const { point: _, ...rest } = map;
    onApply({ ...rest, name, startMinute: h * 60 + mi, light, ...(point ? { point } : {}) });
  };
  return (
    <EdDialog title="맵 속성" width={360} onClose={onClose} onOk={apply}>
      <div className="ed-field-row">
        <label htmlFor="ed-prop-name">이름</label>
        <input id="ed-prop-name" className="w98-edit" autoFocus spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="ed-field-row">
        <label htmlFor="ed-prop-time">시작 시각</label>
        <input id="ed-prop-time" className="w98-edit" spellCheck={false} value={time} placeholder="14:00" onChange={(e) => setTime(e.target.value)} />
      </div>
      <div className="ed-field-row">
        <span>밝기</span>
        <div className="ed-radios" role="radiogroup" aria-label="밝기">
          {LIGHTS.map(([v, label]) => (
            <label key={label} className="w98-check" role="radio" aria-checked={light === v} onClick={() => setLight(v)}>
              <span className={`radio${light === v ? ' on' : ''}`} />
              {label}
            </label>
          ))}
        </div>
      </div>
      <section className="ed-group">
        <h3>지도 위 자리(확장판 월드 창)</h3>
        <PointPicker original={original} base={map.base} point={point} docId={docId} onPoint={setPoint} />
      </section>
      {bad && <p className="ed-bad">{bad}</p>}
      <div className="ed-buttons">
        <button type="button" className="w98-push default" disabled={!!bad} onClick={apply}>
          확인
        </button>
        <button type="button" className="w98-push" onClick={onClose}>
          취소
        </button>
      </div>
    </EdDialog>
  );
}

/** 지도 위 자리 고르기: 확장판 월드 창과 같은 지도(1/2.5 크기)를 누르거나 끈다. 다른 내 맵의 점도 보이고 이 맵의 점은 고른 맵 모양 */
function PointPicker({ original, base, point, docId, onPoint }: { readonly original: Original; readonly base: number; readonly point: WorldPoint | undefined; readonly docId: string | null; readonly onPoint: (p: WorldPoint | undefined) => void }) {
  const { exe, read } = original;
  const art = useMemo(() => loadWorldArt(exe, read), [exe, read]);
  const colors = useMemo(() => dibColors(worldPalette(read, null)), [read]);
  const others = useMemo(() => shelfMaps(listMaps().filter((s) => s.id !== docId).map((s) => s.text), (i) => loadMap(exe, read, i), readWorldPoints(exe)).maps.map((s) => s.point), [exe, read, docId]);
  const at = point ?? { x: art.points[base][0], y: art.points[base][1] };
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const points = [...others, [at.x, at.y] as const];
    canvas.current?.getContext('2d')?.putImageData(new ImageData(toRgba(worldImage(art, points.map(() => 1), others.length, -1, 0, null, points), colors), WORLD_W, WORLD_H), 0, 0);
  }, [art, colors, others, at.x, at.y]);
  const set = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number, hi: number) => Math.min(hi, Math.max(POINT_MIN, Math.round(v)));
    onPoint({ x: clamp(((e.clientX - r.left) / r.width) * WORLD_W, POINT_MAX.x), y: clamp(((e.clientY - r.top) / r.height) * WORLD_H, POINT_MAX.y) });
  };
  return (
    <div className="ed-picker">
      <canvas
        ref={canvas}
        width={WORLD_W}
        height={WORLD_H}
        aria-label="지도 위 자리"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          set(e);
        }}
        onPointerMove={(e) => e.buttons & 1 && set(e)}
      />
      <div className="row">
        <span>{point ? `(${point.x}, ${point.y})` : '바탕 맵 자리'}</span>
        <button type="button" className="w98-push" style={{ height: 23, padding: '0 8px' }} disabled={!point} onClick={() => onPoint(undefined)}>
          바탕 맵 자리로
        </button>
      </div>
    </div>
  );
}

/** 공유 링크(복사가 막혔을 때 직접 복사) */
function LinkDialog({ link, onClose }: { readonly link: string; readonly onClose: () => void }) {
  return (
    <EdDialog title="공유 링크" width={420} onClose={onClose} onOk={onClose}>
      <p>아래 링크를 복사해 보내면 받은 사람이 확장판에서 이 맵을 열 수 있습니다.</p>
      <textarea className="w98-edit" readOnly value={link} onFocus={(e) => e.target.select()} />
      <div className="ed-buttons">
        <button type="button" className="w98-push default" onClick={onClose}>
          닫기
        </button>
      </div>
    </EdDialog>
  );
}
