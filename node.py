import hashlib
import os

import numpy as np
import torch
from PIL import Image, ImageOps, ImageSequence

import folder_paths
import node_helpers

from .util import input_image_files, input_path, split_selection

EXCLUDED_FORMATS = {"MPO"}


class MagikLoadImage:
    CATEGORY = "Magik/image"
    RETURN_TYPES = ("IMAGE", "MASK")
    RETURN_NAMES = ("IMAGE", "MASK")
    FUNCTION = "load_image"
    DESCRIPTION = (
        "Loads image(s) from the ComfyUI input folder through a rich browser UI "
        "(thumbnails with resolution overlay, subfolders, recent folders, search). "
        "Outputs IMAGE and MASK (alpha channel, inverted, like the legacy Load Image node). "
        "Selecting multiple images (Ctrl/Cmd-click) loads them as one batch."
    )
    SEARCH_ALIASES = ["magik load image", "load image", "open image", "import image"]

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "image": (input_image_files(), {"image_upload": True}),
            }
        }

    @classmethod
    def VALIDATE_INPUTS(cls, image):
        parts = split_selection(image)
        if not parts:
            return "No image selected"
        for part in parts:
            try:
                ok = folder_paths.exists_annotated_filepath(part)
            except ValueError:
                ok = False
            if not ok:
                return f"Invalid image file: {part}"
        return True

    @classmethod
    def IS_CHANGED(cls, image):
        m = hashlib.sha256()
        for part in split_selection(image):
            m.update(part.encode())
            try:
                st = os.stat(input_path(part))
                m.update(str(st.st_mtime_ns).encode())
                m.update(str(st.st_size).encode())
            except (ValueError, OSError):
                m.update(b"missing")
        return m.hexdigest()

    def load_image(self, image):
        parts = split_selection(image)
        if not parts:
            raise ValueError("No image selected")
        output_images = []
        output_masks = []
        w = h = None
        for part in parts:
            image_path = input_path(part)
            img = node_helpers.pillow(Image.open, image_path)
            for frame in ImageSequence.Iterator(img):
                if getattr(frame, "format", None) in EXCLUDED_FORMATS:
                    continue
                frame = node_helpers.pillow(ImageOps.exif_transpose, frame)
                if w is None:
                    w, h = frame.size
                if frame.size[0] != w or frame.size[1] != h:
                    continue
                if "A" in frame.getbands():
                    mask = np.array(frame.getchannel("A")).astype(np.float32) / 255.0
                    mask = 1.0 - torch.from_numpy(mask)
                else:
                    mask = torch.zeros((h, w), dtype=torch.float32)
                rgb = frame.convert("RGB")
                arr = np.array(rgb).astype(np.float32) / 255.0
                output_images.append(torch.from_numpy(arr)[None,])
                output_masks.append(mask.unsqueeze(0))
        if not output_images:
            raise ValueError(f"No loadable image frames in: {image!r}")
        return (torch.cat(output_images, dim=0), torch.cat(output_masks, dim=0))


NODE_CLASS_MAPPINGS = {"MagikLoadImage": MagikLoadImage}
NODE_DISPLAY_NAME_MAPPINGS = {"MagikLoadImage": "Magik Load Image"}