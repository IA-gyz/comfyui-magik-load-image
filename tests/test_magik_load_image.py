"""Tier-2 tests for the Magik Load Image ComfyUI node pack.

These run without a ComfyUI install: folder_paths, server and node_helpers
are stubbed via sys.modules (same conventions as
comfyui-magik-metadata-extract/tests/test_node.py). The pack directory
(its name contains hyphens, so it cannot be imported by name) is loaded as
a synthetic package so the internal relative imports (util/api/node) work.

Tests needing real Pillow/aiohttp/torch skip automatically when those
packages are unavailable. CI installs pillow+aiohttp; torch is too heavy
for CI, so the load_image execution tests only run in the local isolated
dev environment (.dev-comfyui/dev-venv).
"""

import asyncio
import importlib.util
import json
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
PKG = "magik_load_image_pack"


def _have(name):
    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, ValueError):
        return False


HAVE_PIL = _have("PIL")
HAVE_AIOHTTP = _have("aiohttp")
HAVE_TORCH = _have("torch")
HAVE_NUMPY = _have("numpy")


def install_stubs(input_dir):
    folder_paths = types.ModuleType("folder_paths")
    # Current ComfyUI keeps input/output/temp out of folder_names_and_paths.
    folder_paths.folder_names_and_paths = {"checkpoints": (["/nonexistent/models/checkpoints"], {".safetensors"})}
    folder_paths.input_directory = str(input_dir)

    def get_input_directory():
        return folder_paths.input_directory

    def get_filename_list(folder_name):
        folders = folder_paths.folder_names_and_paths[folder_name]
        return []

    def get_annotated_filepath(name, default_dir=None):
        base = os.path.abspath(default_dir or get_input_directory())
        full = os.path.abspath(os.path.join(base, name))
        # Mirror ComfyUI: reject paths that escape the input directory.
        if os.path.commonpath([base, full]) != base:
            raise ValueError(f"path escapes input directory: {name!r}")
        return full

    def exists_annotated_filepath(name):
        try:
            return os.path.exists(get_annotated_filepath(name))
        except ValueError:
            return False

    folder_paths.get_input_directory = get_input_directory
    folder_paths.get_filename_list = get_filename_list
    folder_paths.get_annotated_filepath = get_annotated_filepath
    folder_paths.exists_annotated_filepath = exists_annotated_filepath
    sys.modules["folder_paths"] = folder_paths

    server = types.ModuleType("server")
    server.PromptServer = type("PromptServer", (), {"instance": None})
    sys.modules["server"] = server

    node_helpers = types.ModuleType("node_helpers")
    node_helpers.pillow = lambda op, *args, **kwargs: op(*args, **kwargs)
    sys.modules["node_helpers"] = node_helpers

    # Only stub dependencies that are not actually installed, so tests use
    # real Pillow/numpy/torch/aiohttp when available.
    if not HAVE_PIL:
        pil = types.ModuleType("PIL")
        pil.Image = types.ModuleType("PIL.Image")
        pil.ImageOps = types.ModuleType("PIL.ImageOps")
        pil.ImageSequence = types.ModuleType("PIL.ImageSequence")
        sys.modules["PIL"] = pil
        sys.modules["PIL.Image"] = pil.Image
        sys.modules["PIL.ImageOps"] = pil.ImageOps
        sys.modules["PIL.ImageSequence"] = pil.ImageSequence

    if not HAVE_AIOHTTP:
        aiohttp = types.ModuleType("aiohttp")
        aiohttp.web = types.ModuleType("aiohttp.web")
        sys.modules["aiohttp"] = aiohttp
        sys.modules["aiohttp.web"] = aiohttp.web

    if not HAVE_TORCH:
        sys.modules["torch"] = types.ModuleType("torch")

    if not HAVE_NUMPY:
        sys.modules["numpy"] = types.ModuleType("numpy")

    return folder_paths


def load_pack():
    """Load util.py, api.py and node.py as a synthetic package."""
    pkg = types.ModuleType(PKG)
    pkg.__path__ = [str(REPO_ROOT)]
    sys.modules[PKG] = pkg
    mods = {}
    for name in ("util", "api", "node"):
        fullname = f"{PKG}.{name}"
        spec = importlib.util.spec_from_file_location(fullname, REPO_ROOT / f"{name}.py")
        mod = importlib.util.module_from_spec(spec)
        sys.modules[fullname] = mod
        spec.loader.exec_module(mod)
        mods[name] = mod
    return mods


def load_package():
    """Execute the pack __init__.py as the package itself."""
    for name in [n for n in sys.modules if n == PKG or n.startswith(PKG + ".")]:
        del sys.modules[name]
    spec = importlib.util.spec_from_file_location(
        PKG, REPO_ROOT / "__init__.py", submodule_search_locations=[str(REPO_ROOT)]
    )
    mod = importlib.util.module_from_spec(spec)
    sys.modules[PKG] = mod
    spec.loader.exec_module(mod)
    return mod


class PackTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.input_dir = Path(self.tmp.name) / "input"
        self.input_dir.mkdir()
        self.folder_paths = install_stubs(self.input_dir)
        self.mods = load_pack()
        self.node = self.mods["node"]
        self.api = self.mods["api"]


class PackageTests(PackTestCase):
    def test_package_exports(self):
        pkg = load_package()
        # load_package re-executes the modules, so class identity differs
        # from the instances loaded by setUp; compare the public contract.
        self.assertEqual(list(pkg.NODE_CLASS_MAPPINGS), ["MagikLoadImage"])
        self.assertEqual(pkg.NODE_DISPLAY_NAME_MAPPINGS["MagikLoadImage"], "Magik Load Image")
        self.assertEqual(pkg.WEB_DIRECTORY, "./web")
        cls = pkg.NODE_CLASS_MAPPINGS["MagikLoadImage"]
        self.assertEqual((cls.FUNCTION, cls.CATEGORY, cls.RETURN_TYPES), ("load_image", "Magik/image", ("IMAGE", "MASK")))


class InputTypesTests(PackTestCase):
    def setUp(self):
        super().setUp()
        (self.input_dir / "sub").mkdir()
        for name in ("a.png", "b.JPG", "c.webp", "note.txt"):
            (self.input_dir / name).touch()
        (self.input_dir / "sub" / "d.jpeg").touch()
        (self.input_dir / "sub" / "e.txt").touch()

    def test_get_filename_list_input_is_not_a_category(self):
        # Documents the regression scenario: current ComfyUI raises KeyError for "input".
        with self.assertRaises(KeyError):
            self.folder_paths.get_filename_list("input")

    def test_input_types_lists_images_recursively(self):
        image_input = self.node.MagikLoadImage.INPUT_TYPES()["required"]["image"]
        self.assertEqual(image_input[1], {"image_upload": True})
        self.assertEqual(image_input[0], ["a.png", "b.JPG", "c.webp", "sub/d.jpeg"])

    def test_input_types_empty_when_input_dir_missing(self):
        self.folder_paths.input_directory = str(self.input_dir / "does-not-exist")
        image_input = self.node.MagikLoadImage.INPUT_TYPES()["required"]["image"]
        self.assertEqual(image_input[0], [])


class ValidateInputsTests(PackTestCase):
    def test_empty_selection(self):
        self.assertEqual(self.node.MagikLoadImage.VALIDATE_INPUTS(""), "No image selected")
        self.assertEqual(self.node.MagikLoadImage.VALIDATE_INPUTS("  \n "), "No image selected")

    def test_missing_file(self):
        self.assertEqual(
            self.node.MagikLoadImage.VALIDATE_INPUTS("nope.png"), "Invalid image file: nope.png"
        )

    def test_valid_files(self):
        (self.input_dir / "a.png").touch()
        (self.input_dir / "sub").mkdir()
        (self.input_dir / "sub" / "b.png").touch()
        self.assertTrue(self.node.MagikLoadImage.VALIDATE_INPUTS("a.png\nsub/b.png"))

    def test_traversal_rejected(self):
        (Path(self.tmp.name) / "evil.png").touch()
        result = self.node.MagikLoadImage.VALIDATE_INPUTS("../evil.png")
        self.assertIsInstance(result, str)
        self.assertIn("Invalid image file", result)


class IsChangedTests(PackTestCase):
    def test_stable_for_unchanged_file(self):
        (self.input_dir / "a.png").write_bytes(b"x")
        self.assertEqual(
            self.node.MagikLoadImage.IS_CHANGED("a.png"),
            self.node.MagikLoadImage.IS_CHANGED("a.png"),
        )

    def test_changes_with_size(self):
        f = self.input_dir / "a.png"
        f.write_bytes(b"x")
        h1 = self.node.MagikLoadImage.IS_CHANGED("a.png")
        f.write_bytes(b"xx")
        self.assertNotEqual(h1, self.node.MagikLoadImage.IS_CHANGED("a.png"))

    def test_changes_with_mtime(self):
        f = self.input_dir / "a.png"
        f.write_bytes(b"x")
        h1 = self.node.MagikLoadImage.IS_CHANGED("a.png")
        os.utime(f, ns=(1_000_000_000_000_000_000, 1_000_000_000_000_000_000))
        self.assertNotEqual(h1, self.node.MagikLoadImage.IS_CHANGED("a.png"))

    def test_missing_file_changes_hash(self):
        (self.input_dir / "a.png").write_bytes(b"x")
        h_exists = self.node.MagikLoadImage.IS_CHANGED("a.png")
        (self.input_dir / "a.png").unlink()
        h_missing = self.node.MagikLoadImage.IS_CHANGED("a.png")
        self.assertNotEqual(h_exists, h_missing)

    def test_different_files_differ(self):
        (self.input_dir / "a.png").write_bytes(b"same")
        (self.input_dir / "b.png").write_bytes(b"same")
        self.assertNotEqual(
            self.node.MagikLoadImage.IS_CHANGED("a.png"),
            self.node.MagikLoadImage.IS_CHANGED("b.png"),
        )


@unittest.skipUnless(
    HAVE_TORCH and HAVE_NUMPY and HAVE_PIL, "requires real torch/numpy/Pillow (dev-venv)"
)
class LoadImageTests(PackTestCase):
    def setUp(self):
        super().setUp()
        from PIL import Image

        Image.new("RGBA", (4, 2), (255, 0, 0, 128)).save(self.input_dir / "rgba.png")
        Image.new("RGB", (4, 2), (255, 255, 255)).save(self.input_dir / "rgb.png")
        Image.new("RGBA", (3, 3), (0, 0, 255, 255)).save(self.input_dir / "big.png")
        # RGB source frames: Pillow's GIF writer collapses identical-palette
        # P-mode frames into one, so build the animation from RGB instead.
        frame1 = Image.new("RGB", (4, 2), (255, 0, 0))
        frame2 = Image.new("RGB", (4, 2), (0, 255, 0))
        frame1.save(
            self.input_dir / "anim.gif", save_all=True, append_images=[frame2], duration=100, loop=0
        )

    def load(self, selection):
        return self.node.MagikLoadImage().load_image(selection)

    def test_rgba_alpha_mask_inverted(self):
        import torch

        img, mask = self.load("rgba.png")
        self.assertEqual(tuple(img.shape), (1, 2, 4, 3))
        self.assertEqual(tuple(mask.shape), (1, 2, 4))
        self.assertEqual(img.dtype, torch.float32)
        # alpha 128 -> mask = 1 - 128/255 everywhere
        self.assertTrue(torch.allclose(mask, torch.full((1, 2, 4), 1.0 - 128 / 255.0)))
        # pure red preserved in 0-1 range
        self.assertTrue(torch.allclose(img, torch.tensor([[[[1.0, 0.0, 0.0]] * 4]]).expand(1, 2, 4, 3)))

    def test_no_alpha_zero_mask(self):
        import torch

        img, mask = self.load("rgb.png")
        self.assertTrue(torch.all(mask == 0))
        self.assertTrue(torch.all(img == 1.0))

    def test_multi_image_batch(self):
        img, mask = self.load("rgba.png\nrgb.png")
        self.assertEqual(tuple(img.shape), (2, 2, 4, 3))
        self.assertEqual(tuple(mask.shape), (2, 2, 4))

    def test_resolution_mismatch_skipped(self):
        img, _mask = self.load("rgba.png\nbig.png")
        self.assertEqual(img.shape[0], 1)

    def test_animated_frames_batched(self):
        img, mask = self.load("anim.gif")
        self.assertEqual(img.shape[0], 2)
        self.assertEqual(mask.shape[0], 2)

    def test_empty_selection_raises(self):
        with self.assertRaises(ValueError):
            self.load("")

    def test_unreadable_file_raises(self):
        (self.input_dir / "bad.png").write_bytes(b"not an image")
        with self.assertRaises(Exception):
            self.load("bad.png")


class FakeRequest:
    def __init__(self, query):
        self.query = query


@unittest.skipUnless(HAVE_AIOHTTP and HAVE_PIL, "requires real aiohttp/Pillow")
class RouteTests(PackTestCase):
    def setUp(self):
        super().setUp()
        self.thumb_dir = Path(self.tmp.name) / "thumbs"
        self.api.THUMB_CACHE_DIR = str(self.thumb_dir)

    def make_image(self, name="a.png", size=(4, 2), mode="RGBA"):
        from PIL import Image

        color = (255, 0, 0, 128) if mode == "RGBA" else (255, 0, 0)
        Image.new(mode, size, color).save(self.input_dir / name)

    # --- /magik/input/list ---

    def test_list_root(self):
        self.make_image("a.png")
        (self.input_dir / "sub").mkdir()
        self.make_image("sub/b.jpg", mode="RGB")
        (self.input_dir / "note.txt").touch()
        resp = asyncio.run(self.api.magik_input_list(FakeRequest({"folder": ""})))
        self.assertEqual(resp.status, 200)
        data = json.loads(resp.text)
        self.assertEqual(data["folder"], "")
        self.assertEqual([i["rel"] for i in data["images"]], ["a.png"])
        self.assertEqual(data["folders"], ["sub"])
        info = data["images"][0]
        self.assertEqual(info["name"], "a.png")
        self.assertEqual((info["width"], info["height"]), (4, 2))
        self.assertEqual(info["format"], "PNG")
        self.assertTrue(info["has_alpha"])

    def test_list_subfolder(self):
        (self.input_dir / "sub").mkdir()
        self.make_image("sub/b.jpg", mode="RGB")
        resp = asyncio.run(self.api.magik_input_list(FakeRequest({"folder": "sub"})))
        data = json.loads(resp.text)
        self.assertEqual(data["folder"], "sub")
        self.assertEqual([i["rel"] for i in data["images"]], ["sub/b.jpg"])
        self.assertFalse(data["images"][0]["has_alpha"])

    def test_list_invalid_folder(self):
        resp = asyncio.run(self.api.magik_input_list(FakeRequest({"folder": "../etc"})))
        self.assertEqual(resp.status, 400)

    def test_list_missing_folder(self):
        resp = asyncio.run(self.api.magik_input_list(FakeRequest({"folder": "nope"})))
        self.assertEqual(resp.status, 404)

    # --- /magik/input/thumb ---

    def test_thumb_creates_jpeg_cache(self):
        self.make_image()
        resp = asyncio.run(self.api.magik_input_thumb(FakeRequest({"path": "a.png", "w": "128"})))
        self.assertEqual(resp.status, 200)
        cached = list(self.thumb_dir.iterdir())
        self.assertEqual(len(cached), 1)
        self.assertTrue(cached[0].read_bytes()[:2] == b"\xff\xd8")  # JPEG magic

    def test_thumb_served_from_cache(self):
        self.make_image()
        req = FakeRequest({"path": "a.png", "w": "128"})
        asyncio.run(self.api.magik_input_thumb(req))
        cached = next(self.thumb_dir.iterdir())
        cached.write_bytes(b"cached-marker")
        resp = asyncio.run(self.api.magik_input_thumb(req))
        self.assertEqual(resp.status, 200)
        self.assertEqual(cached.read_bytes(), b"cached-marker")  # not regenerated

    def test_thumb_width_clamped(self):
        self.make_image()
        st = os.stat(self.input_dir / "a.png")
        for raw_w, clamped in (("10", 64), ("9999", 512), ("abc", 256)):
            asyncio.run(self.api.magik_input_thumb(FakeRequest({"path": "a.png", "w": raw_w})))
            expected = os.path.join(str(self.thumb_dir), os.path.basename(self.api.thumb_cache_path("a.png", clamped, st)))
            self.assertTrue(os.path.isfile(expected), f"w={raw_w!r} should clamp to {clamped}")

    def test_thumb_bad_path(self):
        self.assertEqual(
            asyncio.run(self.api.magik_input_thumb(FakeRequest({"path": ""}))).status, 400
        )
        self.assertEqual(
            asyncio.run(self.api.magik_input_thumb(FakeRequest({"path": "../evil.png"}))).status,
            400,
        )
        self.assertEqual(
            asyncio.run(self.api.magik_input_thumb(FakeRequest({"path": "nope.png"}))).status,
            404,
        )

    def test_thumb_unreadable_logs_and_415(self):
        (self.input_dir / "bad.png").write_bytes(b"not an image")
        with self.assertLogs(f"{PKG}.api", level="WARNING") as logs:
            resp = asyncio.run(self.api.magik_input_thumb(FakeRequest({"path": "bad.png"})))
        self.assertEqual(resp.status, 415)
        self.assertIn("bad.png", logs.output[-1])

    def test_prune_removes_oldest_beyond_cap(self):
        self.thumb_dir.mkdir(parents=True, exist_ok=True)
        old_cap = self.api.THUMB_CACHE_MAX_FILES
        self.api.THUMB_CACHE_MAX_FILES = 3
        try:
            for i in range(5):
                p = self.thumb_dir / f"f{i}.jpg"
                p.write_bytes(b"x")
                os.utime(p, ns=(i + 1, i + 1))
            self.api.prune_thumb_cache()
            remaining = sorted(p.name for p in self.thumb_dir.iterdir())
            self.assertEqual(remaining, ["f2.jpg", "f3.jpg", "f4.jpg"])
        finally:
            self.api.THUMB_CACHE_MAX_FILES = old_cap

    def test_prune_noop_under_cap(self):
        self.thumb_dir.mkdir(parents=True, exist_ok=True)
        (self.thumb_dir / "only.jpg").write_bytes(b"x")
        self.api.prune_thumb_cache()
        self.assertEqual([p.name for p in self.thumb_dir.iterdir()], ["only.jpg"])


if __name__ == "__main__":
    unittest.main()