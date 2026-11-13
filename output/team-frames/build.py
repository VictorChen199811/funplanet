"""Encode image_gen atlases as transparent looping GIFs. Requires ImageMagick and Pillow."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from PIL import Image

BASE = Path(__file__).resolve().parent
ROOT = BASE.parents[1]


def magick(*args):
    subprocess.run(['magick', *map(str, args)], check=True)


for item in json.loads((BASE / 'generation-manifest.json').read_text())['assets']:
    name = {1: 'gold', 2: 'silver', 3: 'bronze'}[item['rank']]
    source = BASE / 'sources' / f'{name}.png'
    source.parent.mkdir(exist_ok=True)
    if not source.exists():
        shutil.copy2(item['source'], source)
    with tempfile.TemporaryDirectory(prefix='team-frame-') as tmp:
        tmp = Path(tmp)
        # GIF supports binary alpha. Normalize cell bounds without repainting the artwork.
        magick(source, '-resize', '1024x1024!', '-crop', '256x256', '+repage',
               '-channel', 'A', '-threshold', '50%', '+channel', '-trim', '+repage',
               '-resize', '224x224', '-gravity', 'center', '-background', 'none',
               '-extent', '256x256', tmp / 'cell-%02d.png')
        frames = sorted(tmp.glob('cell-*.png'))
        assert len(frames) == 16
        magick('-delay', '16', '-dispose', 'Background', *frames, '-loop', '0', tmp / 'frame.gif')
        magick(frames[0], tmp / 'frame.png')
        with Image.open(tmp / 'frame.gif') as image:
            assert image.n_frames == 16 and image.info['loop'] == 0
            unique = set()
            for index in range(image.n_frames):
                image.seek(index)
                assert image.info['duration'] == 160
                rgba = image.convert('RGBA')
                unique.add(rgba.tobytes())
                for y in range(68, 188):
                    for x in range(68, 188):
                        if (x - 128)**2 + (y - 128)**2 < 60**2:
                            assert rgba.getpixel((x, y))[3] == 0, f'{name}: blocked aperture in frame {index}'
                assert rgba.getpixel((0, 0))[3] == 0
            assert len(unique) > 1
        dest = ROOT / 'apps/web/public/team-frames' / name
        dest.mkdir(parents=True, exist_ok=True)
        for file in ('frame.gif', 'frame.png'):
            shutil.copy2(tmp / file, dest / file)
        print(f'{name}: 16 animated frames, 2.56s loop, transparent aperture and outer background')
