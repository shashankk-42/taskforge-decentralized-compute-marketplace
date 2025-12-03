# --- Base image with CUDA + cuDNN headers (required to build OpenCV with CUDA) ---
FROM nvidia/cuda:12.2.2-cudnn8-devel-ubuntu22.04

ENV DEBIAN_FRONTEND=noninteractive
ENV TZ=Etc/UTC

# --- System dependencies ---
RUN apt-get update && apt-get install -y --no-install-recommends \
    git wget curl unzip ca-certificates \
    build-essential cmake pkg-config \
    python3 python3-pip python3-dev python3-numpy \
    libgtk-3-dev \
    libavcodec-dev libavformat-dev libswscale-dev libswresample-dev \
    libxvidcore-dev libx264-dev libv4l-dev \
    libtbb2 libtbb-dev libjpeg-dev libpng-dev libtiff-dev libdc1394-dev \
 && apt-get clean \
 && rm -rf /var/lib/apt/lists/*

# --- Python tools & libs ---
RUN pip3 install --no-cache-dir --upgrade pip setuptools wheel \
    jupyter jupyterlab ipykernel black flake8 \
    numpy pandas matplotlib seaborn scikit-learn scipy tqdm

# --- AI/ML frameworks with GPU ---
RUN pip3 install --no-cache-dir \
    torch==2.2.2+cu121 \
    torchvision==0.17.2+cu121 \
    torchaudio==2.2.2+cu121 \
    --index-url https://download.pytorch.org/whl/cu121
RUN pip3 install --no-cache-dir 'tensorflow[and-cuda]==2.16.1'

# --- Build OpenCV with CUDA (lightweight) ---
WORKDIR /opt
RUN git clone --branch 4.9.0 --depth 1 https://github.com/opencv/opencv.git \
 && git clone --branch 4.9.0 --depth 1 https://github.com/opencv/opencv_contrib.git \
 && mkdir -p /opt/opencv/build

ARG CUDA_ARCH_BIN="7.5;8.6;8.9"

WORKDIR /opt/opencv/build
RUN cmake -D CMAKE_BUILD_TYPE=Release \
    -D CMAKE_INSTALL_PREFIX=/usr/local \
    -D OPENCV_EXTRA_MODULES_PATH=/opt/opencv_contrib/modules \
    -D WITH_CUDA=ON \
    -D WITH_CUDNN=ON \
    -D OPENCV_DNN_CUDA=ON \
    -D ENABLE_FAST_MATH=1 \
    -D CUDA_FAST_MATH=1 \
    -D WITH_CUBLAS=1 \
    -D CUDA_ARCH_BIN=${CUDA_ARCH_BIN} \
    -D BUILD_EXAMPLES=OFF \
    -D BUILD_TESTS=OFF \
    -D BUILD_DOCS=OFF \
    .. \
 && make -j"$(nproc)" && make install && ldconfig

# --- Clean up to reduce image size ---
RUN rm -rf /opt/opencv /opt/opencv_contrib

# --- NOTE ---
# Don’t run GPU checks at build time.
# After build, test GPU support inside a running container:
#   docker run --gpus all -it my-gpu-docker python3
#   >>> import torch, tensorflow as tf, cv2
#   >>> print(torch.cuda.is_available())
#   >>> print(tf.config.list_physical_devices('GPU'))
#   >>> print(cv2.getBuildInformation())

# --- Copy entrypoint script ---
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

WORKDIR /workspace
EXPOSE 8888

# Default command runs the entrypoint script
# Can be overridden to run Jupyter: docker run -p 8888:8888 image jupyter lab --ip=0.0.0.0 --allow-root --no-browser
CMD ["/entrypoint.sh"]
