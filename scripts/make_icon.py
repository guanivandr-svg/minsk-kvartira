from PIL import Image, ImageDraw, ImageFilter
import math, os

S = 1024
img = Image.new("RGB", (S, S), "#0b2e4f")
px = img.load()
# diagonal gradient from deep blue to teal
c1 = (11, 46, 79)
c2 = (13, 148, 136)
for y in range(S):
    for x in range(S):
        t = (x + y) / (2 * S)
        t = t * t * (3 - 2 * t)
        px[x, y] = (
            int(c1[0] + (c2[0] - c1[0]) * t),
            int(c1[1] + (c2[1] - c1[1]) * t),
            int(c1[2] + (c2[2] - c1[2]) * t),
        )

# soft glow circle top-left
glow = Image.new("L", (S, S), 0)
gd = ImageDraw.Draw(glow)
gd.ellipse([-200, -260, 560, 460], fill=70)
glow = glow.filter(ImageFilter.GaussianBlur(120))
img = Image.composite(Image.new("RGB", (S, S), "#7dd3fc"), img, glow)

d = ImageDraw.Draw(img)
white = (255, 255, 255)
# house: roof triangle + body, rounded corners via rectangles
cx = S // 2
roof = [(cx - 300, 500), (cx, 230), (cx + 300, 500)]
d.polygon(roof, fill=white)
d.rectangle([cx - 235, 500, cx + 235, 770], fill=white)
# door (window-teal)
door_col = (13, 122, 120)
d.rounded_rectangle([cx - 70, 590, cx + 70, 770], radius=24, fill=door_col)
# window in roof / round window
d.ellipse([cx - 52, 400, cx + 52, 504], fill=door_col)
# magnifier accent overlapping bottom-right of house
mx, my, mr = cx + 232, 640, 96
d.line([(mx + mr * 0.72, my + mr * 0.72), (mx + mr * 1.55, my + mr * 1.55)], fill=white, width=42)
d.ellipse([mx - mr, my - mr, mx + mr, my + mr], outline=white, width=34)
# glass fill semi (use teal)
d.ellipse([mx - mr + 20, my - mr + 20, mx + mr - 20, my + mr - 20], fill=(13, 148, 136))
# note: draw glass before outline to keep ring crisp
# redraw ring on top
d.ellipse([mx - mr, my - mr, mx + mr, my + mr], outline=white, width=34)

os.makedirs("web/icons", exist_ok=True)
img.save("web/icons/master.png")
for sz in (512, 192, 180, 167):
    im = img.resize((sz, sz), Image.LANCZOS)
    im.save(f"web/icons/icon-{sz}.png", optimize=True)
print("icons written", os.listdir("web/icons"))
