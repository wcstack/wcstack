# A client that behaves like a browser uploading over HTTP/1.1: it sends the whole request body and reads the
# response only after the send finished or failed (Chromium reads after a send error too).
#   python3 late_reader.py <port> <path> <bytes> [bytes per second]
import socket
import sys
import time

port, path, size = int(sys.argv[1]), sys.argv[2], int(sys.argv[3])
rate = int(sys.argv[4]) if len(sys.argv) > 4 else 0
s = socket.create_connection(("127.0.0.1", port))
s.sendall(f"POST {path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/octet-stream\r\nContent-Length: {size}\r\n\r\n".encode())
chunk = b"\0" * 65536
sent, send_error, started = 0, None, time.time()
try:
    while sent < size:
        n = min(len(chunk), size - sent)
        s.sendall(chunk[:n])
        sent += n
        if rate:
            time.sleep(n / rate)
except OSError as e:
    send_error = type(e).__name__
elapsed = int((time.time() - started) * 1000)
try:
    s.settimeout(2)
    data = s.recv(4096)
    response = data.split(b"\r\n", 1)[0].decode() if data else "connection closed, no response"
except OSError as e:
    response = f"{type(e).__name__}, no response"
print(f"sent {sent} of {size} bytes in {elapsed} ms, send error: {send_error}; then read: {response}")
