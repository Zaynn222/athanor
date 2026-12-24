"""Fabrique scan.pdf (trois pages en image, sans texte) et scan.json (place d'un mot) dans le dossier donné."""
import json, sys, pathlib
from PIL import Image, ImageDraw, ImageFont, ImageFilter

out = pathlib.Path(sys.argv[1])
font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf', 46)
pages = [
    ["De l'antimoine et de sa préparation.", "", "Le régule étoilé apparaît dans le creu-", "set après une longue calcination. Prenez",
     "garde au feu trop vif. L'artiste patient", "verra paraître l'étoile."],
    ["Du sel et du soufre.", "", "Le sel fixe la matière. Le soufre l'anime,", "et le mercure les unit."],
    ["De la salamandre.", "", "Elle vit au milieu des flammes et ne", "se consume pas."],
]
images = []
for number, lines in enumerate(pages):
    image = Image.new('L', (1240, 1754), 236)
    draw = ImageDraw.Draw(image)
    for i, line in enumerate(lines):
        draw.text((110, 160 + i * 90), line, font=font, fill=30)
    if number == 0:
        x0, y0, x1, y1 = draw.textbbox((110 + draw.textlength("De l'", font=font), 160), 'antimoine', font=font)
        x = draw.textlength('De ', font=font) + 110  # « l'antimoine » forme un seul mot
        (out / 'scan.json').write_text(json.dumps({'x': x / 1240, 'y': (y0 + y1) / 2 / 1754, 'w': (x1 - x) / 1240}))
    images.append(image.rotate(0.3, fillcolor=236).filter(ImageFilter.GaussianBlur(0.6)))
images[0].save(out / 'scan.pdf', save_all=True, append_images=images[1:], resolution=150)
