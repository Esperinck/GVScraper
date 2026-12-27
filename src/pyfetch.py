#!/usr/bin/env python3
"""Tiny HTTP bridge used by GVScraper when Node fetch cannot reach a source.

Reads one JSON request from stdin and writes one JSON response to stdout.
Uses Python's standard library only; system proxy settings are honored by urllib.
"""

import base64
import json
import sys
import urllib.error
import urllib.request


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


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        payload = json.loads(sys.stdin.read() or "{}")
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
        outcome = {
            "ok": True,
            "status": status,
            "headers": header_pairs(response.headers),
            "body_b64": base64.b64encode(data).decode("ascii"),
            "url": final_url,
        }
        sys.stdout.write(json.dumps(outcome, ensure_ascii=True))
    except Exception as exc:  # noqa: BLE001 - report any network failure to Node
        sys.stdout.write(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=True))


if __name__ == "__main__":
    main()
