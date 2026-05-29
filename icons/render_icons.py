#!/usr/bin/env python3
"""
Render icon.svg to icon16/32/48/128.png using whatever is available:
  1. cairosvg  (pip install cairosvg)
  2. rsvg-convert  (brew install librsvg)
  3. Inkscape  (brew install inkscape)
  4. qlmanage  (built-in macOS Quick Look — outputs thumbnail PNGs)
  5. Pure-Python fallback — draws the icon programmatically with no deps
"""

import os, sys, subprocess, struct, zlib, math

HERE   = os.path.dirname(os.path.abspath(__file__))
SVG    = os.path.join(HERE, "icon.svg")
SIZES  = [16, 32, 48, 128]

# ── Method 1: cairosvg ────────────────────────────────────────────────────────
def try_cairosvg():
    try:
        import cairosvg
        for s in SIZES:
            out = os.path.join(HERE, f"icon{s}.png")
            cairosvg.svg2png(url=SVG, write_to=out, output_width=s, output_height=s)
            print(f"  cairosvg → icon{s}.png")
        return True
    except ImportError:
        return False

# ── Method 2: rsvg-convert ────────────────────────────────────────────────────
def try_rsvg():
    if subprocess.run(["which","rsvg-convert"], capture_output=True).returncode != 0:
        return False
    for s in SIZES:
        out = os.path.join(HERE, f"icon{s}.png")
        r = subprocess.run(["rsvg-convert", "-w", str(s), "-h", str(s), "-o", out, SVG])
        if r.returncode != 0: return False
        print(f"  rsvg-convert → icon{s}.png")
    return True

# ── Method 3: Inkscape ────────────────────────────────────────────────────────
def try_inkscape():
    inkscape = "/Applications/Inkscape.app/Contents/MacOS/inkscape"
    if not os.path.exists(inkscape):
        if subprocess.run(["which","inkscape"], capture_output=True).returncode != 0:
            return False
        inkscape = "inkscape"
    for s in SIZES:
        out = os.path.join(HERE, f"icon{s}.png")
        r = subprocess.run([inkscape, f"--export-width={s}", f"--export-height={s}",
                            f"--export-filename={out}", SVG], capture_output=True)
        if r.returncode != 0: return False
        print(f"  inkscape → icon{s}.png")
    return True

# ── Method 4: qlmanage (macOS built-in) ───────────────────────────────────────
def try_qlmanage():
    import shutil, glob, tempfile
    tmp = tempfile.mkdtemp()
    try:
        for s in SIZES:
            r = subprocess.run(
                ["qlmanage", "-t", "-s", str(s), "-o", tmp, SVG],
                capture_output=True
            )
            candidates = glob.glob(os.path.join(tmp, "*.png"))
            if not candidates:
                return False
            src = candidates[0]
            dst = os.path.join(HERE, f"icon{s}.png")
            shutil.move(src, dst)
            print(f"  qlmanage → icon{s}.png")
    except Exception:
        return False
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return True

# ── Method 5: pure-Python PNG renderer ───────────────────────────────────────
def write_png(path, pixels, size):
    """Write RGBA pixel list as a PNG file using only stdlib."""
    def u32(n): return struct.pack(">I", n)
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(c[4:]) & 0xFFFFFFFF)

    raw = b""
    for y in range(size):
        row = b"\x00"  # filter type None
        for x in range(size):
            r, g, b, a = pixels[y * size + x]
            row += bytes([r, g, b, a])
        raw += row

    sig     = b"\x89PNG\r\n\x1a\n"
    ihdr    = chunk(b"IHDR", u32(size) + u32(size) + b"\x08\x04"[0:1] + b"\x02\x00\x00\x00\x00")
    # Correct IHDR: bit depth 8, colour type 6 (RGBA)
    ihdr    = chunk(b"IHDR",
                    struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    idat    = chunk(b"IDAT", zlib.compress(raw, 9))
    iend    = chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(sig + ihdr + idat + iend)

def lerp(a, b, t): return a + (b - a) * t
def clamp(v, lo=0, hi=255): return max(lo, min(hi, int(v)))

def render_pure_python(size):
    """Draw the icon in pure Python — no deps."""
    pixels = []
    cx, cy = size / 2, size / 2
    scale  = size / 128.0
    radius = 22 * scale   # background corner radius

    def in_rounded_rect(x, y, w, h, r):
        """SDF-style rounded-rect test."""
        if x < 0 or y < 0 or x >= w or y >= h: return False
        qx = max(r - x - 1, x - (w - r - 1), 0)
        qy = max(r - y - 1, y - (h - r - 1), 0)
        return math.sqrt(qx*qx + qy*qy) < r

    # Folder polygon points (scaled)
    # Tab: (18,46)→(18,38)→(26,38) notch; body to (110,100)
    def in_folder(px, py):
        x, y = px / scale, py / scale
        # Main body: x in [18,110], y in [44,100]
        in_body = (18 <= x <= 110 and 44 <= y <= 100)
        # Tab: x in [18,110], y in [30,44], with diagonal left edge
        # Tab goes from (18,46) up to (26,38) then to (57,38) then curves to (110,30)
        if 18 <= x <= 110 and 30 <= y <= 44:
            # Left tab edge: diagonal from (18,46) to (26,38)
            if x < 26:
                edge_y = 46 - (x - 18) * (46 - 38) / (26 - 18)
                in_tab_left = y >= 38 and y <= edge_y
            else:
                in_tab_left = True
            # Top tab edge: y >= 38 (horizontal) except the tab notch ramp
            top_y = 30 + (57 - x) * (38 - 30) / (57 - 18) if x <= 57 else 30
            in_tab_left = in_tab_left and y >= top_y
            if in_tab_left:
                return True
        return in_body

    def in_triangle(px, py):
        """Play triangle: (51,58) (51,84) (83,71) scaled."""
        x, y = px / scale, py / scale
        # Barycentric test
        ax, ay = 51, 58
        bx, by = 51, 84
        cx2, cy2 = 83, 71
        denom = (by - cy2) * (ax - cx2) + (cx2 - bx) * (ay - cy2)
        if abs(denom) < 1e-6: return False
        a = ((by - cy2) * (x - cx2) + (cx2 - bx) * (y - cy2)) / denom
        b = ((cy2 - ay) * (x - cx2) + (ax - cx2) * (y - cy2)) / denom
        c = 1 - a - b
        return a >= 0 and b >= 0 and c >= 0

    for py in range(size):
        for px in range(size):
            # Background
            if not in_rounded_rect(px, py, size, size, radius):
                pixels.append((0, 0, 0, 0))  # transparent outside rounded rect
                continue

            bg = (15, 15, 15, 255)

            if in_triangle(px, py):
                pixels.append((255, 255, 255, 242))
            elif in_folder(px, py):
                pixels.append((255, 0, 0, 255))
            else:
                pixels.append(bg)

    return pixels


def run_pure_python():
    for s in SIZES:
        out    = os.path.join(HERE, f"icon{s}.png")
        pixels = render_pure_python(s)
        write_png(out, pixels, s)
        print(f"  pure-python → icon{s}.png")
    return True


# ── Main ──────────────────────────────────────────────────────────────────────
print("Generating icons…")
for label, fn in [
    ("cairosvg",    try_cairosvg),
    ("rsvg-convert",try_rsvg),
    ("inkscape",    try_inkscape),
    ("qlmanage",    try_qlmanage),
    ("pure-python", run_pure_python),
]:
    try:
        if fn():
            print(f"Done (method: {label})")
            sys.exit(0)
    except Exception as e:
        print(f"  {label} failed: {e}")

print("All methods failed.")
sys.exit(1)
