"""Stands in for Ollama in test/install.test.sh: GET /api/version, POST /api/chat."""
import json, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, obj):
        data = json.dumps(obj).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_GET(self): self._send({"version": "0.0-test"})
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self._send({"x": 1} if os.environ.get("FAKE_BAD") else {"message": {"content": "ok"}})

HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
