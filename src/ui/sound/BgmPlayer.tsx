// BGM 재생기(바탕화면 앱): 게임의 곡 19개를 원작 CD 차례로 이어 듣는다. 게임의 Bgm 상태 기계(반복·BGM 끔 옵션)를 거치지 않고 장치를 바로 쓴다
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ScreenLayer } from '../frame/Desktop.tsx';
import { WIN98 } from '../frame/frame.ts';
import type { Rect } from '../frame/layout.ts';
import { MdiChild } from '../frame/MdiChild.tsx';
import type { BgmTrack } from './bgm.ts';
import './bgmPlayer.css';
import type { MidiDevice } from './midiPlayer.ts';
import type { RecordingDevice } from './recordingPlayer.ts';

export const PLAYER_TITLE = 'VM2 BGM 재생기';
const FIRST_CD = 2; // CD 트랙 1은 데이터
/** CD 트랙 2~20의 곡 제목(사운드트랙 앨범의 영문 제목)과 쓰이는 장면 */
const TITLES: readonly (readonly [string, string])[] = [
  ['A Quiet Purity', '설원'],
  ['Looking Toward the Twinkling Stars', '고지'],
  ['A Folk Dance of Shadows and Shimmers', '숲'],
  ['A Battle with Solitude', '암굴'],
  ['Dreaming of the Top', '사막'],
  ['The Pure Ones', '월드 맵'],
  ['The Return of the Champion', '승리'],
  ['The Faint Light of Hope', '패배'],
  ['The Labyrinth of Time', '도장'],
  ['The Ancient City of the Gods', '해상 도시'],
  ['In the Rift Between Dimensions', '이차원'],
  ['Premonition of Danger', '화산 지대'],
  ['A March Beneath the Earth', '종유동'],
  ['The Dawn of Creation', '타이틀'],
  ['Vantage Master', '오프닝'],
  ['Visual', '이벤트'],
  ['Invitation', '마스터 만들기'],
  ['The Pulse of Remembrance', '엔딩 1'],
  ['And so, on to a New Road V2', '엔딩 2'],
];
// 앨범 mp3 태그(TCOM). 곡마다 나뉘어 있지 않다
const COMPOSERS = 'Atsushi Shirakawa, Masaru Nakajima, Satoshi Arai, Hayato Sonoda, Kaname Ohara';

export interface Song {
  /** 곡 표(0x4742f0) 번호 */
  readonly track: number;
  readonly title: string;
  readonly scene: string;
  /** 엔딩 곡(숨기기 대상) */
  readonly ending: boolean;
}

/** 곡 표를 CD 차례로 */
export const playlist = (table: readonly BgmTrack[]): Song[] =>
  TITLES.map(([title, scene], i) => ({ track: table.findIndex((t) => t.cd === i + FIRST_CD), title, scene, ending: scene.startsWith('엔딩') }));

/** 재생 차례에서 at의 by(1 다음, −1 이전)쪽 첫 곡. 숨긴 곡은 건너뛴다. wrapped: 차례의 끝을 넘어 돌아왔다 */
export function step(order: readonly number[], at: number, by: 1 | -1, hidden: (song: number) => boolean): { song: number; wrapped: boolean } {
  const n = order.length;
  const from = order.indexOf(at);
  for (let k = 1; k <= n; k++) {
    const q = from + by * k;
    const song = order[(q + n) % n];
    if (!hidden(song)) return { song, wrapped: q < 0 || q >= n };
  }
  return { song: at, wrapped: true };
}

/** first부터 시작하는 섞은 차례(Fisher–Yates) */
export function shuffled(n: number, first: number, random: () => number = Math.random): number[] {
  const rest = Array.from({ length: n }, (_, i) => i).filter((i) => i !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [first, ...rest];
}

/** 초 → 분:초. 모르면 빈칸 */
export const clock = (seconds: number | null | undefined): string =>
  seconds == null ? '' : `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

type Device = MidiDevice | RecordingDevice;
const SOURCES = [
  [0, 'CD'],
  [1, 'MIDI'],
  [3, 'SC-88'],
] as const;

const REPEATS = ['전곡 반복', '한 곡 반복', '반복 안 함'] as const;
const [ALL, ONE, NONE] = [0, 1, 2];

// 마지막 선택(설치 마법사의 설정 지우기는 vmv2로 시작하는 키를 지운다)
const SOURCE_KEY = 'vmv2.player.source';
const SONG_KEY = 'vmv2.player.song';
const REPEAT_KEY = 'vmv2.player.repeat';
const SHUFFLE_KEY = 'vmv2.player.shuffle';
const HIDE_KEY = 'vmv2.player.hideEndings';
const EXCLUDED_KEY = 'vmv2.player.excluded';

/** 저장한 번호. 없거나 망가졌거나 지금 고를 수 없으면 fallback */
export function remembered(saved: string | null, choices: readonly number[], fallback: number): number {
  return choices.find((n) => String(n) === saved) ?? fallback;
}
/** 재생 목록에서 뺀 곡(비트 i = 곡 i). 0이면 전곡. 없거나 망가졌으면 전곡 */
export function excludedSongs(saved: string | null, n: number): number {
  const mask = Number(saved);
  return Number.isInteger(mask) && mask > 0 && mask < 2 ** n ? mask : 0;
}
const has = (mask: number, i: number) => (mask & (1 << i)) !== 0;
function load(key: string, choices: readonly number[], fallback: number): number {
  try {
    return remembered(localStorage.getItem(key), choices, fallback);
  } catch {
    return fallback; // 저장소를 못 씀
  }
}
function save(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // 저장소를 못 쓰면 이번에만
  }
}

const WIDTH = 440;
const HEIGHT = 505; // 19곡이 다 보이는 높이
const ROW = 16; // 목록 한 줄(bgmPlayer.css)

export function BgmPlayer({
  table,
  devices,
  usable,
  initialDevice,
  icon,
  onClose,
}: {
  readonly table: readonly BgmTrack[];
  /** 장치 번호(0 CD, 1 MIDI, 3 SC-88)마다 */
  readonly devices: Readonly<Record<0 | 1 | 3, Device>>;
  readonly usable: readonly boolean[];
  /** 게임의 BGM 장치: 재생기에서 고른 음원이 없을 때 쓴다. 여기서 바꿔도 게임 설정은 그대로 */
  readonly initialDevice: number;
  readonly icon: string;
  readonly onClose: () => void;
}) {
  const { size } = useContext(ScreenLayer);
  const [songs] = useState(() => playlist(table));
  const [source, setSource] = useState(() => load(SOURCE_KEY, SOURCES.map(([id]) => id).filter((id) => usable[id]), initialDevice === 2 ? 1 : initialDevice) as 0 | 1 | 3);
  const [repeat, setRepeat] = useState(() => load(REPEAT_KEY, [ALL, ONE, NONE], ALL));
  const [shuffle, setShuffle] = useState(() => load(SHUFFLE_KEY, [0, 1], 0) === 1);
  const [hideEndings, setHideEndings] = useState(() => load(HIDE_KEY, [0, 1], 1) === 1);
  const [excluded, setExcluded] = useState(() => {
    try {
      return excludedSongs(localStorage.getItem(EXCLUDED_KEY), songs.length);
    } catch {
      return 0;
    }
  });
  const [draft, setDraft] = useState<number | null>(null); // 목록 편집 중의 뺀 곡. 완료해야 적용
  const spoiler = (i: number) => hideEndings && songs[i].ending;
  const listed = songs.some((_, i) => !spoiler(i) && !has(excluded, i)); // 엔딩만 고른 목록에서 엔딩을 숨기면 남는 곡이 없다: 그동안은 전곡
  const hidden = (i: number) => spoiler(i) || (listed && has(excluded, i));
  const rows = songs.filter((_, i) => !(draft === null ? hidden(i) : spoiler(i))).length;
  // 창 높이는 보이는 곡 수만큼. 640 × 480 화면에서 다 보이면 목록이 스크롤된다
  const height = Math.min(size.height, HEIGHT - (songs.length - rows) * ROW);
  const centered = (): Rect => {
    const left = Math.max(0, (size.width - WIDTH) >> 1);
    const top = (size.height - height) >> 1;
    return { left, top, right: left + WIDTH, bottom: top + height };
  };
  const [rect, setRect] = useState(centered);
  useEffect(() => setRect(centered()), [size.width, size.height]); // 화면을 줄여도 창이 밖에 남지 않게
  useLayoutEffect(
    () =>
      setRect((r) => {
        const top = Math.min(r.top, size.height - height); // 커진 창이 화면 아래로 넘치지 않게
        return { ...r, top, bottom: top + height };
      }),
    [rows],
  );
  const [picked, setPicked] = useState(() => load(SONG_KEY, [...songs.keys()], 0));
  const selected = hidden(picked) ? songs.findIndex((_, i) => !hidden(i)) : picked; // 목록에서 고른 곡
  const [track, setTrack] = useState(0); // 틀고 있는(일시정지한) 곡
  const [state, setState] = useState<'stopped' | 'playing' | 'paused'>('stopped');
  const at = state === 'stopped' ? selected : track;
  const [order, setOrder] = useState(() => (shuffle ? shuffled(songs.length, selected) : [...songs.keys()])); // 재생 차례
  const [failed, setFailed] = useState(false);
  const [lengths, setLengths] = useState<Partial<Record<0 | 1 | 3, readonly (number | null)[]>>>({}); // 음원마다 곡 길이
  const [position, setPosition] = useState(0);
  const [drag, setDrag] = useState<number | null>(null); // 슬라이더를 끄는 중의 값. 놓을 때 한 번만 옮긴다(MIDI는 그 자리까지 다시 셈한다)

  const play = (next: number) => {
    devices[source].stop();
    setTrack(next);
    setPicked((s) => (s === at || hidden(s) ? next : s)); // 다른 곡을 골라 둔 동안은 고른 곡 그대로
    setFailed(false);
    setPosition(0);
    setDrag(null);
    setState('playing');
    devices[source].play(songs[next].track);
  };
  /** 고른 곡부터. 셔플이면 그 곡을 처음으로 차례를 새로 섞는다 */
  const pick = (i: number) => {
    if (shuffle) setOrder(shuffled(songs.length, i));
    play(i);
  };
  /** 이전·다음 곡. 섞은 차례를 다 돌았으면 새로 섞는다(방금 튼 곡으로 시작하지 않게) */
  const move = (by: 1 | -1) => {
    const { song, wrapped } = step(order, at, by, hidden);
    if (!shuffle || !wrapped || by < 0) return play(song);
    const choices = order.filter((i) => i !== at && !hidden(i));
    pick(choices.length ? choices[Math.floor(Math.random() * choices.length)] : song); // 한 곡뿐이면 그 곡
  };
  /** 음원만 바꾼다: 같은 시각에서 잇고 일시정지도 그대로. 새 음원이 그보다 짧으면(여러 번 도는 MIDI → 녹음) 처음부터 */
  const change = (next: 0 | 1 | 3) => {
    save(SOURCE_KEY, next); // 고를 때만: 쓸 수 없어 대신 연 음원이 저장된 선택을 덮지 않게
    setSource(next);
    if (state === 'stopped') return;
    const now = devices[source].position;
    const from = now < (lengths[next]?.[at] ?? 0) ? now : 0;
    devices[source].stop();
    devices[next].play(songs[at].track, from);
    if (state === 'paused') devices[next].pause();
    setPosition(from);
    setDrag(null);
  };
  const stop = () => {
    devices[source].stop();
    setPicked(track);
    setState('stopped');
    setPosition(0);
    setDrag(null);
  };
  const toggle = () => {
    if (state === 'stopped') return pick(at);
    if (state === 'playing') devices[source].pause();
    else devices[source].resume();
    setState(state === 'playing' ? 'paused' : 'playing');
  };
  // 장치 알림은 늘 마지막 상태로. 게임의 Bgm에 이은 알림을 가져온다(앱을 닫으면 페이지를 다시 열어 되돌릴 것이 없다)
  const ended = useRef(() => {});
  ended.current = () => {
    if (repeat === ONE) play(at);
    else if (repeat === NONE) stop();
    else move(1);
  };
  useEffect(() => {
    for (const [id] of SOURCES) {
      devices[id].onEnded = () => ended.current();
      devices[id].onFailed = () => {
        setState('stopped');
        setFailed(true);
      };
    }
  }, [devices]);
  useEffect(() => save(SONG_KEY, selected), [selected]);
  useEffect(() => save(REPEAT_KEY, repeat), [repeat]);
  useEffect(() => save(SHUFFLE_KEY, Number(shuffle)), [shuffle]);
  useEffect(() => save(EXCLUDED_KEY, excluded), [excluded]);
  useEffect(() => save(HIDE_KEY, Number(hideEndings)), [hideEndings]);
  useEffect(() => {
    // 쓸 수 있는 음원 모두: 음원을 바꿀 때 새 음원의 길이를 알아야 한다
    for (const [id] of SOURCES) if (usable[id]) void Promise.all(songs.map((s) => devices[id].length(s.track))).then((l) => setLengths((p) => ({ ...p, [id]: l })));
  }, [devices]);
  useEffect(() => {
    if (state !== 'playing') return;
    const timer = setInterval(() => setPosition(devices[source].position), 250);
    return () => clearInterval(timer);
  }, [state, source]);
  useEffect(() => {
    if (drag === null) return;
    const drop = () => {
      devices[source].seek(drag);
      setPosition(drag);
      setDrag(null);
    };
    const ends = ['pointerup', 'pointercancel', 'keyup', 'change'];
    for (const type of ends) window.addEventListener(type, drop);
    return () => {
      for (const type of ends) window.removeEventListener(type, drop);
    };
  }, [drag, source]);

  const song = songs[at];
  const chosen = songs.filter((_, i) => !spoiler(i) && !has(draft ?? 0, i)).length;
  const length = lengths[source]?.[at];
  return (
    <div className="w98-mdi bgm-desk">
      <MdiChild title={PLAYER_TITLE} icon={icon} rect={rect} kind="fixed" active z={1} metrics={WIN98} onActivate={() => {}} onRect={setRect} onClose={onClose}>
        <div className="bgm-player">
          <div className="bgm-now" role="status">
            {failed ? `틀지 못했습니다: ${song.title}` : state === 'stopped' ? '정지' : `${state === 'paused' ? '일시정지:' : '♪'} ${song.title} (${song.scene})`}
          </div>
          <div className="bgm-seek">
            <input
              type="range"
              aria-label="재생 위치"
              aria-valuetext={clock(drag ?? position)}
              min={0}
              max={length ?? 0}
              step={1}
              value={drag ?? position}
              disabled={state === 'stopped' || !length}
              onChange={(e) => setDrag(Number(e.target.value))}
            />
            <span>
              {clock(drag ?? position)} / {clock(length) || '-:--'}
            </span>
          </div>
          <div className="bgm-row">
            <button type="button" className="w98-push" onClick={() => move(-1)}>
              이전 곡
            </button>
            <button type="button" className="w98-push" onClick={toggle}>
              {state === 'playing' ? '일시정지' : '재생'}
            </button>
            <button type="button" className="w98-push" disabled={state === 'stopped'} onClick={stop}>
              정지
            </button>
            <button type="button" className="w98-push" onClick={() => move(1)}>
              다음 곡
            </button>
            <label className="bgm-source">
              음원
              <select value={source} onChange={(e) => change(Number(e.target.value) as 0 | 1 | 3)}>
                {SOURCES.map(([id, name]) => (
                  <option key={id} value={id} disabled={!usable[id]}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {draft === null ? (
            <div className="bgm-row">
              <select aria-label="반복" value={repeat} onChange={(e) => setRepeat(Number(e.target.value))}>
                {REPEATS.map((name, i) => (
                  <option key={name} value={i}>
                    {name}
                  </option>
                ))}
              </select>
              <label className="w98-check">
                <input
                  type="checkbox"
                  className={`box${shuffle ? ' on' : ''}`}
                  checked={shuffle}
                  onChange={(e) => {
                    setShuffle(e.target.checked);
                    setOrder(e.target.checked ? shuffled(songs.length, at) : [...songs.keys()]);
                  }}
                />
                셔플
              </label>
              <button type="button" className="w98-push bgm-hide" onClick={() => setDraft(listed ? excluded : 0)}>
                목록 편집
              </button>
              <label className="w98-check">
                <input
                  type="checkbox"
                  className={`box${hideEndings ? ' on' : ''}`}
                  checked={hideEndings}
                  onChange={(e) => setHideEndings(e.target.checked)}
                />
                엔딩 음악 숨기기
              </label>
            </div>
          ) : (
            <div className="bgm-row">
              <button type="button" className="w98-push" onClick={() => setDraft(0)}>
                전곡 선택
              </button>
              <button type="button" className="w98-push" onClick={() => setDraft(2 ** songs.length - 1)}>
                모두 해제
              </button>
              <span className="bgm-hide">{chosen}곡</span>
              <button type="button" className="w98-push" onClick={() => setDraft(null)}>
                취소
              </button>
              <button
                type="button"
                className="w98-push"
                disabled={chosen === 0}
                onClick={() => {
                  setExcluded(draft);
                  setDraft(null);
                }}
              >
                완료
              </button>
            </div>
          )}
          <div className="w98-list scroll bgm-list">
            {draft !== null && songs.map((s, i) => spoiler(i) ? null : (
              <label key={s.track} className="w98-check">
                <input type="checkbox" className={`box${has(draft, i) ? '' : ' on'}`} checked={!has(draft, i)} onChange={() => setDraft(draft ^ (1 << i))} />
                <span className="title">{s.title}</span>
                <span>{s.scene}</span>
                <span className="length">{clock(lengths[source]?.[i])}</span>
              </label>
            ))}
            {draft === null && songs.map((s, i) => hidden(i) ? null : (
              // 누르면 고르기만, 더블클릭·Enter·Space(키보드 클릭은 detail 0)로 튼다
              <button
                key={s.track}
                type="button"
                className={i === selected ? 'selected' : undefined}
                aria-current={(state !== 'stopped' && i === track) || undefined}
                onClick={(e) => {
                  setPicked(i);
                  if (e.detail === 0) pick(i);
                }}
                onDoubleClick={() => pick(i)}
              >
                <span className="number">{state !== 'stopped' && i === track ? '♪' : String(i + 1).padStart(2, '0')}</span>
                <span className="title">{s.title}</span>
                <span>{s.scene}</span>
                <span className="length">{clock(lengths[source]?.[i])}</span>
              </button>
            ))}
          </div>
          <div className="bgm-credit">작곡: {COMPOSERS}</div>
        </div>
      </MdiChild>
    </div>
  );
}
