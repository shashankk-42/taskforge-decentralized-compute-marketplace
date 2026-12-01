import os
import shutil
import stat
import subprocess
import sys
import zipfile
from pathlib import Path, PurePosixPath

archive = Path("/input/train.zip")
source = Path("/workspace/source")
output_dir = Path("/results/output")
max_uncompressed_bytes = 2 * 1024**3
max_result_bytes = 500 * 1024**2

if not archive.is_file():
    raise SystemExit("Training archive not found")

with zipfile.ZipFile(archive) as zipped:
    entries = zipped.infolist()
    if len(entries) > 10_000 or sum(item.file_size for item in entries) > max_uncompressed_bytes:
        raise SystemExit("Training archive exceeds extraction limits")
    for item in entries:
        name = PurePosixPath(item.filename)
        if name.is_absolute() or ".." in name.parts:
            raise SystemExit("Training archive contains an unsafe path")
        if stat.S_ISLNK(item.external_attr >> 16):
            raise SystemExit("Training archive contains a symbolic link")
    zipped.extractall(source)

train_scripts = sorted(
    script for script in source.rglob("train.py") if len(script.relative_to(source).parts) <= 4
)
if not train_scripts:
    raise SystemExit("Training archive must contain train.py at the root or within three folders")

train_script = train_scripts[0]
output_dir.mkdir(parents=True, exist_ok=True)
environment = os.environ.copy()
environment["TASKFORGE_OUTPUT_DIR"] = str(output_dir)
before_run = {}
for item in source.rglob("*"):
    if item.is_file() and not item.is_symlink():
        file_stat = item.stat()
        before_run[item.resolve()] = (file_stat.st_mtime_ns, file_stat.st_size)

subprocess.run(
    [sys.executable, str(train_script)],
    cwd=train_script.parent,
    check=True,
    env=environment,
)

for item in source.rglob("*"):
    if (
        not item.is_file()
        or item.is_symlink()
        or item.suffix == ".pyc"
        or "__pycache__" in item.parts
    ):
        continue
    file_stat = item.stat()
    previous_stat = before_run.get(item.resolve())
    if previous_stat is not None and previous_stat == (file_stat.st_mtime_ns, file_stat.st_size):
        continue
    target = output_dir / item.relative_to(source)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(item, target)

if not any(item.is_file() for item in output_dir.rglob("*")):
    raise SystemExit(
        "Training completed without generating result files. "
        "Write results to TASKFORGE_OUTPUT_DIR or create files beside train.py."
    )

output_zip = Path("/results/output.zip")
total_bytes = sum(item.stat().st_size for item in output_dir.rglob("*") if item.is_file())
if total_bytes > max_result_bytes:
    raise SystemExit("Training results exceed the 500 MiB upload limit")

with zipfile.ZipFile(output_zip, "w", compression=zipfile.ZIP_DEFLATED) as zipped:
    for item in output_dir.rglob("*"):
        if item.is_symlink():
            raise SystemExit("Training results contain a symbolic link")
        if item.is_file():
            zipped.write(item, item.relative_to(output_dir))

if not output_zip.is_file() or output_zip.stat().st_size == 0:
    raise SystemExit("Failed to create a non-empty result ZIP")
