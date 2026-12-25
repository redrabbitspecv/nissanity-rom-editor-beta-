"""Draw the Nissanity icon and write assets/icon.png and assets/icon.ico.

Pure Python, no extra libraries. Run: python scripts/make-icon.py
"""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets")

C0 = (239, 68, 68)    # #ef4444
C1 = (185, 28, 28)    # #b91c1c

# White rabbit head: two ears and the head, in a 24 x 24 viewBox.
# Each shape is (cx, cy, rx, ry, angle_deg).
RABBIT = [
    (8.7, 6.3, 2.0, 5.3, -13),   # left ear
    (15.3, 6.3, 2.0, 5.3, 13),   # right ear
    (12.0, 15.7, 6.1, 5.3, 0),   # head
]


def in_ellipse(x, y, shape, size):
    cx, cy, rx, ry, ang = shape
    k = size / 24
    cx *= k
    cy *= k
    rx *= k
    ry *= k
    a = math.radians(ang)
    dx = x - cx
    dy = y - cy
    u = dx * math.cos(a) + dy * math.sin(a)
    v = -dx * math.sin(a) + dy * math.cos(a)
    return (u / rx) ** 2 + (v / ry) ** 2 <= 1.0


def render(n, ss=4):
    """Return n x n RGBA rows, anti-aliased by supersampling."""
    size = n * ss
    r = 0.22 * size
    rows = []
    for py in range(n):
        row = []
        for px in range(n):
            acc = [0.0, 0.0, 0.0]
            cover = 0
            for sy in range(ss):
                y = py * ss + sy + 0.5
                for sx in range(ss):
                    x = px * ss + sx + 0.5
                    cx = min(max(x, r), size - r)
                    cy = min(max(y, r), size - r)
                    if math.hypot(x - cx, y - cy) > r:
                        continue
                    t = (x + y) / (2 * size)
                    col = [C0[k] + (C1[k] - C0[k]) * t for k in range(3)]
                    if any(in_ellipse(x, y, sh, size) for sh in RABBIT):
                        col = [255, 255, 255]
                    acc[0] += col[0]
                    acc[1] += col[1]
                    acc[2] += col[2]
                    cover += 1
            if cover == 0:
                row.append((0, 0, 0, 0))
            else:
                row.append((
                    int(acc[0] / cover),
                    int(acc[1] / cover),
                    int(acc[2] / cover),
                    int(255 * cover / (ss * ss)),
                ))
        rows.append(row)
    return rows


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


def ico_bytes(sizes):
    imgs = [(n, dib(render(n))) for n in sizes]
    out = struct.pack("<HHH", 0, 1, len(imgs))
    offset = 6 + 16 * len(imgs)
    for n, data in imgs:
        dim = 0 if n >= 256 else n
        out += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    return out + b"".join(d for _, d in imgs)


def main():
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "icon.png"), "wb") as f:
        f.write(png_bytes(render(256)))
    with open(os.path.join(OUT, "icon.ico"), "wb") as f:
        f.write(ico_bytes([16, 32, 48, 64, 128, 256]))
    print("Wrote assets/icon.png and assets/icon.ico")


if __name__ == "__main__":
    main()
