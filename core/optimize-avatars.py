#!/usr/bin/env python3
"""Re-encode copied expert avatar JPEGs in plugin/ to shrink the release tarball.

Only runs when Pillow is available; silently no-ops otherwise.
Keeps 200x268 portraits (capped at 512px) and writes only if output is smaller.
"""
import glob
import os
import sys
from io import BytesIO

try:
    from PIL import Image, ImageOps
except Exception:
    sys.exit(0)

root = sys.argv[1] if len(sys.argv) > 1 else ""
if not root or not os.path.isdir(root):
    sys.exit(0)

files = glob.glob(os.path.join(root, "**", "*.jpg"), recursive=True)
done = 0
saved = 0
for f in files:
    try:
        size = os.path.getsize(f)
        if size < 8000:
            continue
        im = ImageOps.exif_transpose(Image.open(f)).convert("RGB")
        if max(im.size) > 512:
            im.thumbnail((512, 512))
        buf = BytesIO()
        im.save(buf, "JPEG", quality=65, optimize=True, progressive=True)
        data = buf.getvalue()
        if len(data) < size - 1024:
            with open(f, "wb") as out:
                out.write(data)
            done += 1
            saved += size - len(data)
    except Exception:
        continue
print(f"compressed={done} savedKB={saved // 1024}")
