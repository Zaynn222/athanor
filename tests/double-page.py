"""Fabrique double-scan.pdf : deux pages de livre photographiées d'un seul coup (image, sans texte)."""
import sys, pathlib
from PIL import Image, ImageDraw, ImageFont, ImageFilter

out = pathlib.Path(sys.argv[1])
font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf', 40)
left = ["Le premier feu est doux et lent.", "Il chauffe la matière sans", "la brûler. L'artiste veille",
        "toute la nuit auprès du four.", "Au matin la couleur noire", "apparaît dans le vase."]
right = ["Le second feu est plus vif.", "Il blanchit la pierre et", "chasse toute humidité. Alors",
         "le sage se réjouit beaucoup.", "La blancheur annonce enfin", "la fin du grand travail."]
image = Image.new('L', (2200, 1500), 236)
draw = ImageDraw.Draw(image)
for i, (a, b) in enumerate(zip(left, right)):
    draw.text((100, 200 + i * 100), a, font=font, fill=30)
    draw.text((1200, 214 + i * 100), b, font=font, fill=30)  # les deux pages ne sont pas alignées
draw.text((260, 60), "24   LE LIVRE DES SAGES", font=font, fill=30)  # titres courants
draw.text((1380, 70), "DU SECOND FEU", font=font, fill=30)
draw.text((520, 1420), "24", font=font, fill=30)
draw.text((1620, 1425), "25", font=font, fill=30)
draw.line((1100, 0, 1100, 1500), fill=150, width=14)  # l'ombre du pli
image.filter(ImageFilter.GaussianBlur(0.6)).save(out / 'double-scan.pdf', resolution=150)
