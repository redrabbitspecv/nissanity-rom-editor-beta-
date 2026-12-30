"""Make the Android and iOS app icons from assets/logo.png.

The logo sits on a dark carbon-fiber background (the app default theme).
Needs Pillow:  pip install pillow

Run: python scripts/make-app-icons.py
"""
import os
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOGO = os.path.join(ROOT, "assets", "logo.png")
ANDROID_RES = os.path.join(ROOT, "android", "app", "src", "main", "res")
IOS_ICON = os.path.join(ROOT, "ios", "App", "App", "Assets.xcassets", "AppIcon.appiconset", "AppIcon-512@2x.png")

BG = (11, 11, 13)  # #0b0b0d, the carbon fiber theme background

DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def carbon_background(size):
    """Dark carbon-fiber weave with a soft glow in the middle."""
    img = Image.new("RGB", (size, size), BG)
    px = img.load()
    cell = max(2, size // 96)
    mid = (size - 1) / 2
    for y in range(size):
        py = y // cell
        for x in range(size):
            pxx = x // cell
            # Twill weave: 2x2 blocks stepped by one cell each row.
            weave = ((pxx + py) // 2) % 4
            shade = 6 if weave in (0, 1) else -2
            # Light falls off from the center.
            d = ((x - mid) ** 2 + (y - mid) ** 2) ** 0.5 / (size * 0.72)
            glow = max(0.0, 1.0 - d) * 10
            c = max(0, min(255, int(round(11 + shade + glow))))
            px[x, y] = (c, c, min(255, c + 2))
    return img.filter(ImageFilter.GaussianBlur(radius=max(0.6, size / 900)))


def load_logo():
    logo = Image.open(LOGO).convert("RGBA")
    # Use the full painted area so the wordmark is centered.
    bbox = logo.getchannel("A").getbbox()
    return logo.crop(bbox) if bbox else logo


def place_logo(bg, logo, width_frac, center_y_frac=0.5):
    """Paste the logo scaled to width_frac of the canvas width, centered."""
    size = bg.size[0]
    w = max(1, int(round(size * width_frac)))
    h = max(1, int(round(w * logo.size[1] / logo.size[0])))
    scaled = logo.resize((w, h), Image.LANCZOS)
    # Lift the soft shadow slightly so the logo stands out on the dark face.
    x = (size - w) // 2
    y = int(round(size * center_y_frac - h / 2))
    glow = Image.new("RGBA", bg.size, (0, 0, 0, 0))
    glow.paste((180, 200, 230, 70), (x, y), scaled.getchannel("A"))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(2, size / 70)))
    out = Image.alpha_composite(bg.convert("RGBA"), glow)
    out.alpha_composite(scaled, (x, y))
    return out


def rounded_mask(size, radius_frac, circle=False, ss=4):
    big = size * ss
    mask = Image.new("L", (big, big), 0)
    d = ImageDraw.Draw(mask)
    if circle:
        d.ellipse((0, 0, big - 1, big - 1), fill=255)
    else:
        r = int(round(big * radius_frac))
        d.rounded_rectangle((0, 0, big - 1, big - 1), radius=r, fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def write_android(logo):
    for name, scale in DENSITIES.items():
        folder = os.path.join(ANDROID_RES, "mipmap-" + name)
        size = int(round(48 * scale))

        # Legacy square icon (rounded corners) and round icon.
        full = place_logo(carbon_background(size), logo, 0.78)
        for fname, circle in (("ic_launcher.png", False), ("ic_launcher_round.png", True)):
            icon = full.copy()
            icon.putalpha(rounded_mask(size, 0.22, circle=circle))
            icon.save(os.path.join(folder, fname))

        # Adaptive icon foreground: 108 dp canvas, logo inside the safe zone.
        fg_size = int(round(108 * scale))
        fg = Image.new("RGBA", (fg_size, fg_size), (0, 0, 0, 0))
        fg = place_logo(fg, logo, 0.60)
        fg.save(os.path.join(folder, "ic_launcher_foreground.png"))
        print("Android", name, size, "px")


def write_ios(logo):
    canvas = carbon_background(1024)
    icon = place_logo(canvas, logo, 0.78)
    icon.convert("RGB").save(IOS_ICON, optimize=True)
    print("iOS AppIcon 1024 px")


def main():
    logo = load_logo()
    write_android(logo)
    write_ios(logo)


if __name__ == "__main__":
    main()
