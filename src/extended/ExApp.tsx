// 확장판(Vantage Master V2 EX, 설계 §7): 원작 프리배틀 그대로의 월드 장면(지도·맵 정보·마스터 정보·도움말) ↔ 원작 전투 창.
// 월드 창에 보일 맵 묶음(원작 맵·내 맵·받은 맵)은 맵 메뉴로 고른다. 전투는 원작 저장 슬롯을 건드리지 않는다(saves 거짓)
import { useContext, useEffect, useMemo, useState } from 'react';
import type { ThinkingPattern } from '../ai/think.ts';
import { freeModeSides } from '../engine/battleStart.ts';
import { loadMap } from '../formats/mapData.ts';
import { readFreeModeNames, readMasterNames, readMasterTable } from '../formats/masterTable.ts';
import { type MenuItem, readMenu } from '../formats/menus.ts';
import { cp949, htmlText } from '../i18n/hangul.ts';
import { BattleWindow } from '../ui/battle/BattleWindow.tsx';
import type { WindowPlaces } from '../ui/battle/continueData.ts';
import { type GameSetup, seedFromClock } from '../ui/battle/game.ts';
import type { Original } from '../ui/battle/original.ts';
import type { Panes } from '../ui/battle/Play.tsx';
import type { Sound } from '../ui/battle/sound.ts';
import { ScreenLayer } from '../ui/frame/Desktop.tsx';
import { DialogBox } from '../ui/frame/DialogBox.tsx';
import { centerDialog, dialogLayout } from '../ui/frame/dialogLayout.ts';
import { type FrameContext, type MenuFlags, menuState, SCENE, WIN98 } from '../ui/frame/frame.ts';
import { FrameWindow } from '../ui/frame/FrameWindow.tsx';
import type { Size } from '../ui/frame/layout.ts';
import { IDOK, messageBox } from '../ui/frame/messageBox.ts';
import type { OptionDialog } from '../ui/frame/OptionDialogs.tsx';
import type { Bgm } from '../ui/sound/bgm.ts';
import { readWorldPoints } from '../ui/world/worldArt.ts';
import { type WorldMaps, WorldScene, type WorldSettings } from '../ui/world/WorldScene.tsx';
import { type CustomMap, encodeMap } from './customMap.ts';
import { CUSTOM_LABEL, linkShelf, lobbySetup, type ShelfMap, shelfMaps, withCpuCount } from './lobby.ts';
import { listMaps, saveMap } from './mapStore.ts';
import { mapPicture, mapPreview } from './picture.ts';

export const EX_TITLE = 'Vantage Master V2 EX';
/** 원작 메뉴(리소스 0x66) 중 확장판에서 쓰는 명령. Save GameData·Turn to Title·Address Information·Chat은 확장판에 없다(회색) */
const READY = new Set([0x9c80, 0x9c82, 0x9c7e, 0x9c7c, 0x9c43, 0x9c44, 0x9c45, 0x9c5b, 0x9c5c, 0x9c7d, 0x9c7f]);
/** 맵 메뉴(우리 것): 월드 창에 보일 맵 묶음 */
const C = { ORIGINAL: 1, MINE: 2, LINK: 3, SAVE_LINK: 4 } as const;
/** 대전 메뉴(설계 2026-11-15 §4.1): CPU 수 1~3의 명령 번호 */
const VS = [11, 12, 13] as const;
type Shelf = 'original' | 'mine' | 'link';
const PANES: Panes = { status: true, help: true, view: true, zoom: 1, arranged: 0, close: 0, exitTo: 'world', giveUp: 0 };
const WORLD_TRACK = 1; // 월드 장면 곡(0x4516f4)
const CLOSE_CONFIRM = '전투를 그만두고 바탕 화면으로 돌아갈까요?';

export function ExApp({
  original,
  sound,
  bgm,
  options,
  pattern,
  icon,
  battleIcon,
  screen,
  modal,
  initialMap,
  linkError,
  initialLabel,
  onOptions,
  onClose,
}: {
  readonly original: Original;
  readonly sound: Sound;
  readonly bgm: Bgm;
  /** 옵션 word(애니메이션 비트) */
  readonly options: number;
  readonly pattern: ThinkingPattern;
  /** 프레임 캡션 아이콘(표식 붙음) */
  readonly icon: string;
  /** 월드·전투 MDI 자식 창 아이콘(원작) */
  readonly battleIcon: string;
  readonly screen: Size;
  /** 바깥의 모달 대화 상자(Customize·Sound)가 열려 있다: 월드·전투를 멈춘다 */
  readonly modal: boolean;
  /** 링크로 받았거나 에디터에서 시험 플레이하는 맵 */
  readonly initialMap: CustomMap | null;
  readonly linkError: string | null;
  /** initialMap 묶음 이름(받은 맵, 시험할 맵) */
  readonly initialLabel: string;
  /** Customize·Sound(원작 대화 상자, 바깥이 연다): 지금 장면(전투 중이면 생각 방식을 못 바꾼다) */
  readonly onOptions: (which: OptionDialog, scene: number) => void;
  readonly onClose: () => void;
}) {
  const { exe, read } = original;
  const layer = useContext(ScreenLayer);
  const [battle, setBattle] = useState<{ readonly setup: GameSetup; readonly n: number } | null>(null);
  const [seed, setSeed] = useState(() => seedFromClock(new Date()));
  const [panes, setPanes] = useState(PANES);
  const [scene, setScene] = useState<number>(SCENE.battle);
  const [places, setPlaces] = useState<WindowPlaces>({});
  const [shelf, setShelf] = useState<Shelf>(initialMap ? 'link' : 'original');
  const [shown, setShown] = useState(0); // 묶음을 고를 때마다(같은 묶음이어도) 월드 장면을 새로 연다: 고른 맵·창·도움말을 함께 비운다
  const [mine, setMine] = useState(() => listMaps());
  const [notice, setNotice] = useState<string | null>(linkError);
  const points = useMemo(() => readWorldPoints(exe), [exe]);
  const link = useMemo(() => linkShelf(initialMap, (i) => loadMap(exe, read, i), points), [initialMap, exe, read, points]);
  // Free Battle(0x45102d)처럼: 기본 진영, 진영 0 사람·1 CPU, 시간 제한 ∞. 받은 맵은 처음부터 골라 둔다
  const freeData = useMemo(() => ({ masters: readMasterTable(exe), names: readFreeModeNames(exe), masterNames: readMasterNames(exe) }), [exe]);
  const [world, setWorld] = useState<WorldSettings>(() => ({ sides: freeModeSides(freeData), controllers: [0, 1], timeLimit: 3, selected: initialMap ? link.selected : -1 }));
  const menu = useMemo<readonly MenuItem[]>(
    () => [
      ...readMenu(exe, 0x66),
      {
        id: 0,
        text: '맵',
        flags: 0,
        items: [
          { id: C.ORIGINAL, text: '원작 맵', flags: 0 },
          { id: C.MINE, text: '내 맵', flags: 0 },
          ...(initialMap
            ? [
                { id: C.LINK, text: initialLabel, flags: 0 },
                { id: C.SAVE_LINK, text: `${initialLabel}을 내 맵에 저장`, flags: 0 },
              ]
            : []),
        ],
      },
      { id: 0, text: '대전', flags: 0, items: VS.map((id, k) => ({ id, text: `1:${k + 1}`, flags: 0 })) },
    ],
    [exe, initialMap, initialLabel],
  );
  const linkText = useMemo(() => (initialMap ? encodeMap(initialMap) : null), [initialMap]);
  const maps = useMemo<{ readonly list: readonly ShelfMap[]; readonly world: WorldMaps } | undefined>(() => {
    if (shelf === 'original') return undefined;
    const { maps: list, unreadable } = shelf === 'mine' ? shelfMaps(mine.map((s) => s.text), (i) => loadMap(exe, read, i), points) : { maps: link.maps, unreadable: 0 };
    const label = shelf === 'mine' ? '내 맵' : initialLabel;
    // 고른 맵이 없을 때 도움말: 읽지 못한(깨졌거나 새 판) 내 맵은 수를 알린다
    const choose = list.length
      ? `지도에서 맵을 고르세요.${unreadable ? `\n읽지 못한 내 맵 ${unreadable}개는 지도에 없습니다.` : ''}`
      : unreadable
        ? `저장한 내 맵 ${unreadable}개를 읽지 못했습니다.\n맵 에디터의 열기에서 까닭을 볼 수 있습니다.`
        : '저장한 내 맵이 없습니다.\n바탕화면의 VM2 맵 에디터로 만들어 보세요.';
    return {
      list,
      world: {
        title: `${htmlText(exe.cString(0x475cac))} — ${label}`,
        points: list.map((s) => s.point),
        map: (i) => list[i].map,
        preview: (i, masters) => mapPreview(mapPicture(original, list[i].map, masters)),
        label: CUSTOM_LABEL,
        // 도움말(줄은 \n, 한 줄 60바이트 안): 원작 설명처럼 《맵 이름》, 다음 줄에 바탕 맵 이름(원작 맵 글은 바이트 그대로 잇는다)
        description: (i) => (i < 0 ? cp949(choose) : `${cp949(`《${list[i].custom.name}》\n바탕 맵: `)}${loadMap(exe, read, list[i].custom.base).header.name}`),
      },
    };
  }, [shelf, mine, link, initialLabel, exe, read, points, original]);
  useEffect(() => {
    if (!battle) bgm.play(WORLD_TRACK);
  }, [battle, bgm]);

  const sceneNow = battle ? scene : SCENE.world;
  const fighting = battle !== null && scene === SCENE.battle;
  const ctx: FrameContext = { scene: sceneNow, network: false, scenario: null, human: (battle?.setup.battle?.controllers ?? [0]).includes(0), zoom: panes.zoom, view: panes.view, status: panes.status, help: panes.help, chat: false };
  const flags: Record<number, MenuFlags> = Object.fromEntries(Object.entries(menuState(ctx)).map(([id, f]) => [id, { ...f, enabled: f.enabled && READY.has(Number(id)) }]));
  for (const m of menu.flatMap((top) => top.items ?? [])) if (!READY.has(m.id)) flags[m.id] ??= { enabled: false, checked: false };
  const inWorld = battle === null;
  const savedLink = linkText !== null && mine.some((s) => s.text === linkText);
  Object.assign(flags, {
    [C.ORIGINAL]: { enabled: inWorld, checked: shelf === 'original' },
    [C.MINE]: { enabled: inWorld, checked: shelf === 'mine' },
    [C.LINK]: { enabled: inWorld, checked: shelf === 'link' },
    [C.SAVE_LINK]: { enabled: inWorld && shelf !== 'mine' && !savedLink, checked: false }, // 내 맵 묶음을 보는 중에는 목록 차례가 바뀌지 않게
    ...Object.fromEntries(VS.map((id, k) => [id, { enabled: inWorld, checked: world.sides.length === k + 2 }])),
  });

  const blocked = modal || notice !== null; // 모달 대화 상자(Customize·Sound, 알림)가 프레임을 끈다
  const close = () => !blocked && (!fighting || window.confirm(CLOSE_CONFIRM)) && onClose();
  const show = (next: Shelf) => {
    if (next === 'mine') setMine(listMaps());
    setShelf(next);
    setShown((n) => n + 1);
    setWorld((w) => ({ ...w, selected: next === 'link' ? link.selected : -1 }));
  };
  const command = (id: number) => {
    if (blocked) return;
    sound.call(['ui', 1]); // 메뉴 명령은 거의 모두 효과음 1(0x44e437)
    if (id === 0x9c7e) return onOptions('customize', sceneNow);
    if (id === 0x9c7c) return onOptions('sound', sceneNow);
    if (id === 0x9c80) setPanes((p) => ({ ...p, close: p.close + 1, exitTo: 'world' })); // 전투면 '그만둘까요', 결과 창이면 닫기
    else if (id === 0x9c82) setPanes((p) => ({ ...p, giveUp: p.giveUp + 1 }));
    else if (id === 0x9c5c) setPanes((p) => ({ ...p, status: !p.status }));
    else if (id === 0x9c5b) setPanes((p) => ({ ...p, view: !p.view }));
    else if (id >= 0x9c43 && id <= 0x9c45) setPanes((p) => ({ ...p, zoom: (id - 0x9c43) as Panes['zoom'] }));
    else if (id === 0x9c7d) setPanes((p) => ({ ...p, help: !p.help }));
    else if (id === 0x9c7f) setPanes((p) => ({ ...p, arranged: p.arranged + 1 }));
    else if (id === C.ORIGINAL) show('original');
    else if (id === C.MINE) show('mine');
    else if (id === C.LINK) show('link');
    else if ((VS as readonly number[]).includes(id)) setWorld((w) => withCpuCount(w, (VS.indexOf(id as (typeof VS)[number]) + 1) as 1 | 2 | 3, freeData));
    else if (id === C.SAVE_LINK && initialMap) {
      if (!saveMap(initialMap)) return setNotice('브라우저 저장소에 저장하지 못했습니다.');
      setMine(listMaps());
      setNotice(`${initialLabel}을 내 맵에 저장했습니다.`);
    }
  };
  const start = (s: WorldSettings, p: WindowPlaces) => {
    setPlaces((v) => ({ ...v, ...p }));
    const picked = maps?.list[s.selected];
    const setup = lobbySetup({ map: picked ? { kind: 'custom', map: picked.custom } : { kind: 'original', index: s.selected }, battle: s }, original, pattern);
    if ('problems' in setup) return setNotice(setup.problems.join('\n'));
    // 0x4017a2: 전장 자리가 없으면(확대 −1) 확대 x 1·전투 배치, 있으면 앞 전투 자리·확대 그대로
    if (!places.battle) setPanes((v) => ({ ...v, zoom: 1 }));
    setScene(SCENE.battle);
    setBattle((b) => ({ setup, n: (b?.n ?? 0) + 1 }));
  };
  const box = notice === null ? null : messageBox(EX_TITLE, notice, [{ id: IDOK, text: 'OK' }]);
  return (
    <>
      <FrameWindow title={EX_TITLE} icon={icon} menu={menu} flags={flags} onCommand={command} onClose={close} screen={screen} metrics={WIN98}>
        {(client) =>
          battle ? (
            <BattleWindow
              key={battle.n}
              original={original}
              setup={battle.setup}
              seed={seed}
              sound={sound}
              icon={battleIcon}
              client={client}
              panes={panes}
              options={options}
              modal={modal || box !== null}
              places={places}
              saves={false}
              onMusic={(track) => bgm.play(track)}
              onPanes={setPanes}
              onScene={setScene}
              onExit={(next, _to, p) => {
                setSeed(next);
                setPlaces(p);
                setBattle(null);
                setScene(SCENE.battle);
              }}
            />
          ) : (
            <WorldScene
              key={`${shelf}-${shown}`}
              original={original}
              sound={sound}
              icon={battleIcon}
              client={client}
              help={panes.help}
              paused={modal || box !== null}
              places={places}
              onPlaces={(p) => setPlaces((v) => ({ ...v, ...p }))}
              arranged={panes.arranged}
              settings={world}
              onSettings={setWorld}
              onStart={start}
              onTitle={onClose}
              maps={maps?.world}
            />
          )
        }
      </FrameWindow>
      {box && (
        <div className="w98-block">
          <DialogBox dialog={box} at={centerDialog(null, dialogLayout(box, WIN98).outer, layer.size)} metrics={WIN98} onCommand={() => setNotice(null)} />
        </div>
      )}
    </>
  );
}
