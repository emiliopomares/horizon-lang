import sys

def check_balance(filename):
    with open(filename, 'r') as f:
        content = f.read()
    
    balance = 0
    for i, char in enumerate(content):
        if char == '{':
            balance += 1
        elif char == '}':
            balance -= 1
        
        if balance < 0:
            print(f"Error: Extra '}}' at character {i}")
            return
    
    if balance > 0:
        print(f"Error: {balance} missing '}}' at end of file")
    elif balance < 0:
        print(f"Error: {abs(balance)} extra '}}' at end of file")
    else:
        print("Braces are balanced")

if __name__ == "__main__":
    check_balance(sys.argv[1])
