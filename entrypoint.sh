#!/bin/bash
set -e

echo "TaskForge Docker Container - Starting..."

WORKSPACE="/workspace"

# Check if train.zip exists
if [ ! -f "$WORKSPACE/train.zip" ]; then
    echo "ERROR: train.zip not found in $WORKSPACE"
    exit 1
fi

echo "Unzipping train.zip..."
cd "$WORKSPACE"
unzip -q train.zip

# Locate train.py (support both root-level and nested folders, e.g. ./train/train.py)
TRAIN_SCRIPT=""
if [ -f "train.py" ]; then
    TRAIN_SCRIPT="train.py"
else
    TRAIN_SCRIPT=$(find . -maxdepth 3 -type f -name "train.py" | head -n 1 || true)
fi

if [ -z "$TRAIN_SCRIPT" ]; then
    echo "ERROR: train.py not found in extracted train.zip"
    exit 1
fi

TRAIN_DIR="$(dirname "$TRAIN_SCRIPT")"
SCRIPT_NAME="$(basename "$TRAIN_SCRIPT")"

echo "Running $SCRIPT_NAME from $TRAIN_DIR..."
cd "$TRAIN_DIR"
python3 "$SCRIPT_NAME"

echo "Training completed!"

# Ensure output directory exists and has at least one file
if [ ! -d "output" ] || [ -z "$(ls -A output 2>/dev/null)" ]; then
    echo "WARNING: No output files found, creating placeholder output.zip"
    mkdir -p output
    touch output/placeholder.txt
fi

echo "Zipping output files..."
zip -r "$WORKSPACE/output.zip" output/
echo "Output created successfully at $WORKSPACE/output.zip"

echo "TaskForge Docker Container - Completed!"
