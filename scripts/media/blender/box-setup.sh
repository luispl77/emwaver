#!/bin/bash
# Runs ON the rented GPU box (vast.ai, Ubuntu 22.04 CUDA image): Blender 4.5 LTS and the libs it needs headless.
set -e
V=4.5.9
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends wget xz-utils rsync libxi6 libxrender1 libxkbcommon0 libsm6 libxext6 \
  libxfixes3 libxxf86vm1 libgl1 libegl1 libglu1-mesa libx11-6 >/dev/null
mkdir -p /opt/work
if [ ! -x /opt/blender/blender ]; then
  wget -q https://download.blender.org/release/Blender4.5/blender-$V-linux-x64.tar.xz -O /tmp/b.tar.xz
  mkdir -p /opt/blender && tar -xJf /tmp/b.tar.xz -C /opt/blender --strip-components=1 && rm /tmp/b.tar.xz
fi
/opt/blender/blender --version | head -1
nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader
