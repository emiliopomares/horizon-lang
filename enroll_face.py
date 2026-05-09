import requests
import numpy as np
import sys

def enroll(name, vector=None):
    if vector is None:
        vector = np.random.rand(512).astype('float32').tolist()
    
    url = "http://localhost:5005/add"
    data = {
        "name": name,
        "vector": vector
    }
    response = requests.post(url, json=data)
    print(response.json())

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python3 enroll_face.py <name>")
    else:
        enroll(sys.argv[1])
