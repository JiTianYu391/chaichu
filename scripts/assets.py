#!/usr/bin/env python3
"""从 Poly Haven（CC0）下载实拍材质，压缩成游戏用的小图。

用法：python3 scripts/assets.py [缓存目录]
产出：public/tex/{512,1024}/*.webp、src/render/assets.gen.ts、ASSETS.md
依赖：numpy、Pillow
"""
import io, json, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'artifacts', 'assets-cache')
DL = 'https://dl.polyhaven.org/file/ph-assets'
# 层名 → 素材编号。顺序就是贴图数组的层号
LAYERS = [
    ('brick', 'brick_wall_006'), ('concrete', 'concrete_wall_008'), ('steel', 'blue_metal_plate'), ('wood', 'weathered_brown_planks'),
    ('rust', 'rusty_metal_03'), ('tile', 'clay_roof_tiles_02'), ('plaster', 'white_plaster_02'), ('worn', 'damaged_plaster'),
    ('rubble', 'concrete_debris'), ('stain', 'concrete_wall_007'), ('sheet', 'corrugated_iron_02'), ('asphalt', 'asphalt_04'),
    ('dirt', 'brown_mud_dry'), ('gravel', 'gravel_ground_01'), ('grass', 'leafy_grass'), ('paving', 'concrete_pavement'),
]


def get(url, name):
    p = os.path.join(CACHE, name)
    if not os.path.exists(p):
        os.makedirs(CACHE, exist_ok=True)
        rq = urllib.request.Request(url, headers={'User-Agent': 'asset-fetch/1.0'})
        with urllib.request.urlopen(rq, timeout=120) as r, open(p + '.part', 'wb') as f:
            f.write(r.read())
        os.rename(p + '.part', p)
    return open(p, 'rb').read()


def info(i):
    return json.loads(get(f'https://api.polyhaven.com/info/{i}', f'{i}.json'))


def lin(a):
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def srgb(a):
    a = np.clip(a, 0, 1)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - 0.055)


def tex(job):
    name, i = job
    pic = {k: Image.open(io.BytesIO(get(f'{DL}/Textures/jpg/1k/{i}/{i}_{k}_1k.jpg', f'{i}_{k}.jpg'))).convert('RGB') for k in ('diff', 'nor_gl', 'arm')}
    mean = None
    for size in (512, 1024):
        out = os.path.join(ROOT, 'public', 'tex', str(size))
        os.makedirs(out, exist_ok=True)
        f = {k: np.asarray(v.resize((size, size), Image.LANCZOS), dtype=np.float32) / 255 for k, v in pic.items()}
        # 遮蔽烘进颜色，运行时少采样一次
        col = lin(f['diff']) * (0.45 + 0.55 * f['arm'][..., :1])
        mean = col.reshape(-1, 3).mean(0)
        Image.fromarray((srgb(col) * 255 + 0.5).astype(np.uint8)).save(os.path.join(out, f'{name}.webp'), quality=82, method=6)
        # 法线 x、y 与粗糙度左右并排存成灰度，避免色度抽样把法线弄糊
        pack = np.concatenate([f['nor_gl'][..., 0], f['nor_gl'][..., 1], f['arm'][..., 1]], axis=1)
        Image.fromarray((pack * 255 + 0.5).astype(np.uint8)).save(os.path.join(out, f'{name}_n.webp'), quality=78, method=6)
    d = info(i)
    return name, i, d, [round(float(x), 4) for x in mean], round(d['dimensions'][0] / 1000, 2)


with ThreadPoolExecutor(4) as ex:
    T = list(ex.map(tex, LAYERS))

with open(os.path.join(ROOT, 'src/render/assets.gen.ts'), 'w') as f:
    f.write('// 由 scripts/assets.py 生成，请勿手改\n')
    f.write('/** 贴图数组各层：名称、平均色（线性）、一张图覆盖的实际尺寸（米） */\nexport const LAYERS = [\n')
    for n, _, _, m, s in T:
        f.write(f"  {{ name: '{n}', mean: [{', '.join(map(str, m))}], size: {s} }},\n")
    f.write('] as const;\n')

with open(os.path.join(ROOT, 'ASSETS.md'), 'w') as f:
    f.write('# 外部素材清单\n\n下列素材全部来自 [Poly Haven](https://polyhaven.com)，许可证为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.zh-hans)（可自由使用、修改、分发，无需署名）。这里仍列出作者以示感谢。\n\n')
    f.write('文件由 `scripts/assets.py` 下载并缩小、压缩、打包，除此之外游戏里没有别的外部素材：模型由代码生成，天空与云实时计算，声音由 WebAudio 实时合成，字体用系统自带的。\n\n')
    f.write('| 游戏里的用途 | 素材 | 作者 |\n|---|---|---|\n')
    for n, i, d, *_ in T:
        f.write(f"| `{n}` | [{d['name']}](https://polyhaven.com/a/{i}) | {'、'.join(d['authors'])} |\n")
print('ok')
