"""Generate Kolam Studio PNG icons (pure Python, no dependencies).

Run from the project root:  python tools/make-icons.py
"""

import math
import os
import struct
import zlib

BG = (142, 53, 36)
WHITE = (253, 251, 247)

HERE = os.path.dirname(os.path.abspath(__file__))
ICON_DIR = os.path.join(HERE, '..', 'icons')


def new_canvas(size):
    return bytearray(bytes(BG) * (size * size))


def blend(buf, i, color, alpha):
    inv = 1.0 - alpha
    buf[i] = int(buf[i] * inv + color[0] * alpha + 0.5)
    buf[i + 1] = int(buf[i + 1] * inv + color[1] * alpha + 0.5)
    buf[i + 2] = int(buf[i + 2] * inv + color[2] * alpha + 0.5)


def stamp_disc(buf, size, cx, cy, radius, color, alpha=1.0):
    x0 = max(0, int(cx - radius - 1))
    x1 = min(size, int(cx + radius + 2))
    y0 = max(0, int(cy - radius - 1))
    y1 = min(size, int(cy + radius + 2))
    for y in range(y0, y1):
        dy = y + 0.5 - cy
        for x in range(x0, x1):
            dx = x + 0.5 - cx
            coverage = radius + 0.5 - math.hypot(dx, dy)
            if coverage <= 0:
                continue
            blend(buf, (y * size + x) * 3, color, min(1.0, coverage) * alpha)


def draw_ring(buf, size, cx, cy, radius, thickness, color, samples=360):
    step = 2 * math.pi / samples
    for s in range(samples):
        angle = s * step
        stamp_disc(buf, size, cx + math.cos(angle) * radius, cy + math.sin(angle) * radius, thickness / 2, color)


def draw_polyline(buf, size, points, thickness, color, closed=False):
    pts = list(points)
    if closed:
        pts.append(pts[0])
    radius = thickness / 2
    for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
        length = math.hypot(x2 - x1, y2 - y1)
        steps = max(1, int(length / 2))
        for s in range(steps + 1):
            t = s / steps
            stamp_disc(buf, size, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, radius, color)


def draw_icon(size):
    buf = new_canvas(size)
    scale = size / 512.0
    cx = cy = 256.0

    def P(x, y):
        return (x * scale, y * scale)

    thickness = 13 * scale

    # Diamond lattice (outer and inner rotated squares)
    for radius in (185, 126, 68):
        diamond = [P(cx, cy - radius), P(cx + radius, cy), P(cx, cy + radius), P(cx - radius, cy)]
        draw_polyline(buf, size, diamond, thickness, WHITE, closed=True)

    # Petal loops at the eight compass points on the outer diamond
    petal_radius = 185.0
    petal_loop = 37 * scale
    petals = []
    for k in range(8):
        angle = math.radians(45 * k - 90)
        px = cx + petal_radius * math.cos(angle)
        py = cy + petal_radius * math.sin(angle)
        petals.append((px, py))
        draw_ring(buf, size, px * scale, py * scale, petal_loop, thickness, WHITE)

    # Octagon connecting neighbouring petal centres (woven edge)
    draw_polyline(buf, size, [P(x, y) for x, y in petals], thickness, WHITE, closed=True)

    # Pulli dots: inside every petal loop, plus the inner diamond cells
    dot_r = 11 * scale
    for px, py in petals:
        stamp_disc(buf, size, px * scale, py * scale, dot_r, WHITE)
    for dx, dy in (
        (0, -80), (80, 0), (0, 80), (-80, 0),
        (-40, -40), (40, -40), (-40, 40), (40, 40),
        (0, 0),
    ):
        stamp_disc(buf, size, (cx + dx) * scale, (cy + dy) * scale, dot_r, WHITE)

    return buf


def write_png(path, size, rgb):
    raw = bytearray()
    stride = size * 3
    for y in range(size):
        raw.append(0)
        raw.extend(rgb[y * stride:(y + 1) * stride])

    def chunk(kind, data):
        body = kind + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xFFFFFFFF)

    png = (
        b'\x89PNG\r\n\x1a\n'
        + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
        + chunk(b'IDAT', zlib.compress(bytes(raw), 9))
        + chunk(b'IEND', b'')
    )
    with open(path, 'wb') as handle:
        handle.write(png)


def main():
    import sys

    args = sys.argv[1:]
    if args and args[0] == '--android':
        target = args[1] if len(args) > 1 else os.path.join(HERE, '..', 'android', 'app', 'src', 'main', 'res')
        densities = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
        for density, size in densities.items():
            folder = os.path.join(target, f'mipmap-{density}')
            os.makedirs(folder, exist_ok=True)
            write_png(os.path.join(folder, 'ic_launcher.png'), size, draw_icon(size))
        print('wrote Android launcher icons to', target)
        return

    os.makedirs(ICON_DIR, exist_ok=True)
    targets = [
        ('icon-192.png', 192),
        ('icon-512.png', 512),
        ('apple-touch-icon.png', 180),
    ]
    for name, size in targets:
        path = os.path.join(ICON_DIR, name)
        write_png(path, size, draw_icon(size))
        print('wrote', path)


if __name__ == '__main__':
    main()
