import sys
import wave
import struct
import math
import os

def play_beep(duration, frequency):
    sample_rate = 44100
    num_samples = int(duration * sample_rate)
    amplitude = 16384
    
    # Generate sine wave samples
    data = []
    for i in range(num_samples):
        val = int(amplitude * math.sin(2 * math.pi * frequency * i / sample_rate))
        data.append(struct.pack('<h', val))
        
    temp_file = f"/tmp/beep_{frequency}_{int(duration*1000)}.wav"
    with wave.open(temp_file, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(b''.join(data))
        
    # Try pw-play first, then paplay, then aplay
    if os.system(f"pw-play {temp_file} >/dev/null 2>&1") != 0:
        if os.system(f"paplay {temp_file} >/dev/null 2>&1") != 0:
            os.system(f"aplay -q {temp_file} >/dev/null 2>&1")
            
    # Cleanup
    try:
        os.remove(temp_file)
    except:
        pass

if __name__ == "__main__":
    if len(sys.argv) >= 3:
        dur = float(sys.argv[1])
        freq = int(sys.argv[2])
        play_beep(dur, freq)
