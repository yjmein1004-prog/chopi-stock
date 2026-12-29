#!/usr/bin/env python3
"""초피의 비밀 지갑 앱 아이콘 4종 생성 (파스텔 슬레이트·소프트 블루 지갑 + 상승 스파크라인)"""
from PIL import Image, ImageDraw, ImageFilter
import pathlib

OUT = pathlib.Path(__file__).resolve().parent
S = 2048  # supersampled canvas (2x of 1024)


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def make_base():
    img = Image.new('RGB', (S, S))
    px = img.load()
    c1 = (236, 245, 252)   # ECF5FC
    c2 = (214, 230, 246)   # D6E6F6
    c3 = (165, 197, 228)   # A5C5E4
    for y in range(S):
        for x in range(S):
            t = (x / S * 0.55 + y / S * 0.75)
            if t < 0.55:
                col = lerp(c1, c2, t / 0.55)
            else:
                col = lerp(c2, c3, (t - 0.55) / 0.45)
            px[x, y] = col
    # soft mint glow bottom-left
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-S * 0.30, S * 0.55, S * 0.55, S * 1.35], fill=(143, 211, 216, 95))
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.08))
    img = Image.alpha_composite(img.convert('RGBA'), glow)
    return img


def k(v):
    return int(round(v * S / 1024))


def make_icon():
    img = make_base()
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    # card peeking out of wallet
    d.rounded_rectangle([k(318), k(262), k(672), k(440)], radius=k(44), fill=(255, 255, 255, 242))
    d.rounded_rectangle([k(318), k(262), k(672), k(440)], radius=k(44), outline=(31, 49, 71, 28), width=k(3))
    d.rounded_rectangle([k(366), k(320), k(520), k(342)], radius=k(11), fill=(169, 198, 227, 255))
    d.rounded_rectangle([k(366), k(366), k(596), k(384)], radius=k(9), fill=(201, 220, 240, 255))

    # wallet body shadow
    sh = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.rounded_rectangle([k(256), k(372), k(768), k(760)], radius=k(96), fill=(31, 49, 71, 70))
    sh = sh.filter(ImageFilter.GaussianBlur(k(26)))
    img = Image.alpha_composite(img, sh)

    # wallet body
    d.rounded_rectangle([k(258), k(350), k(766), k(742)], radius=k(96), fill=(31, 49, 71, 255))
    # upper band (lighter navy)
    band = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(band)
    bd.rounded_rectangle([k(258), k(350), k(766), k(452)], radius=k(96), fill=(46, 70, 97, 255))
    bd.rectangle([k(258), k(420), k(766), k(452)], fill=(46, 70, 97, 255))
    mask = Image.new('L', (S, S), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([k(258), k(350), k(766), k(742)], radius=k(96), fill=255)
    layer.paste(band, (0, 0), Image.composite(band.split()[3], Image.new('L', (S, S), 0), mask))

    # sparkline (mint) on wallet
    pts = [(k(318), k(672)), (k(402), k(604)), (k(464), k(634)), (k(542), k(540)), (k(622), k(494))]
    d.line(pts, fill=(143, 211, 216, 255), width=k(28), joint='curve')
    for i, (x, y) in enumerate(pts):
        r = k(15)
        col = (255, 255, 255, 255) if i == len(pts) - 1 else (143, 211, 216, 255)
        d.ellipse([x - r, y - r, x + r, y + r], fill=col)

    # clasp
    d.rounded_rectangle([k(648), k(522), k(816), k(632)], radius=k(55), fill=(143, 211, 216, 255))
    d.ellipse([k(742 - 24), k(577 - 24), k(742 + 24), k(577 + 24)], fill=(31, 49, 71, 255))

    img = Image.alpha_composite(img, layer)
    return img.convert('RGB')


def main():
    big = make_icon()
    big.resize((1024, 1024), Image.LANCZOS).save(OUT / '_preview-1024.png')
    for name, size in [('icon-512.png', 512), ('icon-192.png', 192), ('apple-touch-icon.png', 180), ('favicon.png', 64)]:
        big.resize((size, size), Image.LANCZOS).save(OUT / name, optimize=True)
        print('wrote', name, size)


if __name__ == '__main__':
    main()
