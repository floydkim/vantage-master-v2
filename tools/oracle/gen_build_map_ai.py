"""맵 AI 표 계산(0x44c5a2) 정답 픽스처. 실행: pnpm oracle build_map_ai

0x44c5a2는 원작에 있지만 쓰이지 않는다(52맵 모두 DATA10에 표가 있어 0x44c8c3이 읽기만 한다). 내 맵(확장판)은 표가 없어 이것을 옮겨 쓴다.
프리 배틀을 띄우되 맵별 AI 자료 읽기(0x44c8c3)는 대역으로 두고, 필요하면 맵을 읽은 직후 원래 격자(**0x483554)를 바꾼 뒤
0x44c5a2를 불러 gen_map_ai.py와 같은 네 영역의 sha256을 남긴다. 원래 격자 경우는 DATA10 표와 같은지도 출력한다(참고).
"""
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from battle import start_free_battle  # noqa: E402
from fixture import GOLDEN, write_fixture  # noqa: E402
from original import read_original  # noqa: E402

BUILD = 0x44C5A2
GRID = 0x483554   # →→ 원래 격자(u16 32×32)
WORK_GRID = 0x483560  # →→ 작업 격자. 맵 읽기(0x4224a0)가 원래 격자를 복사해 두고, 전투 시작의 마정석 찾기(0x401019)가 이것을 훑는다
PARTS = 0x483918  # →→ 부품 표(100바이트 × 512), +0x63 & 0x80 = 마정석
REGIONS = {'penalty': (0x4EAD6C, 0x19000), 'value': (0x4D1C70, 0x19000), 'penaltyMax': (0x4CEFF0, 100), 'valueMax': (0x503D70, 100)}
CASES = [(0, None), (3, None), (13, None), (30, None), (51, None), (3, 'rows-swapped'), (13, 'stone-ring')]


def patch(vm, name):
    """test/ai/buildMapAi.test.ts의 patchGrid와 같은 규칙"""
    at = vm.u32(vm.u32(GRID))
    grid = [int.from_bytes(vm.read(at + i * 2, 2), 'little') for i in range(1024)]
    if name == 'rows-swapped':  # 행 y와 31 − y를 맞바꿈
        grid = [grid[(31 - i // 32) * 32 + i % 32] for i in range(1024)]
    elif name == 'stone-ring':  # 행 우선으로 처음 만나는 마정석 부품으로 (10..20, 10)을 칠함
        parts = vm.u32(vm.u32(PARTS))
        stone = next(p for p in grid if vm.read(parts + p * 100 + 0x63, 1)[0] & 0x80)
        for x in range(10, 21):
            grid[10 * 32 + x] = stone
    data = b''.join(p.to_bytes(2, 'little') for p in grid)
    vm.write(at, data)
    vm.write(vm.u32(vm.u32(WORK_GRID)), data)  # 바꾼 격자로 읽은 맵과 같게


def main() -> None:
    exe = read_original('vmv2.exe')
    with open(os.path.join(GOLDEN, 'mapAi.json')) as f:
        shipped = {c['args']['map']: c['expected'] for c in json.load(f)['cases']}
    cases = []
    for index, name in CASES:
        vm = start_free_battle(exe, index, after_map=(lambda vm, name=name: patch(vm, name)) if name else None)
        vm.call(BUILD, limit=4_000_000_000)
        got = {k: hashlib.sha256(vm.read(at, size)).hexdigest() for k, (at, size) in REGIONS.items()}
        cases.append({'args': {'map': index, 'patch': name}, 'expected': got})
        same = '' if name else ' DATA10과 ' + ('같음' if got == shipped[index] else '다름: ' + ','.join(k for k in got if got[k] != shipped[index][k]))
        print(index, name or '-', same, flush=True)
    write_fixture('buildMapAi', BUILD, cases)


if __name__ == '__main__':
    main()
