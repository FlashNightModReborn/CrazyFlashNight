#!/usr/bin/env python3
"""Bounded loopback-only FP20 XMLSocket log sink; never executes received text."""
import argparse
import hashlib
import http.server
import threading
import json
from pathlib import Path
import re
import selectors
import socket
import time


def atomic_json(path: Path, value: dict):
    if path.exists():
        raise FileExistsError("preserve existing collector receipt: " + str(path))
    pending = path.with_name(path.name + ".pending")
    with pending.open("x", encoding="utf-8") as file:
        json.dump(value, file, indent=2)
        file.write("\n")
    pending.replace(path)


def serve_oracle(out: Path, run_id: str):
    """One exact CS6 movie, once, on loopback. No change to Flash trust settings."""
    path = out / "HurtboxOracle.swf"
    class Movie(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            if (self.path != "/" + run_id + "/HurtboxOracle.swf" or not path.is_file()
                    or path.resolve().parent != out.resolve() or (out / "served.json").exists()):
                self.send_error(404)
                return
            data = path.read_bytes()
            atomic_json(out / "served.json", {"run_id": run_id, "url": url, "bytes": len(data),
                        "sha256": hashlib.sha256(data).hexdigest()})
            self.send_response(200)
            self.send_header("Content-Type", "application/x-shockwave-flash")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
    httpd = http.server.HTTPServer(("127.0.0.1", 0), Movie)
    url = f"http://127.0.0.1:{httpd.server_port}/{run_id}/HurtboxOracle.swf"
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, url


def collect(out: Path, run_id: str, timeout: float, port: int = 0, serve_movie=False) -> dict:
    if not re.fullmatch(r"[a-zA-Z0-9-]{1,64}", run_id):
        raise ValueError("invalid run ID")
    if not 1 <= timeout <= 3600:
        raise ValueError("timeout must be 1..3600 seconds")
    out.mkdir(parents=True, exist_ok=True)
    result = {"schema": "cfn514-collector.v1", "run_id": run_id, "status": "INCONCLUSIVE", "records": 0}
    deadline = time.monotonic() + timeout
    byte_count = 0
    buffers = {}
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener, selectors.DefaultSelector() as selector:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        listener.bind(("127.0.0.1", port))
        listener.listen(4)
        listener.setblocking(False)
        actual_port = listener.getsockname()[1]
        selector.register(listener, selectors.EVENT_READ)
        # Exclusive creation stops accidental replay over an existing native receipt.
        server, url = serve_oracle(out, run_id) if serve_movie else (None, None)
        atomic_json(out / "collector-ready.json", {"run_id": run_id, "host": "127.0.0.1", "port": actual_port, "url": url})
        policy = (f'<?xml version="1.0"?><cross-domain-policy><allow-access-from domain="*" '
                  f'to-ports="{actual_port}" /></cross-domain-policy>\0').encode("ascii")
        try:
            with (out / "native-trace.txt").open("x", encoding="utf-8", newline="\n") as trace:
                complete = False
                while time.monotonic() < deadline and not complete:
                    for key, _ in selector.select(min(0.25, max(0, deadline - time.monotonic()))):
                        if key.fileobj is listener:
                            client, address = listener.accept()
                            if address[0] != "127.0.0.1" or len(buffers) >= 4:
                                client.close()
                                continue
                            client.setblocking(False)
                            buffers[client] = b""
                            selector.register(client, selectors.EVENT_READ)
                            continue
                        client = key.fileobj
                        data = client.recv(65536)
                        if not data:
                            selector.unregister(client)
                            buffers.pop(client, None)
                            client.close()
                            continue
                        buffers[client] += data
                        if len(buffers[client]) > 131072:
                            raise ValueError("record exceeds 128 KiB")
                        while b"\0" in buffers[client]:
                            packet, buffers[client] = buffers[client].split(b"\0", 1)
                            if packet.strip() == b"<policy-file-request/>":
                                client.sendall(policy)
                                continue
                            line = packet.decode("utf-8")
                            if "\n" in line or "\r" in line or not line.startswith("CFN514\trun=" + run_id + "\t"):
                                raise ValueError("foreign or malformed observation")
                            byte_count += len(packet)
                            if byte_count > 4194304 or result["records"] >= 10000:
                                raise ValueError("native log budget exceeded")
                            trace.write(line + "\n")
                            trace.flush()
                            result["records"] += 1
                            if "\tkind=complete\t" in line or "\tkind=live-complete\t" in line:
                                client.sendall(("CFN514-ACK:" + run_id + "\0").encode("ascii"))
                                complete = True
                                result["status"] = "RECEIVED"
                                break
                if not complete:
                    result["reason"] = "native complete record not received before timeout"
        except (ValueError, OSError, UnicodeError) as error:
            result["status"] = "INCONCLUSIVE"
            result["reason"] = str(error)
        finally:
            if server:
                server.shutdown()
                server.server_close()
            for client in buffers:
                client.close()
    atomic_json(out / "collector-result.json", result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--timeout", type=float, default=600)
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--serve-movie", action="store_true")
    args = parser.parse_args()
    result = collect(args.out, args.run_id, args.timeout, args.port, args.serve_movie)
    print(json.dumps(result))
    return 0 if result["status"] == "RECEIVED" else 3


if __name__ == "__main__":
    raise SystemExit(main())
