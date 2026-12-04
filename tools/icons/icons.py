"""Icônes du site installable (manifeste) : une tour en pixel art clair et coloré, contour #120c0a.
Lancer : python3 tools/icons/icons.py  → public/img/icon-*.png, apple-touch-icon.png, favicon-32.png
"""
from pathlib import Path
from PIL import Image

OUT = Path(__file__).resolve().parents[2] / 'public' / 'img'
O = (0x12, 0x0c, 0x0a, 255)  # contour

# Tour sur une colline (grille de 24 × 24) : . = transparent
ART = [
    "...........pff..........",
    "...........pfff.........",
    "...........pffff........",
    ".....Ls..ssp.ss..DD.....",
    ".....Ls..ssp.ss..DD.....",
    ".....LsssssssssssDD.....",
    ".....LsssssssssssDD.....",
    ".....LssDssssssssDD.....",
    ".....LsssswwwwsssDD.....",
    ".....LsssswbbwsssDD.....",
    ".....LsssswbbwsDsDD.....",
    ".....LsssswwwwsssDD.....",
    ".....LsssssssssssDD.....",
    ".....LsDsssssssssDD.....",
    ".....LsssssddssssDD.....",
    ".....LssssddddsssDD.....",
    ".....LssssddddsDsDD.....",
    ".....LssssdkddsssDD.....",
    ".....LssssddddsssDD.....",
    "..gggggggggggggggggggg..",
    ".gGGGGGGGGGGGGGGGGGGGGg.",
    "gGGGgGGGGGGGGGGGGGGgGGGg",
    "gGGGGGGGGGGGGGGGGGGGGGGg",
    "gggggggggggggggggggggggg",
]
COL = {
    'f': (0xff, 0x5a, 0x4e, 255),  # drapeau
    's': (0xd9, 0xd2, 0xe4, 255),  # pierre
    'L': (0xf6, 0xf2, 0xfb, 255),  # pierre éclairée
    'D': (0xa8, 0x9c, 0xbd, 255),  # pierre dans l'ombre
    'w': (0xf2, 0xc1, 0x4e, 255),  # fenêtre (cadre)
    'b': (0xff, 0xe9, 0x8a, 255),  # fenêtre allumée
    'd': (0x8a, 0x55, 0x30, 255),  # porte
    'k': (0xf2, 0xc1, 0x4e, 255),  # poignée
    'p': (0x5a, 0x3a, 0x22, 255),  # mât
    'g': (0x4f, 0xa8, 0x48, 255),  # herbe sombre
    'G': (0x7c, 0xd0, 0x5e, 255),  # herbe
}


def sprite():
    h, w = len(ART), len(ART[0])
    im = Image.new('RGBA', (w + 2, h + 2), (0, 0, 0, 0))
    px = im.load()
    for y, row in enumerate(ART):
        for x, ch in enumerate(row):
            if ch in COL:
                px[x + 1, y + 1] = COL[ch]
    # contour automatique autour des pixels pleins
    base = im.copy().load()
    for y in range(h + 2):
        for x in range(w + 2):
            if base[x, y][3]:
                continue
            if any(0 <= x + dx < w + 2 and 0 <= y + dy < h + 2 and base[x + dx, y + dy][3] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                px[x, y] = O
    return im


def background(n):
    """Ciel clair en dégradé (bleu → rose pâle) avec quelques flocons."""
    im = Image.new('RGBA', (n, n))
    px = im.load()
    top, bot = (0x8f, 0xd3, 0xff), (0xff, 0xe4, 0xf0)
    for y in range(n):
        k = y / (n - 1)
        c = tuple(round(top[i] + (bot[i] - top[i]) * k) for i in range(3)) + (255,)
        for x in range(n):
            px[x, y] = c
    return im


def icon(n, scale_frac, maskable=False, round_corners=True):
    im = background(n)
    sp = sprite()
    s = max(1, int(n * scale_frac / sp.width))
    big = sp.resize((sp.width * s, sp.height * s), Image.NEAREST)
    x = (n - big.width) // 2
    y = (n - big.height) // 2 + (0 if maskable else n // 40)
    im.alpha_composite(big, (x, y))
    if round_corners and not maskable:
        r = n // 6
        mask = Image.new('L', (n, n), 0)
        from PIL import ImageDraw
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, n - 1, n - 1), r, fill=255)
        im.putalpha(mask)
    return im


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    icon(192, 0.86).save(OUT / 'icon-192.png')
    icon(512, 0.86).save(OUT / 'icon-512.png')
    # « maskable » : le système découpe l'icône (cercle, carré arrondi…) → dessin dans les 60 % du centre, fond plein
    icon(512, 0.6, maskable=True).save(OUT / 'icon-maskable-512.png')
    icon(180, 0.8, round_corners=False).save(OUT / 'apple-touch-icon.png')
    icon(32, 1.0, round_corners=False).save(OUT / 'favicon-32.png')
    print('écrit :', ', '.join(sorted(p.name for p in OUT.glob('*.png'))))
