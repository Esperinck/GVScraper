#!/usr/bin/env python3
"""Long-lived HTTP bridge worker for GVScraper.

Reads newline-delimited JSON requests from stdin and writes newline-delimited
JSON responses to stdout. A small thread pool lets the Node process keep its
event loop responsive while several images / provider pages are in flight.
Uses only the Python standard library; system proxy settings are honored by
urllib.
"""

import base64
import json
import os
import sys
import threading
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def header_pairs(message):
    pairs = []
    cookies = message.get_all("Set-Cookie") or []
    for value in cookies:
        pairs.append(["set-cookie", value])
    for key, value in message.items():
        if key.lower() == "set-cookie":
            continue
        pairs.append([key.lower(), value])
    return pairs


def fetch_one(payload):
    try:
        url = payload["url"]
        method = (payload.get("method") or "GET").upper()
        headers = payload.get("headers") or {}
        body = base64.b64decode(payload["body_b64"]) if payload.get("body_b64") is not None else None
        timeout = max(3, min(90, int(payload.get("timeout") or 25)))
        redirect = payload.get("redirect") or "follow"
        req = urllib.request.Request(url, data=body, headers=headers, method=method)
        handlers = [NoRedirect()] if redirect == "manual" else []
        opener = urllib.request.build_opener(*handlers)
        try:
            response = opener.open(req, timeout=timeout)
        except urllib.error.HTTPError as exc:
            response = exc
        data = response.read()
        status = int(getattr(response, "status", None) or response.getcode())
        final_url = response.geturl()
        return {
            "id": payload.get("id"),
            "ok": True,
            "status": status,
            "headers": header_pairs(response.headers),
            "body_b64": base64.b64encode(data).decode("ascii"),
            "url": final_url,
        }
    except Exception as exc:  # noqa: BLE001 - report any network failure to Node
        return {
            "id": payload.get("id"),
            "ok": False,
            "error": f"{type(exc).__name__}: {exc}",
        }


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        workers = max(1, min(16, int(os.environ.get("GVSCRAPER_PYTHON_WORKERS", "8"))))
    except ValueError:
        workers = 8
    executor = ThreadPoolExecutor(max_workers=workers)
    write_lock = threading.Lock()

    def emit(outcome):
        line = json.dumps(outcome, ensure_ascii=True, separators=(",", ":"))
        with write_lock:
            sys.stdout.write(line + "\n")
            sys.stdout.flush()

    def run(payload):
        emit(fetch_one(payload))

    try:
        for raw in sys.stdin:
            if not raw.strip():
                continue
            try:
                payload = json.loads(raw)
                if not isinstance(payload, dict):
                    raise ValueError("request must be an object")
            except Exception as exc:  # noqa: BLE001
                emit({"id": None, "ok": False, "error": f"Invalid request: {exc}"})
                continue
            executor.submit(run, payload)
    finally:
        executor.shutdown(wait=True)


if __name__ == "__main__":
    main()
