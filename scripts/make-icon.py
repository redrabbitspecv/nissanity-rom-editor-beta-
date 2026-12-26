"""Draw the Nissanity icon in the brush-stroke style of the Nissanity logo and write
assets/icon.png and assets/icon.ico.

Pure Python, no extra libraries. Run: python scripts/make-icon.py
"""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets")

INK = (10, 11, 14)          # black brush outline
PAPER_TOP = (250, 252, 255)  # tile ground, top
PAPER_BOT = (190, 200, 214)  # tile ground, bottom
SILVER_TOP = (255, 255, 255)
SILVER_BOT = (171, 182, 196)
RED_TOP = (239, 68, 68)
RED_BOT = (185, 28, 28)

# Every shape is a tapered capsule (x0, y0, r0, x1, y1, r1) in a 24 x 24 box.
# The brush "N": three legs with pointed flick tips at both ends. The main body of each
# leg is thick, the tips taper to a point like a brush stroke.
N_LEFT = [
    (8.8, 3.6, 1.55, 6.6, 18.6, 1.75),
    (8.8, 3.6, 1.10, 10.0, 1.9, 0.18),
    (6.6, 18.6, 1.30, 5.6, 21.2, 0.20),
]
N_DIAG = [
    (8.9, 4.0, 1.45, 16.8, 17.6, 1.60),
]
N_RIGHT = [
    (17.4, 3.6, 1.55, 15.2, 18.6, 1.75),
    (17.4, 3.6, 1.10, 18.6, 1.9, 0.18),
    (15.2, 18.6, 1.30, 14.2, 21.2, 0.20),
]
# Red brush underline under the letters, thin at the left, thick at the right.
UNDERLINE = [
    (3.2, 21.0, 0.40, 20.7, 18.4, 1.00),
]

OUTLINE = 0.80   # black ink around the letters
RED_OUTLINE = 0.62


def capsule_dist(x, y, cap):
    """Distance from (x, y) to the nearest point of the capsule minus its radius there."""
    x0, y0, r0, x1, y1, r1 = cap
    dx = x1 - x0
    dy = y1 - y0
    l2 = dx * dx + dy * dy
    t = 0.0 if l2 == 0 else ((x - x0) * dx + (y - y0) * dy) / l2
    t = min(1.0, max(0.0, t))
    px = x0 + dx * t
    py = y0 + dy * t
    return math.hypot(x - px, y - py) - (r0 + (r1 - r0) * t)


def in_any(x, y, caps, grow=0.0):
    for cap in caps:
        if capsule_dist(x, y, cap) <= grow:
            return True
    return False


def mix(a, b, t):
    return tuple(a[k] + (b[k] - a[k]) * t for k in range(3))


def in_tile(x, y, size, inset=0.0):
    r = 0.215 * size - inset
    cx = min(max(x, r), size - r)
    cy = min(max(y, r), size - r)
    return math.hypot(x - cx, y - cy) <= r


def sample(x, y, size):
    """Return (r, g, b, a) for one point at the working size, composited from the back."""
    if not in_tile(x, y, size):
        return (0.0, 0.0, 0.0, 0.0)
    u = x / size
    v = y / size
    col = mix(PAPER_TOP, PAPER_BOT, v)

    # Red underline with its black ink edge, then the silver brush N on top.
    if in_any(u * 24, v * 24, UNDERLINE, RED_OUTLINE):
        if in_any(u * 24, v * 24, UNDERLINE):
            col = mix(RED_TOP, RED_BOT, (u + v) * 0.5)
        else:
            col = INK
    if in_any(u * 24, v * 24, N_LEFT + N_DIAG + N_RIGHT, OUTLINE):
        if in_any(u * 24, v * 24, N_LEFT + N_DIAG + N_RIGHT):
            col = mix(SILVER_TOP, SILVER_BOT, v)
        else:
            col = INK
    return (col[0], col[1], col[2], 255.0)


def render(n, ss=3):
    """Return n x n RGBA rows, anti-aliased by supersampling."""
    size = n * ss
    rows = []
    for py in range(n):
        row = []
        for px in range(n):
            ar = ag = ab = aa = 0.0
            for sy in range(ss):
                y = py * ss + sy + 0.5
                for sx in range(ss):
                    x = px * ss + sx + 0.5
                    r, g, b, a = sample(x, y, size)
                    ar += r * a
                    ag += g * a
                    ab += b * a
                    aa += a
            k = ss * ss
            if aa == 0:
                row.append((0, 0, 0, 0))
            else:
                row.append((
                    int(ar / aa + 0.5),
                    int(ag / aa + 0.5),
                    int(ab / aa + 0.5),
                    int(aa / k + 0.5),
                ))
        rows.append(row)
    return rows


def shrink(rows, n):
    """Area-average a square RGBA image down or up to n x n."""
    src = len(rows)
    if src == n:
        return rows
    out = []
    for py in range(n):
        y0 = py * src / n
        y1 = (py + 1) * src / n
        row = []
        for px in range(n):
            x0 = px * src / n
            x1 = (px + 1) * src / n
            ar = ag = ab = aa = w = 0.0
            for sy in range(int(y0), min(src, int(math.ceil(y1)))):
                wy = min(y1, sy + 1) - max(y0, sy)
                if wy <= 0:
                    continue
                for sx in range(int(x0), min(src, int(math.ceil(x1)))):
                    wx = min(x1, sx + 1) - max(x0, sx)
                    if wx <= 0:
                        continue
                    wt = wx * wy
                    r, g, b, a = rows[sy][sx]
                    ar += r * a * wt
                    ag += g * a * wt
                    ab += b * a * wt
                    aa += a * wt
                    w += wt
            if aa > 0:
                row.append((int(ar / aa + 0.5), int(ag / aa + 0.5), int(ab / aa + 0.5), int(aa / w + 0.5)))
            else:
                row.append((0, 0, 0, 0))
        out.append(row)
    return out


def png_bytes(rows):
    n = len(rows)
    raw = b"".join(b"\x00" + b"".join(struct.pack("4B", *p) for p in row) for row in rows)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def dib(rows):
    """32-bit BMP image for an ICO file."""
    n = len(rows)
    px = bytearray()
    for row in reversed(rows):
        for r, g, b, a in row:
            px += bytes((b, g, r, a))
    mask_row = ((n + 31) // 32) * 4
    mask = bytes(mask_row * n)
    header = struct.pack("<IiiHHIIiiII", 40, n, n * 2, 1, 32, 0, len(px) + len(mask), 0, 0, 0, 0)
    return header + bytes(px) + mask


def ico_bytes(masters, sizes):
    imgs = [(n, dib(masters[n])) for n in sizes]
    out = struct.pack("<HHH", 0, 1, len(imgs))
    offset = 6 + 16 * len(imgs)
    for n, data in imgs:
        dim = 0 if n >= 256 else n
        out += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    return out + b"".join(d for _, d in imgs)


def main():
    os.makedirs(OUT, exist_ok=True)
    # Draw the 256 icon once, then shrink it for the smaller sizes.
    master = render(256, ss=2)
    rows = [master]
    for n in (128, 64, 48, 32, 16):
        rows.append(shrink(master, n))
    by_size = dict(zip([256, 128, 64, 48, 32, 16], rows))
    with open(os.path.join(OUT, "icon.png"), "wb") as f:
        f.write(png_bytes(by_size[256]))
    with open(os.path.join(OUT, "icon.ico"), "wb") as f:
        f.write(ico_bytes(by_size, [16, 32, 48, 64, 128, 256]))
    print("Wrote assets/icon.png and assets/icon.ico")


if __name__ == "__main__":
    main()
