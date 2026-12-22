"""Contact sheets, picture comparison and video, using the OpenImageIO and FFmpeg that ship
inside Blender. Nothing else has to be installed, on any system."""

import os

import blf
import bpy
import imbuf
import OpenImageIO as oiio
from OpenImageIO import ImageBufAlgo as algo

import common

PAPER, INK = (0.93, 0.90, 0.84, 1), (0.10, 0.08, 0.08, 1)
CAPTION = 26


def read(path):
    picture = oiio.ImageBuf(path)
    if picture.has_error or not picture.initialized:
        raise common.ToolError("unreadable-image", f"Cannot read {path}: {picture.geterror()}", "Check the path, and that it is a picture and not a Git LFS pointer.")
    if picture.nchannels == 3:
        return algo.channels(picture, (0, 1, 2, 1.0), ("R", "G", "B", "A"))
    return picture


def write(picture, path):
    if not picture.write(path, oiio.UINT8):
        raise common.ToolError("write-failed", f"Cannot write {path}: {picture.geterror()}", "Check that the folder exists and the file is not open elsewhere.")


def on_paper(picture):
    paper = oiio.ImageBuf(oiio.ImageSpec(picture.spec().width, picture.spec().height, 4, oiio.FLOAT))
    algo.fill(paper, PAPER)
    return algo.over(algo.premult(picture), paper)


def spread(items, most, keep):
    """About `most` items, evenly spaced, always with the first, the last and those to keep."""
    if len(items) <= most:
        return items
    even = {round(i * (len(items) - 1) / (most - 1)) for i in range(most)}
    return [item for index, item in enumerate(items) if index in even or keep(item)]


def contact_sheet(items, path, columns):
    """items: (picture path, caption) in reading order."""
    pictures = [(read(name), text) for name, text in items]
    width = max(picture.spec().width for picture, _ in pictures)
    height = max(picture.spec().height for picture, _ in pictures) + CAPTION
    columns = min(columns, len(items))
    rows = -(-len(items) // columns)
    sheet = oiio.ImageBuf(oiio.ImageSpec(columns * width, rows * height, 4, oiio.FLOAT))
    algo.fill(sheet, PAPER)
    captions = []
    for index, (picture, text) in enumerate(pictures):
        x, y = index % columns * width, index // columns * height
        algo.paste(sheet, x, y, 0, 0, on_paper(picture))
        captions.append((x + 8, (rows * height) - (y + height) + 8, text))
    write(sheet, path)
    draw_captions(path, captions)


def draw_captions(path, captions):
    """Blender's own font drawing; its OpenImageIO is built without text. Y counts from below."""
    sheet = imbuf.load(path)
    font = 0
    blf.size(font, 16)
    blf.color(font, *INK)
    with blf.bind_imbuf(font, sheet):
        for x, y, text in captions:
            blf.position(font, x, y, 0)
            blf.draw_buffer(font, text)
    imbuf.write(sheet, filepath=path)


def work(job, report):
    """`compare`: how different two pictures are, and a heat map of where. Root-mean-square error is over
    all four channels, 0 to 1."""
    first, second = read(job["input"]), read(job["other"])
    sizes = [(picture.spec().width, picture.spec().height) for picture in (first, second)]
    if sizes[0] != sizes[1]:
        raise common.ToolError("size-differs", f"The pictures are {sizes[0]} and {sizes[1]} pixels.", "Render both with the same --size.")
    facts = algo.compare(first, second, 1 / 255, 1 / 255)
    changed = facts.nfail / (sizes[0][0] * sizes[0][1])
    report.data["difference"] = {"rms": round(facts.rms_error, 6), "largest": round(facts.maxerror, 4), "changed_pixels": round(changed, 4)}
    heat = algo.color_map(algo.mul(algo.maxchan(algo.absdiff(first, second)), 4.0), 0, "inferno")
    parts = []
    for name, picture in (("first", on_paper(first)), ("second", on_paper(second)), ("difference x4", heat)):
        path = f"{job['out']}/{name.split()[0]}.png"
        write(picture, path)
        parts.append((path, name))
    contact_sheet(parts, f"{job['out']}/compare.png", 3)
    report.output(f"{job['out']}/compare.png")
    if facts.rms_error > job["limit"]:
        report.problem("error", "pictures-differ", f"Difference {facts.rms_error:.4f} is over the limit of {job['limit']}.", f"Look at {job['out']}/compare.png.")


def movie(paths, target, size, step):
    """H.264 at real-time speed, on paper colour. Fewer frames mean a lower rate, never slow motion."""
    if size % 2:
        raise common.ToolError("odd-size", "Video needs an even picture size.", "Use an even --size.")
    if os.path.exists(target):
        os.remove(target)
    source = bpy.context.scene.render
    scene = bpy.data.scenes.new("movie")
    editor = scene.sequence_editor_create()
    paper = editor.strips.new_effect("paper", "COLOR", 1, 1, length=len(paths))
    paper.color = PAPER[:3]
    strip = editor.strips.new_image("frames", paths[0], 2, 1, fit_method="ORIGINAL")
    for path in paths[1:]:
        strip.elements.append(os.path.basename(path))
    strip.frame_final_duration = len(paths)
    strip.blend_type = "ALPHA_OVER"
    scene.frame_start, scene.frame_end = 1, len(paths)
    render = scene.render
    render.fps, render.fps_base = source.fps, source.fps_base * step
    render.resolution_x = render.resolution_y = size
    render.resolution_percentage, render.use_sequencer = 100, True
    scene.view_settings.view_transform = "Standard"
    render.image_settings.media_type, render.image_settings.file_format = "VIDEO", "FFMPEG"
    render.ffmpeg.format, render.ffmpeg.codec = "MPEG4", "H264"
    render.ffmpeg.constant_rate_factor, render.ffmpeg.audio_codec = "HIGH", "NONE"
    render.filepath, render.use_file_extension = target, False
    bpy.ops.render.render(animation=True, scene=scene.name)


def read_movie(path, fps):
    """Decode the file again: a video that cannot be opened, or plays at the wrong speed, must
    not count as made."""
    clip = bpy.data.movieclips.load(path)
    if not clip.frame_duration or abs(clip.fps - fps) > 0.01:
        raise common.ToolError("bad-video", f"{path} has {clip.frame_duration} frames at {clip.fps:g} fps; {fps:g} fps is right.", "Read blender.log beside the report.")
    return {"frames": clip.frame_duration, "fps": round(clip.fps, 3), "size": list(clip.size)}
