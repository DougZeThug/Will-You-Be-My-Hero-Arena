# Review sheets from connected/capture.mjs frames (work/qa/character-lab/connected/frames).
#   python3 prototype/character-lab/connected/sheets.py strips        -> reach-strip-cam<deg>.png (every 2nd frame, both rows)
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
if __name__ == '__main__':
    if sys.argv[1] == 'strips': strips()
    else:
        name, size, cam, rect = sys.argv[2], sys.argv[3], int(sys.argv[4]), [int(v) for v in sys.argv[5].split(',')]
        rest = sys.argv[6:]; scale = 1.0; both = False
        if rest and rest[-1] == 'both': both = True; rest = rest[:-1]
        if rest and '.' in rest[-1]: scale = float(rest[-1]); rest = rest[:-1]
        crops(name, size, cam, rect, [int(v) for v in rest], scale, both)
