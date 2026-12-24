# Side-by-side sheets of mock.mts's frames, then half-size copies for the repo. Run: uv run --with pillow sheets.py
from PIL import Image, ImageDraw, ImageFont
import glob, os
O = "/tmp/wt/out/"
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../frames/")
FONT = ImageFont.truetype(sorted(glob.glob("/usr/share/fonts/**/*Sans*.ttf", recursive=True))[0], 40)
A3 = [("A: in the places it belongs (recommended)", "A"), ("B: a card above the player", "B")]
SHEETS = {
    "compare-review-one": [("Today", "review-today")] + [(n, f"review-{k}-one") for n, k in A3],
    "compare-review-two": [(n, f"review-{k}-several") for n, k in A3],
    "compare-first-screen": [("Today", "first-review-today")] + [(n, f"first-review-{k}-one") for n, k in A3],
    "landing": [("Today", "landing-today"), ("One new mix", "landing-one"), ("Two", "landing-two"), ("Three or more", "landing-many")],
    "review-A-steps": [("Another track is open", "review-A-elsewhere"), ("One of two picked", "review-A-picked"), ("Sent", "review-A-sent")],
    "compare-plays": [("Today", "project-today"), ("A: on each track's line (recommended)", "project-A"), ("B: one count in the header", "project-B")],
    "plays-details": [("Version picker (A and B)", "project-picker"), ("A single (A)", "project-single"), ("Caution on the approval record", "record")],
}
os.makedirs(R, exist_ok=True)
for theme in ("dark", "light"):
    bg, fg = ((60, 58, 54), (236, 231, 222)) if theme == "dark" else ((214, 208, 198), (26, 24, 21))
    for size in ("desktop", "phone"):
        for out, cols in SHEETS.items():
            ims = [(t, Image.open(f"{O}{n}-{size}-{theme}.png").convert("RGB")) for t, n in cols]
            sheet = Image.new("RGB", (sum(i.width + 40 for _, i in ims) + 40, max(i.height for _, i in ims) + 130), bg)
            d, x = ImageDraw.Draw(sheet), 40
            for t, i in ims:
                d.text((x, 24), t, font=FONT, fill=fg)
                sheet.paste(i, (x, 90))
                x += i.width + 40
            name = f"{out}-{size}-{theme}.png"
            sheet.save(O + name)
            sheet.resize((sheet.width // 2, sheet.height // 2), Image.LANCZOS).save(R + name.replace(".png", ".webp"), quality=90)
