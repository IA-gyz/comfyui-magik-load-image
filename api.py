import hashlib
import logging
import os
import random

from aiohttp import web
from PIL import Image, ImageOps

import folder_paths
from server import PromptServer

from .util import IMAGE_EXTENSIONS, input_path

log = logging.getLogger(__name__)

THUMB_CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache", "thumbs")
THUMB_CACHE_MAX_FILES = 2000
# Pruning scans the whole cache directory; run it on only a small fraction of
# thumbnail requests so a large cache does not stall response times.
THUMB_PRUNE_CHANCE = 0.02


def image_info(full_path, rel):
    st = os.stat(full_path)
    with Image.open(full_path) as im:
        width, height = im.size
        fmt = (im.format or "").upper()
        has_alpha = "A" in im.getbands() or "transparency" in im.info
    return {
        "name": os.path.basename(full_path),
        "rel": rel,
        "size": st.st_size,
        "mtime": st.st_mtime,
        "width": width,
        "height": height,
        "format": fmt,
        "has_alpha": bool(has_alpha),
    }


async def magik_input_list(request):
    folder = (request.query.get("folder") or "").replace("\\", "/").strip("/")
    try:
        base = input_path(folder) if folder else folder_paths.get_input_directory()
    except ValueError:
        return web.json_response({"error": "invalid folder"}, status=400)
    if not os.path.isdir(base):
        return web.json_response({"error": "folder not found"}, status=404)
    images = []
    folders = []
    for entry in sorted(os.listdir(base)):
        full = os.path.join(base, entry)
        rel = f"{folder}/{entry}" if folder else entry
        if os.path.isdir(full):
            folders.append(rel)
            continue
        if os.path.splitext(entry)[1].lower() not in IMAGE_EXTENSIONS:
            continue
        try:
            images.append(image_info(full, rel))
        except Exception as exc:
            log.debug("Magik Load Image: skipping unreadable image %r: %s", rel, exc)
            continue
    return web.json_response({"folder": folder, "images": images, "folders": folders})


def thumb_cache_path(rel, width, st):
    key = hashlib.sha256(f"{rel}|{st.st_mtime_ns}|{st.st_size}|{width}".encode()).hexdigest()[:24]
    return os.path.join(THUMB_CACHE_DIR, key + ".jpg")


def prune_thumb_cache():
    try:
        files = [os.path.join(THUMB_CACHE_DIR, f) for f in os.listdir(THUMB_CACHE_DIR)]
    except OSError:
        return
    if len(files) <= THUMB_CACHE_MAX_FILES:
        return
    files.sort(key=lambda p: os.path.getmtime(p))
    for old in files[: len(files) - THUMB_CACHE_MAX_FILES]:
        try:
            os.remove(old)
        except OSError:
            pass


async def magik_input_thumb(request):
    rel = (request.query.get("path") or "").replace("\\", "/")
    if not rel:
        return web.Response(status=400)
    try:
        width = max(64, min(512, int(request.query.get("w", "256"))))
    except ValueError:
        width = 256
    try:
        full = input_path(rel)
    except ValueError:
        return web.Response(status=400)
    if not os.path.isfile(full):
        return web.Response(status=404)
    st = os.stat(full)
    cache_file = thumb_cache_path(rel, width, st)
    headers = {"Cache-Control": "public, max-age=86400"}
    if os.path.isfile(cache_file):
        return web.FileResponse(cache_file, headers=headers)
    try:
        with Image.open(full) as im:
            im = ImageOps.exif_transpose(im)
            im.thumbnail((width, width), Image.Resampling.LANCZOS)
            im = im.convert("RGB")
            os.makedirs(THUMB_CACHE_DIR, exist_ok=True)
            tmp = cache_file + f".{os.getpid()}.tmp"
            im.save(tmp, "JPEG", quality=82)
            os.replace(tmp, cache_file)
        if random.random() < THUMB_PRUNE_CHANCE:
            prune_thumb_cache()
    except Exception as exc:
        log.warning("Magik Load Image: thumbnail generation failed for %r: %s", rel, exc)
        return web.Response(status=415)
    return web.FileResponse(cache_file, headers=headers)


def register_routes():
    if PromptServer.instance is None:
        return
    routes = PromptServer.instance.routes
    routes.get("/magik/input/list")(magik_input_list)
    routes.get("/magik/input/thumb")(magik_input_thumb)