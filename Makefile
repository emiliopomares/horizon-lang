# Horizon Model and Environment Setup

ONNX_DIR = onnx
ENV_DIR = env

.PHONY: all setup clean run-faiss

all: setup

setup: $(ENV_DIR)/bin/activate
	./setup_sdk.sh

$(ENV_DIR)/bin/activate:
	python3 -m venv $(ENV_DIR)
	./$(ENV_DIR)/bin/pip install --upgrade pip
	./$(ENV_DIR)/bin/pip install onnx onnxruntime faiss-cpu flask numpy

run-faiss: setup
	./$(ENV_DIR)/bin/python3 faiss_server.py

clean:
	rm -rf $(ENV_DIR)
	rm -rf $(ONNX_DIR)
	rm -rf third_party/onnxruntime
