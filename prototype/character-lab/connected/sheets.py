# Review sheets from connected/capture.mjs frames (work/qa/character-lab/connected/frames).
#   python3 prototype/character-lab/connected/sheets.py strips        -> reach-strip-cam<deg>.png (every 2nd frame, both rows)
#   python3 prototype/character-lab/connected/sheets.py closeups      -> closeups.png (inspection size: entry, peak, exit, recovery x both cameras)
#   python3 prototype/character-lab/connected/sheets.py worst         -> worst-frames.png (captioned; the list is WORST below)
#   python3 prototype/character-lab/connected/sheets.py crops <name> <size> <cam> <x,y,w,h in the NEW panel> <frames...> [scale]
import sys, os
from PIL import Image, ImageDraw
OUT = os.environ.get('CAPTURE_OUT', 'work/qa/character-lab/connected')
W, GAP = 964, 8
def frame(cam, size, i):
    return Image.open(f'{OUT}/frames/cam{cam}-{size}/{i:03d}.png').convert('RGB')
def count(cam, size):
    return len([f for f in os.listdir(f'{OUT}/frames/cam{cam}-{size}') if f.endswith('.png')])
def strips(step=2, box=(250, 60, 620, 500)):
    for cam in (0, 20):
        n = count(cam, 'game'); idx = list(range(0, n, step))
        cw, ch = box[2] - box[0], box[3] - box[1]
        per = 25; rows = (len(idx) + per - 1) // per
        sheet = Image.new('RGB', (cw * per, (ch * 2 + 18) * rows), (38, 38, 43)); d = ImageDraw.Draw(sheet)
        for k, i in enumerate(idx):
            f = frame(cam, 'game', i); r, c = divmod(k, per); y0 = r * (ch * 2 + 18)
            sheet.paste(f.crop(box), (c * cw, y0 + 18))
            sheet.paste(f.crop((box[0] + W + GAP, box[1], box[2] + W + GAP, box[3])), (c * cw, y0 + 18 + ch))
            d.text((c * cw + 4, y0 + 3), f'f{i}  {i/60:.2f}s  cam {cam}', fill=(235, 235, 235))
        sheet.save(f'{OUT}/reach-strip-cam{cam}.png'); print(sheet.size)
def crops(name, size, cam, rect, frames, scale=1.0, both=False):
    x, y, w, h = rect; tiles = []
    for i in frames:
        f = frame(cam, size, i)
        t = f.crop((x + W + GAP, y, x + W + GAP + w, y + h))
        if both:
            b = f.crop((x, y, x + w, y + h)); u = Image.new('RGB', (w, h * 2)); u.paste(b, (0, 0)); u.paste(t, (0, h)); t = u
        if scale != 1: t = t.resize((int(t.width * scale), int(t.height * scale)), Image.LANCZOS)
        ImageDraw.Draw(t).text((4, 3), f'f{i} {i/60:.2f}s cam{cam}', fill=(20, 20, 20))
        tiles.append(t)
    sheet = Image.new('RGB', (sum(t.width for t in tiles), tiles[0].height), (38, 38, 43)); x0 = 0
    for t in tiles:
        sheet.paste(t, (x0, 0)); x0 += t.width
    sheet.save(f'{OUT}/{name}.png'); print(name, sheet.size)
PHASES = [('entry', 37), ('peak', 44), ('exit', 58), ('recovery', 70)]
def closeups(upper=(190, 70, 790, 430), feet=(230, 590, 630, 740)):
    uw, uh = upper[2] - upper[0], upper[3] - upper[1]; fh = int((feet[3] - feet[1]) * uw / (feet[2] - feet[0]))
    rowh = uh * 2 + fh + 20
    sheet = Image.new('RGB', (uw * len(PHASES), rowh * 2), (38, 38, 43)); d = ImageDraw.Draw(sheet)
    for r, cam in enumerate((0, 20)):
        for c, (phase, i) in enumerate(PHASES):
            f = frame(cam, 'inspect', i); x0, y0 = c * uw, r * rowh
            d.text((x0 + 4, y0 + 4), f'{phase}: frame {i}, {i/60:.2f} s, camera {cam} deg   top: BASELINE   middle: NEW   bottom: NEW feet', fill=(235, 235, 235))
            sheet.paste(f.crop(upper), (x0, y0 + 20))
            sheet.paste(f.crop((upper[0] + W + GAP, upper[1], upper[2] + W + GAP, upper[3])), (x0, y0 + 20 + uh))
            sheet.paste(f.crop((feet[0] + W + GAP, feet[1], feet[2] + W + GAP, feet[3])).resize((uw, fh), Image.LANCZOS), (x0, y0 + 20 + uh * 2))
    sheet.save(f'{OUT}/closeups.png'); print(sheet.size)
# (frame, camera, crop in the NEW inspection panel, what is wrong)
WORST = [
    (40, 0, (230, 40), 'HEAD POP: the head drawing hard-switches three-quarter -> profile between frames 39 and 40 (also at 26, 30 and 70 on this camera). The head is its own piece by design; the body under it does not jump.'),
    (44, 0, (260, 110), 'PEAK: shirt pattern smears on the flank under the raised sleeve (cloth stretched by skinning); the forearm is stubby (0.167 m in the frame proportions vs 0.299 m upper arm) and the mitten hand reads small.'),
    (37, 0, (150, 60), 'ENTRY: stray ink ticks at the nape where the rim of the three-quarter head volume pokes out of the body neck; the neck itself is a plain thick column.'),
    (58, 20, (270, 50), 'EXIT: under the profile head the neck reads as a long bare column (the drawn beard/neck below the jaw is trimmed); sleeve caps look puffed on both shoulders.'),
    (48, 20, (270, 50), 'HEAD POP on the 20 deg camera: three-quarter -> profile between frames 47 and 48, back again between 64 and 65.'),
]
def worst():
    cw, ch = 480, 400
    sheet = Image.new('RGB', (cw * len(WORST), ch + 64), (38, 38, 43)); d = ImageDraw.Draw(sheet)
    for k, (i, cam, (x, y), text) in enumerate(WORST):
        f = frame(cam, 'inspect', i)
        sheet.paste(f.crop((x + W + GAP, y, x + W + GAP + cw, y + ch)), (k * cw, 64))
        d.text((k * cw + 6, 4), f'frame {i}  {i/60:.2f} s  camera {cam} deg', fill=(255, 220, 120))
        words = text.split(' '); lines = ['']
        for w_ in words:
            if len(lines[-1]) + len(w_) > 74: lines.append('')
            lines[-1] += w_ + ' '
        for n, line in enumerate(lines[:4]): d.text((k * cw + 6, 18 + n * 11), line, fill=(235, 235, 235))
    sheet.save(f'{OUT}/worst-frames.png'); print(sheet.size)
if __name__ == '__main__':
    if sys.argv[1] == 'strips': strips()
    elif sys.argv[1] == 'closeups': closeups()
    elif sys.argv[1] == 'worst': worst()
    else:
        name, size, cam, rect = sys.argv[2], sys.argv[3], int(sys.argv[4]), [int(v) for v in sys.argv[5].split(',')]
        rest = sys.argv[6:]; scale = 1.0; both = False
        if rest and rest[-1] == 'both': both = True; rest = rest[:-1]
        if rest and '.' in rest[-1]: scale = float(rest[-1]); rest = rest[:-1]
        crops(name, size, cam, rect, [int(v) for v in rest], scale, both)
