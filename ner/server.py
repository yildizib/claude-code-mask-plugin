"""Local NER server for the mask mod. Binds 127.0.0.1 only, exits after an idle period.

Usage: python server.py <port> [idle_seconds]
GET  /health -> 200 "ready" | 503 "loading"
POST /        -> body: text (utf-8); reply: JSON [{"s": start, "e": end, "l": "PER", "p": 0.98}, ...]
"""
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL = "savasy/bert-base-turkish-ner-cased"
PORT = int(sys.argv[1])
IDLE = int(sys.argv[2]) if len(sys.argv) > 2 else 1800
CHUNK = 1200

nlp = None
last = time.time()
lock = threading.Lock()


def load():
    global nlp
    from transformers import pipeline

    nlp = pipeline("ner", model=MODEL, aggregation_strategy="simple")


def chunks(text):
    pos = 0
    while pos < len(text):
        end = min(len(text), pos + CHUNK)
        if end < len(text):
            cut = text.rfind(" ", pos, end)
            end = cut if cut > pos else end
        yield pos, text[pos:end]
        pos = end


def spans(text):
    out = []
    for off, part in chunks(text):
        with lock:
            found = nlp(part)
        for x in found:
            out.append({"s": off + int(x["start"]), "e": off + int(x["end"]), "l": x["entity_group"], "p": round(float(x["score"]), 3)})
    return out


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, code, body, kind="text/plain; charset=utf-8"):
        data = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        global last
        last = time.time()
        self.reply(200 if nlp else 503, "ready" if nlp else "loading")

    def do_POST(self):
        global last
        last = time.time()
        if nlp is None:
            return self.reply(503, "loading")
        size = int(self.headers.get("Content-Length", 0))
        text = self.rfile.read(size).decode("utf-8", "ignore")
        self.reply(200, json.dumps(spans(text), ensure_ascii=False), "application/json")


def watchdog():
    while True:
        time.sleep(30)
        if time.time() - last > IDLE:
            os._exit(0)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    threading.Thread(target=load, daemon=True).start()
    threading.Thread(target=watchdog, daemon=True).start()
    server.serve_forever()
