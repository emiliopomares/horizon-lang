import faiss
import numpy as np
from flask import Flask, request, jsonify
import os

app = Flask(__name__)

# Dimension for MobileFaceNet is 128
DIMENSION = 128
INDEX_FILE = "faiss_db/faces.index"
NAMES_FILE = "faiss_db/names.txt"

if not os.path.exists("faiss_db"):
    os.makedirs("faiss_db")

if os.path.exists(INDEX_FILE):
    index = faiss.read_index(INDEX_FILE)
    with open(NAMES_FILE, "r") as f:
        names = [line.strip() for line in f.readlines()]
else:
    index = faiss.IndexFlatL2(DIMENSION)
    names = []

@app.route('/add', methods=['POST'])
def add():
    data = request.json
    vec = np.array(data['vector'], dtype='float32').reshape(1, -1)
    name = data['name']
    index.add(vec)
    names.append(name)
    
    # Save state
    faiss.write_index(index, INDEX_FILE)
    with open(NAMES_FILE, "a") as f:
        f.write(name + "\n")
        
    return jsonify({"status": "success", "count": index.ntotal})

@app.route('/search', methods=['POST'])
def search():
    if index.ntotal == 0:
        return jsonify([])
        
    data = request.json
    vec = np.array(data['vector'], dtype='float32').reshape(1, -1)
    k = data.get('k', 1)
    D, I = index.search(vec, k)
    
    results = []
    for i in range(len(I[0])):
        idx = I[0][i]
        if idx != -1 and idx < len(names):
            results.append({
                "name": names[idx],
                "distance": float(D[0][i])
            })
    return jsonify(results)

@app.route('/status', methods=['GET'])
def status():
    return jsonify({"count": index.ntotal, "dimension": DIMENSION})

if __name__ == '__main__':
    print(f"FAISS Server starting on port 5005 (Dim: {DIMENSION})")
    app.run(host='0.0.0.0', port=5005)
