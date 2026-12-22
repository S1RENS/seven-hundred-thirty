"""Turn every source image in assets/raw/ into the game's one look.

All look parameters live in tools/look.toml, so re-tuning the whole game is
one edit and a rerun. Sources can be paintings, photos or AI fill-ins; the
point of the treatment is that afterwards they read as one artist.

    .venv/bin/python tools/treat.py          # chosen treatment -> assets/web/<name>-<w>.webp
    .venv/bin/python tools/treat.py --all    # every treatment + m0.html comparison page
"""

import argparse
import copy
import html
import sys
import tomllib
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "assets" / "raw"
WEB = ROOT / "assets" / "web"
BLUE_NOISE = ROOT / "tools" / "bluenoise-64.png"
TREATMENTS = ("dither", "etching", "duotone")
SOURCE_EXT = {".jpg", ".jpeg", ".png", ".webp"}


# ---------------------------------------------------------------- config

def deep_merge(base, over):
    out = copy.deepcopy(base)
    for k, v in over.items():
        out[k] = deep_merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def load_look():
    look = tomllib.loads((ROOT / "tools" / "look.toml").read_text())
    per_image = look.pop("images", {})
    return look, per_image


def hex_rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255


# ---------------------------------------------------------------- blue noise

def make_blue_noise(n=64, sigma=1.5, seed=7):
    """Void-and-cluster (Ulichney 1993): a threshold map with no low-frequency
    clumps, so dithered areas look like even grain rather than a grid."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:n, 0:n]
    d = lambda a: np.minimum(a, n - a)
    kernel = np.exp(-(d(yy) ** 2 + d(xx) ** 2) / (2 * sigma ** 2))

    def energy(pattern):
        return np.real(np.fft.ifft2(np.fft.fft2(pattern) * np.fft.fft2(kernel)))

    def tightest(pattern, e):  # minority pixel with most neighbours
        return np.unravel_index(np.where(pattern, e, -np.inf).argmax(), pattern.shape)

    def largest_void(pattern, e):
        return np.unravel_index(np.where(pattern, np.inf, e).argmin(), pattern.shape)

    # initial pattern, relaxed until stable
    proto = (rng.random((n, n)) < 0.1).astype(np.float64)
    while True:
        e = energy(proto)
        c = tightest(proto, e)
        proto[c] = 0
        e = energy(proto)
        v = largest_void(proto, e)
        proto[v] = 1
        if v == c:
            break

    ranks = np.zeros((n, n), dtype=np.int32)
    ones = int(proto.sum())
    # phase 1: rank the initial ones, removing tightest clusters
    p = proto.copy()
    e = energy(p)
    for r in range(ones - 1, -1, -1):
        c = tightest(p, e)
        p[c] = 0
        e -= np.roll(np.roll(kernel, c[0], 0), c[1], 1)
        ranks[c] = r
    # phase 2: fill largest voids up to half
    p = proto.copy()
    e = energy(p)
    for r in range(ones, n * n // 2):
        v = largest_void(p, e)
        p[v] = 1
        e += np.roll(np.roll(kernel, v[0], 0), v[1], 1)
        ranks[v] = r
    # phase 3: zeros are now the minority; fill their tightest clusters
    inv = 1 - p
    e = energy(inv)
    for r in range(n * n // 2, n * n):
        c = tightest(inv, e)
        inv[c] = 0
        e -= np.roll(np.roll(kernel, c[0], 0), c[1], 1)
        ranks[c] = r
    return (ranks.astype(np.float32) + 0.5) / (n * n)


def blue_noise():
    if not BLUE_NOISE.exists():
        print("generating blue noise (once)...", file=sys.stderr)
        Image.fromarray((make_blue_noise() * 65535).astype(np.uint16)).save(BLUE_NOISE)
    return np.asarray(Image.open(BLUE_NOISE), dtype=np.float32) / 65535


def tiled(tex, h, w, offset=(0, 0)):
    t = np.roll(np.roll(tex, offset[0], 0), offset[1], 1)
    return np.tile(t, (h // t.shape[0] + 1, w // t.shape[1] + 1))[:h, :w]


# ---------------------------------------------------------------- shared steps

def load_source(path, look):
    img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    if "crop" in look:
        l, t, r, b = look["crop"]
        img = img.crop((round(l * img.width), round(t * img.height), round(r * img.width), round(b * img.height)))
    if "pad_to" in look and img.width / img.height < look["pad_to"]:
        # an object photographed on a plain ground: widen the ground instead of
        # letting the 16:10 frame crop the object
        border = np.concatenate([np.asarray(img)[[0, -1]].reshape(-1, 3), np.asarray(img)[:, [0, -1]].reshape(-1, 3)])
        canvas = Image.new("RGB", (round(img.height * look["pad_to"]), img.height), tuple(int(c) for c in np.median(border, axis=0)))
        canvas.paste(img, ((canvas.width - img.width) // 2, 0))
        img = canvas
    return img


def resize(img, width):
    return img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)


def tone(rgb_img, look, treatment):
    """Grey value in [0,1] (1 = paper) after clarity, sharpening, equalising,
    levels and gamma. A treatment section may carry its own [x.tone] overrides."""
    t = deep_merge(look["tone"], look[treatment].get("tone", {}))
    g = rgb_img.convert("L")
    scale = rgb_img.width / 1600
    if t["clarity_percent"]:  # large-radius unsharp = local contrast
        g = g.filter(ImageFilter.UnsharpMask(t["clarity_radius"] * scale, t["clarity_percent"], 0))
    g = g.filter(ImageFilter.UnsharpMask(t["sharpen_radius"] * scale, t["sharpen_percent"], 2))
    v = np.asarray(g, dtype=np.float32) / 255
    # partial histogram equalisation pulls every source towards the same tonal
    # spread, so a dark varnished oil and a pale lithograph sit together
    eq = np.asarray(ImageOps.equalize(g), dtype=np.float32) / 255
    v = v + (eq - v) * t["equalize"]
    lo, hi = np.percentile(v, [t["clip_low"], t["clip_high"]])
    v = np.clip((v - lo) / max(hi - lo, 1e-3), 0, 1)
    return v ** (1 / t["gamma"])


def hue_mask(hsv, a):
    hue, sat, val = hsv[..., 0] * 360, hsv[..., 1], hsv[..., 2]
    return ((hue >= a["hue_min"]) & (hue <= a["hue_max"]) & (sat >= a["sat_min"]) & (val >= a["val_min"])).astype(np.float32)


def accent_mask(name, rgb_img, look):
    """Where the yellow goes. A hand-painted mask wins. Otherwise hue isolation,
    limited to the image's accent.regions (box or poly) if it has any: varnished oils are
    yellowish all over, so unrestricted hue isolation paints the snow too."""
    a = look["accent"]
    w, h = rgb_img.size
    hand = RAW / f"{name}.mask.png"
    if hand.exists():
        m = np.asarray(Image.open(hand).convert("L").resize((w, h), Image.LANCZOS), dtype=np.float32) / 255
    elif a["mode"] == "hue":
        hsv = np.asarray(rgb_img.convert("HSV"), dtype=np.float32) / 255
        if not a.get("regions"):
            m = hue_mask(hsv, a)
        else:
            m = np.zeros((h, w), dtype=np.float32)
            for region in a["regions"]:
                if "poly" in region:  # follow the architecture: a wall's corners, not a rectangle
                    shape = Image.new("L", (w, h))
                    ImageDraw.Draw(shape).polygon([(x * w, y * h) for x, y in region["poly"]], fill=255)
                    m = np.maximum(m, hue_mask(hsv, {**a, **region}) * (np.asarray(shape) > 0))
                    continue
                l, t, r, b = region["box"]
                box = (slice(round(t * h), round(b * h)), slice(round(l * w), round(r * w)))
                m[box] = np.maximum(m[box], hue_mask(hsv[box], {**a, **region}))
    else:
        return np.zeros((h, w), dtype=np.float32)
    soft = max(1, round(a["softness"] * w / 1600))
    m = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(soft))
    return np.asarray(m, dtype=np.float32) / 255 * a["strength"]


def mix(a, b, t):
    return a + (b - a) * t[..., None]


def to_img(rgb):
    return Image.fromarray((np.clip(rgb, 0, 1) * 255).round().astype(np.uint8))


# ---------------------------------------------------------------- treatments

def dither(name, src, look):
    """1-bit blue-noise ordered dither; yellow shows only in the paper dots."""
    c = look["colors"]
    scale = look["dither"]["pixel_scale"]
    small = resize(src, look["output"]["widths"][0] // scale)
    v = tone(small, look, "dither")
    h, w = v.shape
    noise = blue_noise()
    ink = v < tiled(noise, h, w)
    m = accent_mask(name, small, look)
    yellow = m > tiled(noise, h, w, offset=(17, 41))  # dither the mask edge too
    rgb = np.where(ink[..., None], hex_rgb(c["ink"]), np.where(yellow[..., None], hex_rgb(c["yellow"]), hex_rgb(c["paper"])))
    return to_img(rgb).resize((w * scale, h * scale), Image.NEAREST)


def etching(name, src, look, warp=None):
    """Engraved line screen: lines thicken in the shadows, cross in the darks.
    `warp` moves the picture under the screen (see motion); the screen stays put."""
    c, e = look["colors"], look["etching"]
    width = look["output"]["widths"][0]
    ss = 2  # supersample, then downsample for clean anti-aliased lines
    big = resize(src, width * ss)
    v = tone(big, look, "etching")
    v = np.clip(v / e["paper_above"], 0, 1)  # engravers leave the lights as bare paper
    if warp:
        v = warp(v)
    h, w = v.shape
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    p = e["period"] * ss
    wob = e["wobble"] * ss
    tri = lambda u: np.abs(2 * ((u / p) % 1) - 1)  # 0 on the line centre, 1 between lines
    t1 = tri(x + y + wob * np.sin(y / (37 * ss)))
    t2 = tri(x - y + wob * np.sin(x / (41 * ss)))
    ink = (t1 < 1 - v).astype(np.float32)
    dark = np.clip(1 - v / e["cross_below"], 0, 1)
    ink = np.maximum(ink, (t2 < dark * 0.8).astype(np.float32))
    paper = mix(np.broadcast_to(hex_rgb(c["paper"]), (h, w, 3)), hex_rgb(c["yellow"]), accent_mask(name, big, look))
    rgb = mix(paper, hex_rgb(c["ink"]), ink)
    return to_img(rgb).resize((width, round(h / ss)), Image.LANCZOS)


def duotone(name, src, look):
    """Continuous sepia: the painting survives, recoloured to ink-to-paper."""
    c, d = look["colors"], look["duotone"]
    img = resize(src, look["output"]["widths"][0])
    v = tone(img, look, "duotone")
    h, w = v.shape
    v = v + np.random.default_rng(3).normal(0, d["grain"], v.shape).astype(np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    r2 = ((xx / w - 0.5) ** 2 + (yy / h - 0.5) ** 2) * 2
    v = np.clip(v * (1 - d["vignette"] * r2), 0, 1)
    ink, mid, paper = hex_rgb(c["ink"]), hex_rgb(d["mid"]), hex_rgb(c["paper"])
    lo = mix(np.broadcast_to(ink, (h, w, 3)), mid, np.clip(v * 2, 0, 1))
    rgb = mix(lo, paper, np.clip(v * 2 - 1, 0, 1))
    rgb = mix(rgb, hex_rgb(c["yellow"]) * (0.35 + 0.65 * v[..., None]), accent_mask(name, img, look))
    return to_img(rgb)


# ---------------------------------------------------------------- output

def look_palette(look, steps=6):
    """Fixed palette of ramps between the look's own colours. Line art is
    high-frequency, so it only stays small as a few-colour lossless image;
    median-cut would drop the yellow, which is too small an area to win a slot."""
    ink, paper, yellow = (hex_rgb(look["colors"][k]) for k in ("ink", "paper", "yellow"))
    ts = np.linspace(0, 1, steps)
    cols = [a + (b - a) * t for a, b in ((ink, paper), (ink, yellow), (yellow, paper)) for t in ts]
    flat = [round(float(x) * 255) for col in cols for x in col]
    pal = Image.new("P", (1, 1))
    pal.putpalette(flat + flat[-3:] * (256 - len(cols)))
    return pal


def save(img, name, treatment, look, suffix):
    """Writes <name><suffix>-<w>.webp for every configured width."""
    lossless = treatment in ("dither", "etching")  # crisp dots/lines smear under lossy webp
    out = []
    for w in look["output"]["widths"]:
        im = img if img.width == w else img.resize((w, round(img.height * w / img.width)),
                                                    Image.NEAREST if treatment == "dither" else Image.LANCZOS)
        if treatment == "etching":
            im = im.quantize(palette=look_palette(look), dither=Image.Dither.NONE)
        path = WEB / f"{name}{suffix}-{w}.webp"
        im.save(path, lossless=lossless, quality=82, method=6)
        out.append(path)
    return out


# ---------------------------------------------------------------- motion

def motion_envelope(m, h, w, blur):
    """How much each pixel may move: the motion polygons, feathered."""
    mask = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(mask)
    for poly in m["polys"]:
        draw.polygon([(x * w, y * h) for x, y in poly], fill=255)
    return np.asarray(mask.filter(ImageFilter.GaussianBlur(blur)), dtype=np.float32) / 255


def slide_rows(v, env, m, phase, k):
    """Rows of the picture slide sideways in a wave that rises (heat) or runs
    toward you (water) through one cycle as phase goes 0 -> 1, so the loop is
    seamless. k converts the look's px (at the first output width) to v's px."""
    ys, xs = np.nonzero(env > 0.002)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    y = np.arange(y0, y1, dtype=np.float32)[:, None]
    x = np.arange(x0, x1, dtype=np.float32)[None, :]
    wave, sign = m["wave"] * k, 1 if m["kind"] == "heat" else -1
    dx = (m["amp"] * k * env[y0:y1, x0:x1] * np.sin(2 * np.pi * (y / wave + sign * phase))
          * (0.6 + 0.4 * np.sin(2 * np.pi * (x / (wave * 9) - phase))))
    at = np.clip(x + dx, 0, v.shape[1] - 1)
    i0 = np.floor(at).astype(np.int64)
    f = (at - i0).astype(np.float32)
    i1 = np.minimum(i0 + 1, v.shape[1] - 1)
    rows = v[y0:y1]
    out = v.copy()
    out[y0:y1, x0:x1] = np.take_along_axis(rows, i0, 1) * (1 - f) + np.take_along_axis(rows, i1, 1) * f
    return out


def motion(name, src, look):
    """<name>-motion-<w>.webp: an animated loop of the part of the plate that moves,
    engraved frame by frame, so the line screen stays still and only the picture
    under it moves. Transparent elsewhere; the reader lays it over the still plate."""
    m = look["motion"]
    if look["treatment"] != "etching":
        print(f"{name:12} motion needs the etching look, skipped")
        return []
    width = look["output"]["widths"][0]
    envs = {}

    def warp_at(phase):
        def warp(v):
            k = v.shape[1] / width
            if v.shape not in envs:
                envs[v.shape] = motion_envelope(m, *v.shape, m.get("feather", 12) * k)
            return slide_rows(v, envs[v.shape], m, phase, k)
        return warp

    frames = [etching(name, src, look, warp_at(i / m["frames"])) for i in range(m["frames"])]
    env = next(iter(envs.values()))
    pal, out = look_palette(look), []
    for w in look["output"]["widths"]:
        h = round(frames[0].height * w / frames[0].width)
        alpha = Image.fromarray(((env > 0.002) * 255).astype(np.uint8)).resize((w, h), Image.NEAREST).filter(ImageFilter.MaxFilter(5))
        seq = []
        for f in frames:
            im = f if f.width == w else f.resize((w, h), Image.LANCZOS)
            im = im.quantize(palette=pal, dither=Image.Dither.NONE).convert("RGBA")
            im.putalpha(alpha)
            seq.append(im)
        path = WEB / f"{name}-motion-{w}.webp"
        seq[0].save(path, save_all=True, append_images=seq[1:], duration=m["ms"], loop=0, lossless=True, method=4, minimize_size=True)
        out.append(path)
    return out


def sources():
    return sorted(p for p in RAW.iterdir() if p.suffix.lower() in SOURCE_EXT and not p.stem.endswith(".mask"))


OPENING = ("On an exceptionally hot evening early in July a young man came out of the garret in which "
           "he lodged in S⸺ Place and walked slowly, as though in hesitation, towards K⸺ bridge. "
           "He had successfully avoided meeting his landlady on the staircase. His garret was under the "
           "roof of a high, five-storied house and was more like a cupboard than a room.")


def in_situ(rows, scene="tavern"):
    """Each treatment as it would sit in the game: a slowly panning plate over
    Garnett's opening, so motion shimmer and type pairing can be judged too."""
    outs = next((o for n, _, o in rows if n == scene), None)
    if not outs:
        return ""
    pages = []
    for t, path in outs:
        pages.append(f"""<article class="page">
  <div class="plate"><img src="{path.relative_to(ROOT)}" alt=""></div>
  <div class="text"><p class="lead">{OPENING}</p>
  <ul class="voices"><li><b>The Theory</b> All is in a man’s hands and he lets it all slip from cowardice, that’s an axiom.</li>
  <li><b>Fever</b> The heat in the street was terrible: and the airlessness, the bustle and the plaster.</li></ul></div>
  <div class="label">{t}</div></article>""")
    return f'<h2>In the game: {scene}, panning, over the opening lines</h2><div class="pages">{"".join(pages)}</div>'


def write_contact_sheet(rows):
    """m0.html: each source beside all three treatments, for choosing the look."""
    cards = []
    for name, src, outs in rows:
        cells = [f'<figure><img src="{html.escape(src)}" loading="lazy"><figcaption>source</figcaption></figure>']
        for t, path in outs:
            size = path.stat().st_size // 1024
            cells.append(f'<figure><a href="{path.relative_to(ROOT)}"><img src="{path.relative_to(ROOT)}" loading="lazy"></a>'
                         f'<figcaption>{t} <span>{size} KB</span></figcaption></figure>')
        cards.append(f'<section><h2>{html.escape(name)}</h2><div class="row">{"".join(cells)}</div></section>')
    (ROOT / "m0.html").write_text(f"""<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>M0 style test</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,600;1,400&display=swap" rel="stylesheet">
<style>
  .pages {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 16px; }}
  .page {{ position: relative; background: #ebe3d3; color: #1d1a17; font: 19px/1.55 'EB Garamond', Georgia, serif; }}
  .plate {{ aspect-ratio: 16 / 10; overflow: hidden; }}
  .plate img {{ height: 100%; object-fit: cover; animation: pan 24s ease-in-out infinite alternate; }}
  @keyframes pan {{ from {{ transform: scale(1.0) translate(0, 0); }} to {{ transform: scale(1.06) translate(-2%, -1%); }} }}
  @media (prefers-reduced-motion: reduce) {{ .plate img {{ animation: none; }} }}
  .text {{ padding: 20px 24px 28px; }}
  .lead {{ color: #1d1a17; max-width: none; margin: 0 0 16px; }}
  .lead::first-letter {{ font-size: 3.1em; float: left; line-height: .85; padding: 4px 6px 0 0; }}
  .voices {{ list-style: none; padding: 0; margin: 0; font-style: italic; }}
  .voices li {{ padding: 6px 0 6px 12px; border-left: 2px solid #d8b440; margin: 8px 0; }}
  .voices b {{ font-style: normal; font-weight: 600; font-variant: small-caps; letter-spacing: .04em; margin-right: 6px; }}
  .label {{ position: absolute; top: 8px; left: 8px; background: #1d1a17; color: #ebe3d3; padding: 2px 8px;
            font: 12px/1.6 Georgia, serif; letter-spacing: .05em; text-transform: uppercase; }}
  body {{ margin: 0; padding: 24px 16px 64px; background: #11100e; color: #ebe3d3; font: 15px/1.5 Georgia, serif; }}
  h1 {{ font-weight: normal; margin: 0 0 4px; }} p {{ color: #a89f8f; margin: 0 0 32px; max-width: 60ch; }}
  h2 {{ font-weight: normal; font-style: italic; margin: 40px 0 12px; }}
  .row {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 12px; }}
  figure {{ margin: 0; }} img {{ width: 100%; display: block; }}
  figcaption {{ padding: 6px 0; letter-spacing: .05em; text-transform: uppercase; font-size: 12px; }}
  figcaption span {{ color: #6f685d; margin-left: 8px; }}
</style>
<h1>Seven Hundred and Thirty Steps: style test</h1>
<p>Each source next to the three treatments. Click a treatment to see it full size. Pick one,
and say if any of them looks cheap. Every value can be tuned in tools/look.toml.</p>
{in_situ(rows)}
{"".join(cards)}
""")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true", help="render every treatment and write m0.html")
    ap.add_argument("only", nargs="*", help="limit to these source names")
    args = ap.parse_args()
    base, per_image = load_look()
    WEB.mkdir(parents=True, exist_ok=True)
    fns = {"dither": dither, "etching": etching, "duotone": duotone}
    rows = []
    for path in sources():
        name = path.stem
        if args.only and name not in args.only:
            continue
        look = deep_merge(base, per_image.get(name, {}))
        src = load_source(path, look)
        chosen = TREATMENTS if args.all else (look["treatment"],)
        outs = []
        for t in chosen:
            files = save(fns[t](name, src, look), name, t, look, f".{t}" if args.all else "")
            outs.append((t, files[0]))
            print(f"{name:12} {t:8} -> {', '.join(f.name for f in files)}")
        if "motion" in look and not args.all:
            files = motion(name, src, look)
            print(f"{name:12} motion   -> {', '.join(f.name for f in files)}")
        rows.append((name, str(path.relative_to(ROOT)), outs))
    if args.all:
        write_contact_sheet(rows)
        print("wrote m0.html")


if __name__ == "__main__":
    main()
