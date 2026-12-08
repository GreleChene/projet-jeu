"""Gardiens : un vrai look de boss (cornes, armure, cristaux, flammes, yeux qui brillent).
Chaque gardien reprend la silhouette du monstre de sa famille, en plus grand et bien plus chargé,
pour ne jamais être confondu avec les monstres ordinaires de sa zone."""
from gen import C


class CS(C):
    """Toile décalée : on dessine dans les coordonnées du monstre de base, la toile ajoute la marge (cornes, couronne…)."""
    def __init__(s, w, h, ox=0, oy=0):
        super().__init__(w, h, oy); s.ox = ox
    def px(s, x, y, ch): C.px(s, x + s.ox, y, ch)
    def recolor(s, frm, to, cond): C.recolor(s, frm, to, lambda x, y: cond(x - s.ox, y))


def spike(c, x0, x1, tip, base, top, col, hi=None, sh=None):
    """Pointe (cristal, corne, os) : triangle avec un reflet à gauche et une ombre à droite."""
    c.poly([(x0, base), (tip, top), (x1, base)], col)
    if hi: c.line(tip, top + 1, (x0 + tip) / 2 + 0.5, base - 1, hi)
    if sh: c.line(tip + 1, top + 2, (x1 + tip) / 2, base - 1, sh)


def crop(frames):
    """Retire les lignes vides en haut et en bas et les colonnes vides à gauche (même cadre pour toutes les images) :
    les pieds touchent le bas du sprite et la hauteur `h` de export.py correspond au dessin."""
    solid = lambda ch: ch not in ' .'
    ys = [y for fr in frames for y, r in enumerate(fr) if any(solid(ch) for ch in r)]
    xs = [x for fr in frames for r in fr for x, ch in enumerate(r) if solid(ch)]
    top, bot, left = min(ys), max(ys), min(xs)
    return [[r[left:].rstrip() for r in fr[top:bot + 1]] for fr in frames]


def seam(c, x0, y0, x1, y1, col='x'):
    """Couture : un trait et de petits points de part et d'autre."""
    c.line(x0, y0, x1, y1, col)
    n = int(max(abs(x1 - x0), abs(y1 - y0)))
    for i in range(1, n, 2):
        x = x0 + (x1 - x0) * i / n; y = y0 + (y1 - y0) * i / n
        c.px(x, y - 1, col); c.px(x, y + 1, col)


# ---------------------------------------------------------------- Araignée reine (caverne, poison)
SPQ_PAL = {'F': '#2e2240', 'f': '#1a1226', 'L': '#4d3a6a', 'P': '#9dff3a', 'p': '#4fa81a', 'W': '#efe6cf', 'w': '#b8ac90',
           'x': '#0a0608', 'C': '#ecd4ff', 'c': '#a060f0', 'E': '#c6ff5e', 'V': '#e8ff6a', 'k': '#120c0a'}
def spider_queen(frame=0):
    c = C(54, 32)
    k = frame % 2
    def legs(far):
        col = 'f' if far else 'F'
        for i in range(4):
            bx, by = 33 - i * 2.5, 19
            fx = [53, 45, 11, 2][i] + (-2 if far else 0) + ((k + i) % 2) * 2 - 1
            kx = bx + (fx - bx) * 0.5; ky = 3 + (1 if i in (1, 2) else 0) + ((k + i) % 2) + (2 if far else 0)
            c.line(bx, by, kx, ky, col, 2); c.line(kx, ky, fx, 31, col, 1 if far else 2)
            c.px(kx, ky - 1, 'p' if far else 'P')  # ergot venimeux au genou
    legs(True)
    # abdomen énorme, marqué d'un crâne
    c.ell(15, 19, 12.5, 9.5, 'F'); c.recolor('F', 'L', lambda x, y: y <= 13 and x <= 16)
    c.ell(14, 18, 4.2, 3.4, 'W'); c.rect(12, 20, 5, 3, 'W'); c.recolor('W', 'w', lambda x, y: y >= 22)
    c.rect(12, 17, 2, 2, 'x'); c.rect(15, 17, 2, 2, 'x'); c.px(12, 17, 'P'); c.px(15, 17, 'P')
    c.px(14, 20, 'x'); c.px(13, 22, 'x'); c.px(15, 22, 'x')
    for (x, y) in ((6, 15), (5, 21), (9, 26), (22, 13), (25, 21), (20, 27), (8, 12)): c.px(x, y, 'P'); c.px(x + 1, y, 'p')
    legs(False)
    # céphalothorax, tête et couronne de cristaux
    c.ell(31, 19, 6, 5, 'F'); c.recolor('F', 'L', lambda x, y: x >= 28 and y <= 16)
    c.ell(37, 20, 4.5, 4, 'F'); c.recolor('F', 'L', lambda x, y: x >= 36 and y <= 17)
    for (x, h) in ((26, 4), (29, 7), (32, 10), (35, 6)): spike(c, x - 1.5, x + 1.5, x, 16, 16 - h, 'c', 'C')
    for (x, y) in ((37, 18), (39, 18), (41, 19), (38, 20), (40, 20), (36, 19)): c.px(x, y, 'E')
    o = 2 if frame == 2 else 0
    c.line(40, 23, 42 + o, 27, 'W'); c.line(38, 23, 38 + o // 2, 27, 'W')
    if frame == 2: c.px(42 + o, 28, 'V'); c.px(39, 28, 'V')
    return c.rows()


# ---------------------------------------------------------------- Golems (caverne) : de givre ancien, d'obsidienne
def golem_body(c, frame, crystals=True):
    """Corps du golem (mêmes coordonnées que le golem ordinaire)."""
    st = frame % 2
    c.rect(11, 28 + st, 7, 11 - st, 'r'); c.rect(22, 28 - st, 7, 11 + st, 'r')
    c.rect(10, 37, 9, 3, 'd'); c.rect(21, 37, 9, 3, 'd')
    c.poly([(5, 12), (10, 11), (10, 28), (8, 30), (3, 29)], 'r'); c.poly([(1, 28), (9, 28), (9, 34), (1, 34)], 'd')
    c.poly([(8, 10), (16, 6), (27, 6), (33, 10), (34, 20), (30, 29), (10, 29), (6, 20)], 'R')
    c.recolor('R', 'T', lambda x, y: y <= 9 or (x <= 10 and y <= 20))
    c.recolor('R', 'r', lambda x, y: x >= 29 or y >= 26)
    for (x0, y0, x1, y1) in [(12, 12, 15, 17), (25, 9, 23, 14), (28, 20, 31, 24), (11, 22, 14, 25)]: c.line(x0, y0, x1, y1, 'd')
    for (x0, y0, x1, y1) in [(20, 8, 19, 15), (19, 15, 22, 21), (22, 21, 20, 27), (19, 15, 15, 19), (22, 21, 26, 18)]: c.line(x0, y0, x1, y1, 'G')
    c.rect(19, 16, 3, 3, 'G'); c.px(20, 17, 'g')
    if crystals:
        for (x, h) in ((10, 7), (13, 5), (29, 6), (32, 4)): c.poly([(x - 1, 10), (x, 10 - h), (x + 2, 10)], 'T')
    c.poly([(16, 6), (17, 1), (25, 1), (26, 6)], 'r'); c.recolor('r', 'T', lambda x, y: y <= 2)
    c.line(19, 4, 24, 4, 'G'); c.px(23, 4, 'g')


def golem_arm(c, frame):
    up = 4 if frame == 2 else 0
    c.poly([(30, 12), (36, 12), (37, 27 - up), (32, 28 - up), (30, 20)], 'R'); c.recolor('R', 'r', lambda x, y: x >= 35)
    c.poly([(30, 27 - up), (39, 27 - up), (39, 34 - up), (30, 34 - up)], 'r'); c.line(31, 30 - up, 38, 30 - up, 'd')
    return up


GOLF_PAL = {'R': '#7cb8e8', 'r': '#4f88b8', 'T': '#c8eaff', 'd': '#2a557a', 'G': '#8ff0ff', 'g': '#f4ffff', 'k': '#120c0a',
            'M': '#f4fbff', 'I': '#4aa8e8', 'i': '#2a6fae'}
def golem_frost(frame=0):
    c = CS(48, 50, 4, 10)
    # grands cristaux de glace qui sortent du dos
    for (x0, x1, tip, top) in ((-3, 4, 0, -7), (2, 10, 6, -10), (25, 33, 29, -10), (31, 38, 36, -5)):
        spike(c, x0, x1, tip, 12, top, 'I', 'T', 'i')
    golem_body(c, frame)
    # neige sur les épaules
    c.rect(7, 9, 5, 1, 'M'); c.rect(27, 9, 5, 1, 'M')
    # couronne de glace
    for (x, h) in ((17, 3), (19, 5), (21, 7), (23, 5), (25, 3)): spike(c, x - 1, x + 1, x, 2, 2 - h, 'T', 'g')
    # barbe de givre (stalactites sous la tête)
    for (x, L) in ((17, 3), (19, 5), (21, 6), (23, 4)):
        c.line(x, 7, x, 7 + L, 'g'); c.line(x + 1, 7, x + 1, 6 + L, 'I')
    up = golem_arm(c, frame)
    # pointes de glace sur le poing
    for x in (31, 34, 37): spike(c, x - 1, x + 1, x, 27 - up, 24 - up, 'T', 'g')
    return c.rows()


GOLL_PAL = {'R': '#3a2f3e', 'r': '#251c28', 'T': '#5a4a5e', 'd': '#120c14', 'G': '#ff7a1a', 'g': '#ffe14a', 'k': '#120c0a',
            'M': '#ff3d1a', 'A': '#8a8f9c', 'a': '#50545e', 'Q': '#c4c8d0', 'H': '#d8ccb0', 'h': '#8a7e66', 'O': '#ffb02e'}
def golem_lava(frame=0):
    c = CS(50, 50, 5, 10)
    golem_body(c, frame, crystals=False)
    # coulées de lave et braises
    for (x, y) in ((15, 20), (26, 25), (13, 27), (24, 13)): c.px(x, y, 'M'); c.px(x, y + 1, 'G')
    for (x0, y0, x1, y1) in [(12, 30, 13, 35), (25, 30, 24, 36)]: c.line(x0, y0, x1, y1, 'G')
    # ceinture de forgeron
    c.rect(9, 25, 23, 2, 'a'); c.rect(18, 25, 4, 2, 'O'); c.px(19, 25, 'g')
    # épaulières de métal rivetées
    c.poly([(2, 11), (7, 6), (14, 7), (15, 12), (11, 15), (4, 15)], 'A')
    c.recolor('A', 'a', lambda x, y: y >= 13 or x <= 4); c.recolor('A', 'Q', lambda x, y: y <= 7)
    for (x, y) in ((6, 10), (10, 9), (8, 13)): c.px(x, y, 'a')
    # cornes recourbées
    c.line(17, 4, 13, 2, 'H', 2); c.line(13, 2, 11, -2, 'H', 2); c.line(11, -2, 12, -5, 'H'); c.px(12, -6, 'h')
    c.line(25, 4, 29, 2, 'H', 2); c.line(29, 2, 31, -2, 'H', 2); c.line(31, -2, 30, -5, 'H'); c.px(30, -6, 'h')
    c.px(15, 3, 'h'); c.px(27, 3, 'h')
    up = golem_arm(c, frame)
    c.poly([(27, 9), (33, 7), (39, 10), (39, 15), (34, 16), (29, 13)], 'A')
    c.recolor('A', 'a', lambda x, y: y >= 14 or x >= 38); c.recolor('A', 'Q', lambda x, y: y <= 8)
    for (x, y) in ((31, 10), (35, 10), (36, 13)): c.px(x, y, 'a')
    # poing-marteau cerclé de fer
    c.rect(30, 29 - up, 10, 2, 'A'); c.px(32, 29 - up, 'Q'); c.px(37, 29 - up, 'Q')
    return c.rows()


# ---------------------------------------------------------------- Loup alpha (forêt, givre)
WOLFA_PAL = {'F': '#55504a', 'f': '#2f2b28', 'L': '#857d72', 'k': '#1a1412', 'E': '#7fe8ff', 'W': '#efe6cf', 'w': '#b8ac90',
             'r': '#7a2030', 'N': '#1f1c1a', 'M': '#3a3530', 'm': '#24201d', 'H': '#f0e6cc', 'h': '#b8a888', 'S': '#d88a8a',
             'I': '#d8f4ff', 'x': '#0a0608'}
def wolf_alpha(frame=0):
    from s_beasts import legs4
    c = CS(50, 32, 3, 6)
    # queue touffue au bout givré
    c.poly([(1, 9), (7, 6), (11, 8), (8, 12), (2, 13)], 'F'); c.poly([(-2, 11), (3, 10), (4, 13), (0, 14)], 'I')
    c.line(4, 8, 9, 8, 'f')
    legs4(c, frame, 12, 29, 15, 'N', 'F')
    c.ell(19, 12, 11, 5.2, 'F'); c.ell(29, 12, 5.5, 5.8, 'F')
    c.recolor('F', 'f', lambda x, y: y <= 8)
    c.recolor('F', 'L', lambda x, y: y >= 16 or (x >= 30 and y >= 12))
    for x in range(11, 27, 3): spike(c, x, x + 2, x + 1, 8, 2 + (x % 2), 'f'); c.px(x + 1, 2 + (x % 2), 'I')
    c.ell(12, 13, 4.5, 4.5, 'F'); c.recolor('F', 'f', lambda x, y: y <= 9)
    # cicatrices
    c.line(15, 10, 19, 15, 'S'); c.line(19, 10, 22, 14, 'S')
    # crinière sombre et hérissée, pointes givrées
    c.poly([(21, 8), (22, 3), (24, -2), (26, 1), (28, -4), (30, 0), (32, -3), (33, 2), (35, 4), (34, 10), (33, 15), (30, 18), (26, 17), (23, 13)], 'M')
    c.recolor('M', 'm', lambda x, y: y >= 12 or x <= 23)
    for (x, y) in ((24, -2), (28, -4), (32, -3), (22, 3)): c.px(x, y, 'I'); c.px(x, y + 1, 'I')
    # tête
    j = 1 if frame == 2 else 0
    c.poly([(30, 7), (34, 4), (38, 5), (42, 8), (43, 10), (38, 11), (32, 12), (29, 11)], 'F')
    c.recolor('F', 'L', lambda x, y: x >= 36 and y >= 10)
    c.poly([(35, 11), (42, 11 + j), (36, 13 + j)], 'f')
    c.line(36, 10 + j, 42, 10 + j, 'r')
    for x in (37, 39, 41): c.px(x, 10, 'W'); c.px(x, 11 + j, 'W')
    c.px(38, 12 + j, 'W'); c.px(38, 13 + j, 'W')  # grand croc
    c.rect(42, 8, 2, 2, 'k')
    c.px(36, 7, 'E'); c.px(37, 7, 'E'); c.px(37, 6, 'E'); c.line(35, 6, 38, 5, 'k')
    c.line(35, 4, 38, 9, 'S')  # balafre sur l'œil
    # grandes cornes recourbées vers l'arrière
    c.line(36, 4, 35, 0, 'h', 2); c.line(35, 0, 32, -3, 'h'); c.px(31, -4, 'h')
    c.line(34, 5, 31, 1, 'H', 2); c.line(31, 1, 27, -1, 'H', 2); c.line(27, -1, 24, -1, 'H'); c.px(23, 0, 'H')
    c.line(32, 3, 28, 1, 'h')
    return c.rows()


# ---------------------------------------------------------------- Tréant colossal (forêt, terre)
TREB_PAL = {'B': '#5a4a31', 'b': '#3a2d1d', 'l': '#76603e', 'x': '#0b0705', 'G': '#ffb02e', 'g': '#fff2a0', 'L': '#24563a',
            'K': '#3a7a52', 'k': '#123a22', 'S': '#7e7b86', 's': '#55525e', 'M': '#4f7a32', 'U': '#d8443a', 'u': '#f3ead7', 'Y': '#ffd23f'}
def treant_colossal(frame=0):
    c = CS(54, 66, 4, 10)
    st = frame % 2
    up = 6 if frame == 2 else 0
    # couronne de branches, aux bourgeons dorés (derrière le feuillage)
    for (pts, w) in (([(22, 4), (19, -4), (16, -8)], 2), ([(19, -4), (21, -9)], 1), ([(28, 4), (28, -6), (26, -10)], 2),
                     ([(28, -6), (31, -9)], 1), ([(34, 4), (38, -4), (41, -9)], 2), ([(38, -4), (42, -5)], 1)):
        for a, b in zip(pts, pts[1:]): c.line(a[0], a[1], b[0], b[1], 'b', w)
    for (x, y) in ((16, -9), (21, -10), (26, -11), (31, -10), (41, -10), (43, -6)): c.px(x, y, 'Y'); c.px(x, y + 1, 'G')
    # ramure arrière et feuillage
    c.line(15, 14, 8, 6, 'b', 3); c.line(8, 6, 4, 4, 'b', 2)
    for (x, y, r) in ((5, 4, 5), (12, 2, 4)): c.ell(x, y + 3, r, r * 0.8, 'k')
    c.line(13, 17, 7, 28, 'b', 4); c.line(7, 28, 6, 38, 'b', 3)
    for dx in (-2, 0, 2): c.line(6, 38, 6 + dx, 42, 'b')
    c.line(17, 38, 15 + st, 50, 'b', 5); c.line(27, 38, 29 - st, 50, 'B', 5)
    for x0 in (15 + st, 29 - st):
        c.rect(x0 - 3, 46, 7, 2, 'S'); c.px(x0, 46, 'G')
        for dx in (-4, -1, 2, 4): c.line(x0, 51, x0 + dx, 55, 'b')
    # tronc
    c.poly([(16, 38), (14, 28), (11, 18), (14, 13), (22, 10), (31, 11), (35, 17), (32, 28), (30, 38)], 'B')
    c.recolor('B', 'l', lambda x, y: x <= 15)
    c.recolor('B', 'b', lambda x, y: x >= 31)
    for x in (17, 21, 25, 29): c.line(x, 14, x + (1 if x % 2 else -1), 37, 'b')
    # rochers incrustés
    c.ell(16, 31, 2.5, 2, 'S'); c.px(15, 30, 'u'); c.ell(30, 23, 2, 2.5, 's')
    # runes dorées et cœur
    c.text(19, 23, ['G.G', 'GGG', '.G.', '.G.'])
    c.text(24, 29, ['GG', 'G.', 'GG', '.G'])
    c.rect(22, 18, 3, 3, 'G'); c.px(23, 19, 'g')
    # mousse et champignons
    for (x, y) in ((14, 14), (16, 13), (31, 13), (17, 36)): c.rect(x, y, 3, 1, 'M')
    for (x, y) in ((13, 12), (32, 11)):
        c.line(x, y + 1, x, y + 2, 'u'); c.ell(x, y, 2.4, 1.4, 'U'); c.px(x - 1, y - 1, 'u'); c.px(x + 1, y, 'u')
    # visage
    c.poly([(22, 14), (31, 13), (29, 16), (23, 16)], 'x')
    c.px(24, 14, 'G'); c.px(28, 14, 'G'); c.px(24, 15, 'g'); c.px(28, 15, 'G')
    c.line(24, 19, 29, 18, 'x')
    # ramure avant feuillue
    c.line(25, 11, 25, 4, 'B', 3); c.line(30, 12, 37, 5, 'B', 3); c.line(37, 5, 41, 4, 'B', 2)
    for (x, y, r) in ((24, 3, 5), (35, 3, 4.5), (42, 5, 4), (30, 6, 3.2)):
        c.ell(x, y, r, r * 0.8, 'L'); c.px(x - 1, int(y - r * 0.4), 'K'); c.px(x + 1, int(y - r * 0.2), 'K')
    for (x, y) in ((22, 1), (36, 2), (43, 4)): c.px(x, y, 'Y')
    # bras avant
    c.line(32, 17, 39, 27 - up, 'B', 5); c.line(39, 27 - up, 40, 37 - up, 'B', 4)
    for dx in (-3, -1, 1, 3): c.line(40, 37 - up, 40 + dx, 42 - up, 'b')
    c.ell(38, 25 - up, 1.6, 1.4, 'G')
    return c.rows()


# ---------------------------------------------------------------- Abomination (forêt, poison)
ABOM_PAL = {'F': '#4f6e2a', 'f': '#344a1a', 'L': '#6e8f44', 'P': '#3a3448', 'p': '#262230', 'T': '#6b5f6e', 't': '#4a404e',
            'x': '#0a0608', 'E': '#d8ff6a', 'W': '#e8dcc0', 'w': '#a89c80', 'r': '#5a1a24', 'V': '#9dff3a', 'v': '#4f9420'}
def abomination(frame=0):
    c = CS(48, 56, 4, 6)
    st = frame % 2
    up = 5 if frame == 2 else 0
    # os qui percent le dos (derrière)
    for (x0, x1, tip, base, top) in ((6, 12, 5, 16, 6), (10, 16, 11, 14, 2), (15, 20, 17, 13, 4), (2, 8, 1, 22, 15)):
        spike(c, x0, x1, tip, base, top, 'W', None, 'w')
    c.line(15, 32, 12 - st, 46, 'p', 5); c.line(23, 32, 26 + st, 46, 'P', 5)
    c.rect(8 - st, 46, 8, 2, 'x'); c.rect(23 + st, 46, 8, 2, 'x')
    c.line(13, 16, 7, 27, 'f', 4); c.line(7, 27, 11, 33, 'f', 3)
    for dy in (0, 2): c.line(10, 33 + dy, 12, 35 + dy, 'W')
    # torse bossu
    c.poly([(9, 14), (14, 10), (26, 12), (30, 20), (28, 31), (12, 32), (8, 22)], 'F')
    c.recolor('F', 'f', lambda x, y: x >= 26)
    c.recolor('F', 'L', lambda x, y: x <= 11)
    c.ell(19, 22, 4, 5, 'r')
    for y in (19, 21, 23, 25): c.line(16, y, 22, y, 'W')
    # coutures
    seam(c, 10, 17, 16, 15); seam(c, 23, 26, 28, 22); seam(c, 12, 28, 17, 29)
    # pustules toxiques
    for (x, y) in ((13, 21), (25, 16), (11, 25), (27, 28)): c.ell(x, y, 1.6, 1.6, 'v'); c.px(x, y, 'V')
    c.poly([(11, 30), (28, 30), (27, 35), (22, 34), (19, 36), (15, 34), (11, 35)], 'T'); c.recolor('T', 't', lambda x, y: y >= 34)
    # tête basse
    c.ell(25, 10, 5.5, 5, 'F'); c.recolor('F', 'f', lambda x, y: y >= 13 and x >= 22)
    c.rect(24, 9, 2, 2, 'x'); c.rect(28, 9, 2, 2, 'x'); c.px(24, 9, 'E'); c.px(28, 9, 'E')
    c.rect(24, 13, 6, 2, 'x'); c.px(25, 13, 'W'); c.px(27, 13, 'W'); c.px(29, 13, 'W'); c.px(26, 14 + (frame == 2), 'W')
    seam(c, 21, 7, 27, 5)
    # bras difforme, griffes d'os
    c.line(26, 16, 34, 19 - up, 'F', 6); c.line(34, 19 - up, 38, 22 - up, 'F', 5)
    c.ell(31, 17 - up / 2, 1.5, 1.5, 'v'); c.px(31, 17 - up / 2, 'V')
    for dy in (-2, 0, 2, 4): c.line(39, 21 - up + dy, 42, 23 - up + dy, 'W')
    return c.rows()


# ---------------------------------------------------------------- Crapaud-roi (clairière, poison)
TOADK_PAL = {'F': '#3f8a1e', 'f': '#24601a', 'L': '#d8e0a0', 'k': '#120c0a', 'Y': '#e8c83a', 'w': '#1a4010', 'T': '#d8506a',
             'V': '#9dff3a', 'K': '#b8252e', 'Q': '#7a141c', 'W': '#f3ead7', 'x': '#1a1010', 'O': '#ffd23f', 'o': '#c98a1a',
             'R': '#e8302a', 'B': '#3aa0ff'}
def toad_king(frame=0):
    c = CS(46, 34, 3, 10)
    b = frame % 2
    c.poly([(3, 23), (1, 16), (6, 13), (12, 20), (10, 23)], 'f')
    c.ell(18, 15 - b * 0.3, 15, 8.5 + b * 0.3, 'F')
    c.recolor('F', 'L', lambda x, y: y >= 18 and x >= 12)
    for (x, y) in ((22, 11), (26, 12), (30, 13), (24, 15)): c.rect(x, y, 2, 2, 'w'); c.px(x, y, 'V')
    # cape royale à col d'hermine
    c.poly([(16, 7), (18, 10), (14, 15), (8, 19), (1, 21), (0, 14), (4, 9)], 'K')
    c.recolor('K', 'Q', lambda x, y: x <= 4 or y >= 18)
    c.line(4, 9, 16, 6, 'W', 2)
    for x in (6, 10, 14): c.px(x, 8 - (x - 6) * 0.25, 'x')
    # bouche, langue à l'attaque, gorge
    c.line(17, 17, 33, 16, 'k')
    if frame == 2: c.line(33, 16, 40, 14, 'T', 2); c.px(41, 14, 'T')
    # yeux et couronne entre eux
    for ex in (19, 30):
        c.ell(ex, 7, 3.2, 3, 'F'); c.ell(ex, 7, 2.2, 2, 'Y'); c.line(ex - 1, 7, ex + 2, 7, 'k')
    c.rect(22, 2, 6, 3, 'O'); c.recolor('O', 'o', lambda x, y: y >= 4)
    for (x0, tip, x1, top) in ((22, 22, 23.5, -1), (23.5, 25, 26.5, -2), (26.5, 27, 28, -1)): c.poly([(x0, 2), (tip, top), (x1, 2)], 'O')
    c.px(25, -2, 'W'); c.px(23, 3, 'R'); c.px(25, 3, 'B'); c.px(27, 3, 'R')
    c.poly([(26, 20), (30, 23), (24, 23)], 'f')
    c.px(31, 18 + frame % 2, 'V')
    return c.rows()


# ---------------------------------------------------------------- Salamandre ancienne (clairière, feu)
SALAA_PAL = {'F': '#ff5a1a', 'f': '#a8361a', 'd': '#5a1e0c', 'L': '#ffd23f', 'O': '#ff3d1a', 'Y': '#fff2a0', 'k': '#120c0a',
             'E': '#ffe14a', 'H': '#e8d8b0', 'h': '#a89070'}
def salamander_ancient(frame=0):
    c = CS(54, 30, 3, 9)
    w = frame % 2
    # queue terminée par une flamme
    c.line(14, 13, 6, 12 + w, 'f', 3); c.line(6, 12 + w, 1, 9 + 2 * w, 'f', 2)
    c.poly([(1, 8 + 2 * w), (-3, 3 + 2 * w), (-1, 7 + 2 * w), (-3, 10 + 2 * w), (2, 11 + 2 * w)], 'O'); c.px(-1, 8 + 2 * w, 'L')
    g = [1, -1][frame % 2]
    for (x, d, col) in ((15, g, 'd'), (29, -g, 'd')): c.line(x, 15, x - 3 + d, 19, col, 2); c.line(x - 3 + d, 19, x - 2 + d, 21, col, 2)
    c.ell(22, 13, 10.5, 4.8, 'F'); c.recolor('F', 'f', lambda x, y: y <= 10)
    c.line(14, 16, 31, 16, 'L'); c.line(16, 17, 29, 17, 'Y')
    # fissures de magma
    for (x0, y0, x1, y1) in [(14, 12, 17, 14), (17, 14, 20, 12), (20, 12, 23, 14), (23, 14, 26, 12), (26, 12, 29, 14)]: c.line(x0, y0, x1, y1, 'L')
    # grande crête de flammes
    for i, x in enumerate(range(12, 25, 3)):
        h = (7, 9, 10, 9, 7)[i] + (i + frame) % 2
        c.poly([(x - 1, 10), (x + 1, 10 - h), (x + 3, 10)], 'O')
        c.poly([(x, 10), (x + 1, 13 - h), (x + 2, 10)], 'L'); c.px(x + 1, 9, 'Y')
    for (x, d, col) in ((17, -g, 'F'), (31, g, 'F')): c.line(x, 16, x + 3 + d, 19, col, 2); c.line(x + 3 + d, 19, x + 4 + d, 21, col, 2)
    # tête cornue
    c.poly([(30, 10), (38, 10), (44, 13), (38, 17), (31, 16)], 'F'); c.recolor('F', 'f', lambda x, y: x >= 30 and y <= 11)
    c.line(37, 10, 36, 6, 'h', 2); c.line(36, 6, 34, 4, 'h'); c.px(33, 3, 'h')
    c.line(35, 11, 32, 7, 'H', 2); c.line(32, 7, 29, 5, 'H'); c.px(28, 5, 'H')
    c.px(37, 12, 'E'); c.px(38, 12, 'E'); c.line(36, 11, 39, 11, 'k')
    if frame == 2:
        c.line(37, 14, 44, 13, 'k'); c.poly([(44, 12), (50, 9), (49, 13), (51, 16), (44, 15)], 'O'); c.line(45, 13, 49, 12, 'L')
    else: c.line(36, 14, 44, 13, 'k')
    return c.rows()


# ---------------------------------------------------------------- Phénix noir (clairière, feu, volant)
PHXN_PAL = {'B': '#2a1a20', 'b': '#140c10', 'O': '#ff3d1a', 'o': '#ff8a1a', 'Y': '#ffd23f', 'y': '#fff2a0', 'A': '#c9a040',
            'E': '#ffe14a', 'R': '#7a1a1a'}
def phoenix_dark(frame=0):
    c = CS(54, 44, 5, 5)
    upw = frame % 2 == 0
    # aile arrière, bordée de feu
    if upw:
        c.poly([(16, 14), (8, 0), (0, -4), (4, 3), (-2, 5), (10, 16)], 'b'); c.line(8, 0, 0, -4, 'O'); c.line(-2, 5, 4, 3, 'o')
    else:
        c.poly([(16, 15), (6, 26), (-2, 32), (4, 23), (-2, 21), (11, 14)], 'b'); c.line(6, 26, -2, 32, 'O'); c.line(-2, 21, 4, 23, 'o')
    # longue queue de flammes
    for i, (L, col) in enumerate(((20, 'R'), (22, 'O'), (19, 'o'), (14, 'Y'))):
        c.poly([(12, 16 + i), (12 - L, 20 + i * 3), (12 - L + 6, 20 + i * 3), (12, 19 + i)], col)
    c.ell(20, 17, 9.5, 6, 'B'); c.recolor('B', 'b', lambda x, y: y >= 20)
    for (x0, y0, x1, y1) in [(13, 17, 18, 14), (18, 14, 25, 16), (16, 20, 22, 19)]: c.line(x0, y0, x1, y1, 'O')
    # aile avant, plumes de feu
    if upw:
        c.poly([(18, 15), (23, 0), (31, -4), (29, 2), (36, 1), (33, 7), (39, 8), (25, 17)], 'B')
        for (x, y, col) in ((23, 1, 'O'), (31, -4, 'Y'), (36, 1, 'O'), (39, 8, 'o'), (29, 2, 'o'), (33, 7, 'O')): c.px(x, y, col)
        c.line(23, 0, 31, -4, 'O')
    else:
        c.poly([(18, 18), (23, 30), (31, 36), (29, 29), (36, 31), (33, 25), (39, 24), (26, 17)], 'B')
        for (x, y, col) in ((23, 30, 'O'), (31, 36, 'Y'), (36, 31, 'O'), (39, 24, 'o'), (29, 29, 'o'), (33, 25, 'O')): c.px(x, y, col)
        c.line(23, 30, 31, 36, 'O')
    # tête et crête de flammes en couronne
    c.ell(30, 12, 4.8, 4.2, 'B')
    c.poly([(34, 11), (40, 13), (34, 15)], 'A')
    c.px(31, 11, 'E'); c.px(32, 11, 'y'); c.px(31, 10, 'O')
    for i, h in enumerate((6, 9, 11, 8, 5)): c.line(25 + i * 2, 9, 24 + i * 2, 9 - h, 'OYOYO'[i]); c.px(24 + i * 2, 9 - h, 'y' if i % 2 else 'Y')
    # braises autour
    for (x, y) in ((2, 12), (40, 2), (44, 18), (8, 30)) if upw else ((4, 10), (42, 4), (45, 20), (10, 33)): c.px(x, y, 'Y')
    return c.rows()
