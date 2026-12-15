"""Generate Kolam Studio PNG icons (pure Python, no dependencies).

Run from the project root:  python tools/make-icons.py
"""

import math
import os
import struct
import zlib

BG = (13, 15, 20)
CYAN = (0, 229, 255)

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


def draw_icon(size):
    buf = new_canvas(size)
    scale = size / 512.0

    # pulli dot grid
    spacing = 73 * scale
    dot = 4 * scale
    for gy in range(1, 7):
        for gx in range(1, 7):
            stamp_disc(buf, size, gx * spacing, gy * spacing, dot, CYAN, 0.22)

    # four petal loops
    center = size / 2
    offset = 72 * scale
    radius = 104 * scale
    thickness = 10 * scale
    for dx, dy in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
        draw_ring(buf, size, center + dx * offset, center + dy * offset, radius, thickness, CYAN)

    # centre dot
    stamp_disc(buf, size, center, center, 14 * scale, CYAN)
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
