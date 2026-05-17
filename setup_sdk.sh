#!/usr/bin/env bash
set -e

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
THIRD_PARTY_DIR="$PROJECT_ROOT/third_party"
ONNX_DIR="$PROJECT_ROOT/onnx"
ONNXRUNTIME_DIR="$THIRD_PARTY_DIR/onnxruntime"

echo "=== Setting up Horizon SDKs and Dependencies ==="

# 1. Setup ONNX Runtime C++ SDK (v1.20.1)
    OS_TYPE="$(uname -s)"
    if [ "$OS_TYPE" = "Darwin" ]; then
        EXPECTED_LIB="$ONNXRUNTIME_DIR/lib/libonnxruntime.dylib"
        SDK_URL="https://github.com/microsoft/onnxruntime/releases/download/v1.20.1/onnxruntime-osx-universal2-1.20.1.tgz"
        SDK_FILENAME="onnxruntime-osx-universal2-1.20.1"
        echo "macOS detected."
    else
        EXPECTED_LIB="$ONNXRUNTIME_DIR/lib/libonnxruntime.so"
        SDK_URL="https://github.com/microsoft/onnxruntime/releases/download/v1.20.1/onnxruntime-linux-x64-1.20.1.tgz"
        SDK_FILENAME="onnxruntime-linux-x64-1.20.1"
        echo "Linux detected."
    fi

if [ ! -f "$EXPECTED_LIB" ] || [ ! -d "$ONNXRUNTIME_DIR/include" ]; then
    echo "ONNX Runtime C++ SDK (v1.20.1) not found or incorrect platform. Downloading..."
    mkdir -p "$THIRD_PARTY_DIR"
    TEMP_TGZ="/tmp/onnxruntime-sdk.tgz"
    wget -O "$TEMP_TGZ" "$SDK_URL"
    
    echo "Extracting SDK..."
    TEMP_EXTRACT_DIR="/tmp/onnxruntime_extract"
    mkdir -p "$TEMP_EXTRACT_DIR"
    tar -xzf "$TEMP_TGZ" -C "$TEMP_EXTRACT_DIR"
    
    # Move extracted folders
    rm -rf "$ONNXRUNTIME_DIR"
    mkdir -p "$ONNXRUNTIME_DIR"
    mv "$TEMP_EXTRACT_DIR"/"$SDK_FILENAME"/* "$ONNXRUNTIME_DIR"/
    
    # Cleanup
    rm -rf "$TEMP_EXTRACT_DIR"
    rm -f "$TEMP_TGZ"
    echo "ONNX Runtime C++ SDK setup completed successfully!"
else
    echo "ONNX Runtime C++ SDK is already present."
fi

# 2. Setup Model Files
echo "Checking and downloading model files..."
mkdir -p "$ONNX_DIR"

# Download yolov8n-face.onnx if missing
if [ ! -f "$ONNX_DIR/yolov8n-face.onnx" ]; then
    echo "Downloading yolov8n-face.onnx..."
    wget -O "$ONNX_DIR/yolov8n-face.onnx" "https://github.com/yakhyo/yolov8-face-onnx-inference/releases/download/weights/yolov8n-face.onnx"
fi

# Download mobilefacenet.onnx if missing
if [ ! -f "$ONNX_DIR/mobilefacenet.onnx" ]; then
    echo "Downloading mobilefacenet.onnx..."
    wget -O "$ONNX_DIR/mobilefacenet.onnx" "https://raw.githubusercontent.com/Anmolawasthi117/oat/main/public/models/w600k_mbf.onnx"
fi

# Download yolo.onnx if missing
if [ ! -f "$ONNX_DIR/yolo.onnx" ]; then
    echo "Downloading yolo.onnx..."
    wget -O "$ONNX_DIR/yolo.onnx" "https://huggingface.co/onnxmodelzoo/yolov2-coco-9/resolve/main/model.onnx"
fi

echo "=== All SDKs and Model Files Are Ready! ==="
