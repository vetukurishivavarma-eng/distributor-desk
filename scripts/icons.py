# Generates assets/icon.png + assets/adaptive.png (milk drop with a tick). Run: python scripts/icons.py
from PIL import Image, ImageDraw
def drop(size, bg):
    im = Image.new('RGBA', (size, size), bg); d = ImageDraw.Draw(im); s = size / 1024
    cx, cy, r = 512*s, 590*s, 230*s
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill='#F6F1E7')
    d.polygon([(cx, 230*s), (cx-r*0.93, cy-r*0.36), (cx+r*0.93, cy-r*0.36)], fill='#F6F1E7')
    d.line([(cx-105*s, cy+5*s), (cx-25*s, cy+85*s), (cx+120*s, cy-70*s)], fill='#E9A93A', width=int(58*s), joint='curve')
    return im
icon = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
mask = Image.new('L', (1024, 1024), 0); ImageDraw.Draw(mask).rounded_rectangle([0, 0, 1023, 1023], 220, fill=255)
icon.paste(drop(1024, '#1F4E79'), (0, 0), mask); icon.save('assets/icon.png')
fg = drop(1024, (0, 0, 0, 0)).resize((680, 680), Image.LANCZOS)
a = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0)); a.paste(fg, (172, 172), fg); a.save('assets/adaptive.png')
