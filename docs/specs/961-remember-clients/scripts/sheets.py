# Contact sheets of mock.mts's and email.mts's frames, half size for the repo. Run: uv run --with pillow sheets.py
from PIL import Image, ImageDraw, ImageFont
import glob, os
O = "/tmp/wt/out/"
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../frames/")
FONT = ImageFont.truetype(sorted(glob.glob("/usr/share/fonts/**/*Sans*.ttf", recursive=True))[0], 40)
SHEETS = {
    "landing": [("First visit, or a new device", "landing-new"), ("Sign in", "landing-email"), ("Code", "landing-code"), ("Signed in, a new project", "landing-signed"), ("Signed in, been here before", "landing-back")],
    "offer": [("After a review is sent", "offer-ask"), ("Code", "offer-code"), ("Confirmed", "offer-done")],
    "second-device": [("New device, first comment", "review-name"), ("Signed in there", "second-device")],
    "email": [("The email", "email")],
    "record": [("The approval record", "record")],
}
for theme in ("dark", "light"):
    bg, fg = ((60, 58, 54), (236, 231, 222)) if theme == "dark" else ((214, 208, 198), (26, 24, 21))
    for size in ("desktop", "phone"):
        for out, cols in SHEETS.items():
            ims = [(t, Image.open(f"{O}{n}-{size}-{theme}.png").convert("RGB")) for t, n in cols]
            per = 3 if size == "desktop" else 5
            rows = [ims[i:i + per] for i in range(0, len(ims), per)]
            W = max(sum(i.width + 40 for _, i in r) for r in rows) + 40
            H = sum(max(i.height for _, i in r) + 110 for r in rows) + 30
            sheet = Image.new("RGB", (W, H), bg)
            d, y = ImageDraw.Draw(sheet), 20
            for r in rows:
                x = 40
                for t, i in r:
                    d.text((x, y + 8), t, font=FONT, fill=fg)
                    sheet.paste(i, (x, y + 70))
                    x += i.width + 40
                y += max(i.height for _, i in r) + 110
            name = f"{out}-{size}-{theme}"
            sheet.save(O + "sheet-" + name + ".png")
            sheet.resize((sheet.width // 2, sheet.height // 2), Image.LANCZOS).save(R + name + ".webp", quality=88)
