# Horizon Model and Environment Setup

ONNX_DIR = onnx
ENV_DIR = env

YOLO_FACE_URL = https://github.com/yakhyo/yolov8-face-onnx-inference/releases/download/weights/yolov8n-face.onnx
MBF_URL = https://raw.githubusercontent.com/Anmolawasthi117/oat/main/public/models/w600k_mbf.onnx

.PHONY: all setup models clean run-faiss

all: setup models

setup: $(ENV_DIR)/bin/activate

$(ENV_DIR)/bin/activate:
	python3 -m venv $(ENV_DIR)
	./$(ENV_DIR)/bin/pip install --upgrade pip
	./$(ENV_DIR)/bin/pip install onnx onnxruntime faiss-cpu flask numpy

models: $(ONNX_DIR)/yolov8n-face.onnx $(ONNX_DIR)/mobilefacenet.onnx

$(ONNX_DIR)/yolov8n-face.onnx:
	mkdir -p $(ONNX_DIR)
	wget -O $@ $(YOLO_FACE_URL)

$(ONNX_DIR)/mobilefacenet.onnx:
	mkdir -p $(ONNX_DIR)
	wget -O $@ $(MBF_URL)

run-faiss: setup
	./$(ENV_DIR)/bin/python3 faiss_server.py

clean:
	rm -rf $(ENV_DIR)
	rm -rf $(ONNX_DIR)/yolov8n-face.onnx
	rm -rf $(ONNX_DIR)/mobilefacenet.onnx
