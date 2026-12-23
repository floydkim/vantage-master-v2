// 갤러리(바탕화면 앱, 설계 2026-12-22): 유닛 쪽은 고른 유닛을 무대에 세워 전투의 연출 틀(Stage)·차례 흐름·효과음으로 명령 하나를 보이고,
// 효과음 쪽은 DATA13 항목을 골라 전투와 같은 재생기로 듣는다. 게임의 효과음 끔 옵션과 상관없다
import { Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { GameState } from '../../engine/state.ts';
import type { EngineData } from '../../engine/turn.ts';
import { readActionCosts, readActionNames, readSpeedFactors } from '../../formats/actionTable.ts';
import { loadMap } from '../../formats/mapData.ts';
import { readFreeModeNames, readMasterNames, readMasterTable } from '../../formats/masterTable.ts';
import { readNatialTable } from '../../formats/natialTable.ts';
import { readTerrainTables } from '../../formats/terrainTable.ts';
import { htmlText } from '../../i18n/hangul.ts';
import { engineData } from '../battle/data.ts';
import { runCommand } from '../battle/flow.ts';
import type { Original } from '../battle/original.ts';
import { NO_OVERLAY } from '../battle/overlay.ts';
import { FIELD_W } from '../battle/raster.ts';
import { type BattleArt, battleColors, drawBattle, loadBattleArt, toRgba } from '../battle/screen.ts';
import { CHIP_H, CHIP_W } from '../battle/sheet.ts';
import { Sound, webPlayer } from '../battle/sound.ts';
import { Stage } from '../battle/stage.ts';
import { centerOn } from '../battle/view.ts';
import { ScreenLayer } from '../frame/Desktop.tsx';
import { WIN98 } from '../frame/frame.ts';
import type { Rect } from '../frame/layout.ts';
import { MdiChild } from '../frame/MdiChild.tsx';
import { type Exhibit, exhibits, GALLERY_TITLE, perform, scene, type Show, soundUses, STAGE_BASE, type StageKind, stageMap, stageOf } from './gallery.ts';
import './gallery.css';

const VIEW_W = 416; // 무대 그림(전장에서 잘라 그림)
const VIEW_H = 256;
const WIDTH = 616;
const HEIGHT = 412; // 마스터 연출 단추 두 줄과 상태 줄까지
const TICK_MS = 48; // 전투와 같은 틱(0x403020)

interface Kit {
  readonly data: EngineData;
  readonly art: BattleArt;
}
interface Run {
  readonly stage: Stage;
  readonly art: BattleArt;
  readonly sound: Sound;
  readonly view: { readonly left: number; readonly top: number };
  state: GameState;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function Gallery({ original, icon, onClose }: { readonly original: Original; readonly icon: string; readonly onClose: () => void }) {
  const { exe, read, dat13 } = original;
  const { size } = useContext(ScreenLayer);
  const height = Math.min(size.height, HEIGHT);
  const centered = (): Rect => {
    const left = Math.max(0, (size.width - WIDTH) >> 1);
    const top = Math.max(0, (size.height - height) >> 1);
    return { left, top, right: left + WIDTH, bottom: top + height };
  };
  const [rect, setRect] = useState(centered);
  useEffect(() => setRect(centered()), [size.width, size.height]); // 화면을 줄여도 창이 밖에 남지 않게

  const fixed = useMemo(() => {
    const terrain = readTerrainTables(exe);
    const oa = { actionCosts: readActionCosts(exe), speedFactors: readSpeedFactors(exe) };
    const natials = readNatialTable(exe);
    // 이름은 HTML 글로 먼저 푼다(한국어판 바이트 글). 쓰는 곳 글은 이름에 한국어를 붙이므로 뒤에 풀 수 없다
    const names = { masters: readMasterNames(exe).map(htmlText), natials: natials.map((n) => htmlText(n.name)), actions: readActionNames(exe).map((a) => a && htmlText(a)) };
    return { terrain, natials, names, battle: { masters: readMasterTable(exe), oa, names: readFreeModeNames(exe) }, list: exhibits(), uses: soundUses(exe, read, dat13.entryCount, names) };
  }, [exe, read, dat13]);
  const kits = useRef(new Map<StageKind, Kit>());
  const kitOf = (kind: StageKind): Kit => {
    let k = kits.current.get(kind);
    if (!k) {
      const map = stageMap(loadMap(exe, read, STAGE_BASE[kind]), fixed.terrain, kind);
      k = { data: engineData(exe, read, map), art: loadBattleArt(exe, read, map) };
      kits.current.set(kind, k);
    }
    return k;
  };
  const player = useMemo(() => webPlayer(dat13), [dat13]);

  const [tab, setTab] = useState<'units' | 'sounds'>('units');
  const [picked, setPicked] = useState(0);
  const [shows, setShows] = useState<readonly Show[]>([]);
  const [playing, setPlaying] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0); // 효과음 쪽에서 고른 줄
  const run = useRef<Run | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  const draw = (r: Run) => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const image = drawBattle(r.art, r.state, { water: r.stage.water, sky: r.stage.sky }, NO_OVERLAY, r.stage.pool);
    const crop = new Uint8Array(VIEW_W * VIEW_H);
    for (let y = 0; y < VIEW_H; y++) {
      const from = (r.view.top + y) * FIELD_W + r.view.left;
      crop.set(image.subarray(from, from + VIEW_W), y * VIEW_W);
    }
    ctx.putImageData(new ImageData(toRgba(crop, battleColors(r.art, r.state, r.stage.shade, r.stage.flash, r.stage.shadeTime)), VIEW_W, VIEW_H), 0, 0);
  };

  /** 유닛 index의 무대를 처음부터. show(연출 번호)를 주면 그 연출을 한 번 */
  const start = (index: number, show?: number) => {
    const exhibit = fixed.list[index];
    player.stop(); // 앞 연출의 반복 효과음(경험치 오름)이 남지 않게
    run.current = null;
    setPlaying(show ?? null);
    setError(null);
    try {
      const kit = kitOf(stageOf(fixed.natials, exhibit));
      const idle = scene(kit.data, fixed.battle, exhibit);
      setShows(idle.shows);
      const s = show === undefined ? idle : scene(kit.data, fixed.battle, exhibit, idle.shows[show]);
      const stage = new Stage(kit.art, s.state);
      const at = (slot: number) => {
        const p = stage.unitSprite(slot)!;
        return { x: (p.chipX + 1) * CHIP_W, y: (p.chipY - 2) * CHIP_H }; // 화면 이동이 유닛을 가운데에 두는 점(0x4147b3)
      };
      const [a, b] = [at(s.actor), at(1)];
      const r: Run = { stage, art: kit.art, sound: new Sound(exe, player), view: centerOn((a.x + b.x) >> 1, (a.y + b.y) >> 1, { left: 0, top: 0, width: VIEW_W, height: VIEW_H }), state: s.state };
      if (show !== undefined) {
        const p = perform(kit.data, s, idle.shows[show]);
        runCommand(stage, kit.data, s.state, s.actor, p.command, false, p.trace, p.steps, {
          show: (state) => (r.state = state),
          done: () => run.current === r && setPlaying(null),
        });
      }
      run.current = r;
      draw(r);
    } catch (e) {
      setPlaying(null);
      setError(messageOf(e));
    }
  };
  useEffect(() => start(picked), []);
  useEffect(() => {
    if (tab !== 'units') return;
    const id = setInterval(() => {
      const r = run.current;
      if (!r) return;
      try {
        r.stage.tick();
        for (const c of r.stage.takeSounds()) r.sound.call(c);
        draw(r);
      } catch (e) {
        player.stop(); // 반복 효과음이 남지 않게
        run.current = null;
        setPlaying(null);
        setError(messageOf(e));
      }
    }, TICK_MS);
    return () => clearInterval(id);
  }, [tab]);

  const exhibit = fixed.list[picked];
  const nameOf = (e: Exhibit) => (e.master ? fixed.names.masters[e.type] : fixed.names.natials[e.type - 1]);
  const labelOf = (s: Show, k: number) => {
    if (s.kind === 'summon') return '소환';
    if (k === 0) return exhibit.master ? '공격' : `공격(${htmlText(fixed.natials[exhibit.type - 1].attackName)})`;
    return fixed.names.actions[s.action] ?? `행동 ${s.action}`;
  };
  const switchTab = (next: 'units' | 'sounds') => {
    if (next === tab) return;
    player.stop();
    setTab(next);
    if (next === 'units') start(picked);
  };
  const listen = (n: number) => {
    setChosen(n);
    player.stop();
    player.play(n, false, false);
  };

  return (
    <div className="w98-mdi gal-desk">
      <MdiChild title={GALLERY_TITLE} icon={icon} rect={rect} kind="fixed" active z={1} metrics={WIN98} onActivate={() => {}} onRect={setRect} onClose={onClose}>
        <div className="gal">
          <div className="gal-tabs" role="tablist">
            {(
              [
                ['units', '유닛'],
                ['sounds', '효과음'],
              ] as const
            ).map(([id, name]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={`w98-push${tab === id ? ' on' : ''}`} onClick={() => switchTab(id)}>
                {name}
              </button>
            ))}
          </div>
          {tab === 'units' ? (
            <div className="gal-units">
              <div className="w98-list scroll gal-list">
                {fixed.list.map((e, i) => (
                  <Fragment key={i}>
                    {i === 0 && <div className="gal-head">마스터</div>}
                    {!e.master && e.type === 1 && <div className="gal-head">네이티얼</div>}
                    <button
                      type="button"
                      className={i === picked ? 'selected' : undefined}
                      onClick={() => {
                        setPicked(i);
                        start(i);
                      }}
                    >
                      {nameOf(e)}
                    </button>
                  </Fragment>
                ))}
              </div>
              <div className="gal-stage">
                <canvas ref={canvas} width={VIEW_W} height={VIEW_H} />
                <div className="gal-shows">
                  {shows.map((s, k) => (
                    <button key={k} type="button" className={`w98-push${playing === k ? ' default' : ''}`} onClick={() => start(picked, k)}>
                      {labelOf(s, k)}
                    </button>
                  ))}
                </div>
                <div className="gal-now" role="status">
                  {error ? `연출하지 못했습니다: ${error}` : `${nameOf(exhibit)}${playing !== null && shows[playing] ? ` — ${labelOf(shows[playing], playing)}` : ''}`}
                </div>
              </div>
            </div>
          ) : (
            <div className="gal-sounds">
              <div className="w98-list scroll gal-list">
                {fixed.uses.map((u, n) => (
                  // 누르면 고르기만, 더블클릭·Enter·Space(키보드 클릭은 detail 0)로 듣는다
                  <button key={n} type="button" className={n === chosen ? 'selected' : undefined} onClick={(e) => (e.detail === 0 ? listen(n) : setChosen(n))} onDoubleClick={() => listen(n)}>
                    <span className="number">{String(n).padStart(3, '0')}</span>
                    <span className="uses" title={u.join(', ') || undefined}>
                      {u.length ? u.join(', ') : '쓰지 않음'}
                    </span>
                  </button>
                ))}
              </div>
              <div className="gal-row">
                <button type="button" className="w98-push" onClick={() => listen(chosen)}>
                  재생
                </button>
                <button type="button" className="w98-push" onClick={() => player.stop()}>
                  정지
                </button>
                <span>효과음 {fixed.uses.length}개</span>
              </div>
            </div>
          )}
        </div>
      </MdiChild>
    </div>
  );
}
