import os

import folder_paths

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"}
BATCH_SEPARATOR = "\n"


def split_selection(image):
    if not isinstance(image, str):
        return []
    return [p.strip().replace("\\", "/") for p in image.split(BATCH_SEPARATOR) if p.strip()]


def input_path(rel):
    return folder_paths.get_annotated_filepath(rel)


def input_image_files():
    input_dir = folder_paths.get_input_directory()
    if not os.path.isdir(input_dir):
        return []
    files = []
    for dirpath, _subdirs, filenames in os.walk(input_dir):
        for name in filenames:
            if os.path.splitext(name)[1].lower() in IMAGE_EXTENSIONS:
                rel = os.path.relpath(os.path.join(dirpath, name), input_dir)
                files.append(rel.replace(os.sep, "/"))
    return sorted(files)