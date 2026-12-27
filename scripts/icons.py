"""Иконка AniRun: кот с шарфом. Из рисунка scripts/icon.png делает все размеры в static/icons.

    python scripts/icons.py        (нужны Pillow и numpy)
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
YELLOW, INK, RED = (252, 215, 80), (20, 23, 31), (236, 76, 54)
WORK = 1280


def flat(picture):
    """Ровно три цвета палитры: у рисунка фон чуть зернистый."""
    r, g, b = np.moveaxis(np.asarray(picture.convert('RGB')).astype(int), 2, 0)
    out = np.empty((*r.shape, 3), np.uint8)
    out[:] = YELLOW
    out[r + g + b < 280] = INK
    out[r - g > 85] = RED
    return out


def tile(size, scale, mouth=True, eyes=0):
    """scale – какую долю плитки занимает кот; eyes – на сколько утолстить глаза в мелком размере."""
    art = flat(Image.open(HERE / 'icon.png'))
    if not mouth:
        art[555:672, 955:1082] = INK
    if eyes:
        face = art[460:575, 825:1155]
        lit = Image.fromarray(((face == YELLOW).all(2) * 255).astype(np.uint8))
        face[np.asarray(lit.filter(ImageFilter.MaxFilter(eyes * 2 + 1))) > 0] = YELLOW
    ys, xs = np.where((art != YELLOW).any(2))
    cat = Image.fromarray(art[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1])
    k = WORK * scale / max(cat.size)
    cat = cat.resize((round(cat.width * k), round(cat.height * k)), Image.LANCZOS)
    out = Image.new('RGB', (WORK, WORK), YELLOW)
    out.paste(cat, ((WORK - cat.width) // 2, (WORK - cat.height) // 2))
    mask = Image.new('L', (WORK, WORK), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, WORK - 1, WORK - 1), WORK * 0.22, fill=255)
    small = out.resize((size, size), Image.BOX if size < 48 else Image.LANCZOS)
    small.putalpha(mask.resize((size, size), Image.BOX))
    return small


if __name__ == '__main__':
    # В 16 px рот превращается в бурое пятно, а глаза гаснут: рот убираем, глаза толще.
    looks = {16: dict(scale=0.94, mouth=False, eyes=14), 32: dict(scale=0.92), 48: dict(scale=0.88), 128: dict(scale=0.87)}
    for size, look in looks.items():
        tile(size, **look).save(HERE.parent / 'static' / 'icons' / f'icon{size}.png', optimize=True)
