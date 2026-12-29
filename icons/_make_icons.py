#!/usr/bin/env python3
"""초피의 비밀 지갑 앱 아이콘 4종 생성 (cs-v2 — 소프트 로즈 배경 + 딥 루비·버건디 가죽 지갑 + 골드/크림 상승 스파크라인)"""
from PIL import Image, ImageDraw, ImageFilter
import pathlib

OUT = pathlib.Path(__file__).resolve().parent
S = 2048  # supersampled canvas (2x of 1024)


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def make_base():
    img = Image.new('RGB', (S, S))
    px = img.load()
    c1 = (252, 235, 236)   # FCEBEC
    c2 = (246, 208, 212)   # F6D0D4
    c3 = (235, 174, 182)   # EBAEB6
    for y in range(S):
        for x in range(S):
            t = (x / S * 0.55 + y / S * 0.75)
            if t < 0.55:
                col = lerp(c1, c2, t / 0.55)
            else:
                col = lerp(c2, c3, (t - 0.55) / 0.45)
            px[x, y] = col
    # soft champagne-gold glow bottom-left
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-S * 0.30, S * 0.55, S * 0.55, S * 1.35], fill=(247, 219, 182, 105))
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.08))
    img = Image.alpha_composite(img.convert('RGBA'), glow)
    return img


def k(v):
    return int(round(v * S / 1024))


def make_icon():
    img = make_base()
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    # card peeking out of wallet (cream white with rose stripes)
    d.rounded_rectangle([k(318), k(262), k(672), k(440)], radius=k(44), fill=(255, 252, 251, 244))
    d.rounded_rectangle([k(318), k(262), k(672), k(440)], radius=k(44), outline=(62, 26, 33, 30), width=k(3))
    d.rounded_rectangle([k(366), k(320), k(520), k(342)], radius=k(11), fill=(233, 170, 180, 255))
    d.rounded_rectangle([k(366), k(366), k(596), k(384)], radius=k(9), fill=(244, 210, 215, 255))

    # wallet body shadow
    sh = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.rounded_rectangle([k(256), k(372), k(768), k(760)], radius=k(96), fill=(62, 26, 33, 90))
    sh = sh.filter(ImageFilter.GaussianBlur(k(26)))
    img = Image.alpha_composite(img, sh)

    # wallet body (deep ruby / burgundy leather)
    BODY = (118, 22, 40, 255)      # 761628
    BAND = (150, 38, 58, 255)      # 96263A
    d.rounded_rectangle([k(258), k(350), k(766), k(742)], radius=k(96), fill=BODY)
    # upper band (lighter burgundy) clipped to the wallet body
    band = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(band)
    bd.rounded_rectangle([k(258), k(350), k(766), k(452)], radius=k(96), fill=BAND)
    bd.rectangle([k(258), k(420), k(766), k(452)], fill=BAND)
    mask = Image.new('L', (S, S), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([k(258), k(350), k(766), k(742)], radius=k(96), fill=255)
    layer.paste(band, (0, 0), Image.composite(band.split()[3], Image.new('L', (S, S), 0), mask))

    # subtle leather edge highlight on the band
    d.line([(k(300), k(360)), (k(724), k(360))], fill=(255, 205, 214, 46), width=k(6))

    # sparkline (gold / cream) on wallet
    GOLD = (240, 197, 116, 255)     # F0C574
    CREAM = (255, 246, 228, 255)    # FFF6E4
    pts = [(k(318), k(672)), (k(402), k(604)), (k(464), k(634)), (k(542), k(540)), (k(622), k(494))]
    # soft glow behind the last point
    lp = pts[-1]
    gl = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gl)
    gd.ellipse([lp[0] - k(52), lp[1] - k(52), lp[0] + k(52), lp[1] + k(52)], fill=(255, 226, 170, 110))
    gl = gl.filter(ImageFilter.GaussianBlur(k(22)))
    img = Image.alpha_composite(img, gl)

    d.line(pts, fill=GOLD, width=k(28), joint='curve')
    for i, (x, y) in enumerate(pts):
        r = k(15)
        col = CREAM if i == len(pts) - 1 else GOLD
        d.ellipse([x - r, y - r, x + r, y + r], fill=col)

    # clasp (gold) with ruby hole
    d.rounded_rectangle([k(648), k(522), k(816), k(632)], radius=k(55), fill=(221, 168, 75, 255))
    d.rounded_rectangle([k(648), k(522), k(816), k(536)], radius=k(7), fill=(240, 200, 122, 255))
    d.ellipse([k(742 - 24), k(577 - 24), k(742 + 24), k(577 + 24)], fill=(110, 20, 36, 255))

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
