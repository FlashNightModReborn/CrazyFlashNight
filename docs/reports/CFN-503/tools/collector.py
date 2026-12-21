"""Loopback-only bounded collector; one nonce-bound result after a native suite."""
from __future__ import annotations

import json
import socket
import threading
import time
from common import write_json


class Collector:
    def __init__(self, run_id, nonce, output, timeout=300):
        self.run_id = run_id
        self.nonce = nonce
        self.output = output
        self.timeout = timeout
        self.server = socket.socket()
        try:
            self.server.bind(('127.0.0.1', 0))
            self.server.listen(4)
            self.server.settimeout(.5)
        except Exception:
            self.server.close()
            raise
        self.port = self.server.getsockname()[1]
        self.done = threading.Event()
        self.stop = threading.Event()
        self.error = None
        self.envelope = None
        self.rejected_connections = 0
        self.last_connection_error = None
        self._connection = None
        self.thread = threading.Thread(target=self._serve, daemon=True)

    def start(self):
        if self.stop.is_set():
            raise RuntimeError('COLLECTOR_ALREADY_CLOSED')
        self.thread.start()

    def _serve(self):
        deadline = time.monotonic() + self.timeout
        try:
            while not self.stop.is_set() and time.monotonic() < deadline:
                try:
                    connection, address = self.server.accept()
                except socket.timeout:
                    continue
                except OSError:
                    if self.stop.is_set():
                        break
                    raise
                # A slow policy request, broken socket, or malformed local packet
                # cannot terminate the listener for the real native completion.
                with connection:
                    self._connection = connection
                    try:
                        connection.settimeout(max(.05, min(3, deadline - time.monotonic())))
                        data = bytearray()
                        while len(data) < 16 * 1024 * 1024 and not self.stop.is_set():
                            part = connection.recv(min(65536, 16 * 1024 * 1024 - len(data)))
                            if not part:
                                break
                            data.extend(part)
                            if b'\0' in part:
                                break
                        if b'\0' not in data:
                            self.rejected_connections += 1
                            continue
                        packet = bytes(data).split(b'\0', 1)[0]
                        if packet == b'<policy-file-request/>':
                            policy = ('<?xml version="1.0"?><cross-domain-policy><allow-access-from domain="*" to-ports="'
                                      + str(self.port) + '" /></cross-domain-policy>\0').encode()
                            connection.sendall(policy)
                            continue
                        try:
                            value = json.loads(packet.decode('utf8'))
                        except (ValueError, UnicodeError, RecursionError):
                            self.rejected_connections += 1
                            continue
                        if not isinstance(value, dict) or value.get('run_id') != self.run_id or value.get('nonce') != self.nonce:
                            self.rejected_connections += 1
                            continue
                        if not isinstance(value.get('events'), list) or len(value['events']) > 50000:
                            self.rejected_connections += 1
                            continue
                        # Only the selected output is writable; packets carry no executable/path commands.
                        try:
                            write_json(self.output, value)
                        except OSError as error:
                            self.error = 'COLLECTOR_EVIDENCE_WRITE_FAILED: ' + type(error).__name__ + ': ' + str(error)
                            return
                        self.envelope = value
                        try:
                            connection.sendall(('CFN503_ACCEPTED:' + self.run_id + '\0').encode())
                        except OSError:
                            pass  # Raw evidence is already durable; the owned player may have exited.
                        self.done.set()
                        return
                    except (OSError, TimeoutError) as error:
                        if not self.stop.is_set():
                            self.rejected_connections += 1
                            self.last_connection_error = type(error).__name__ + ': ' + str(error)
                    finally:
                        self._connection = None
            if not self.stop.is_set():
                self.error = 'COLLECTOR_TIMEOUT: native completion absent; check projector/trust/socket and preserve raw trace'
        except (OSError, ValueError) as error:
            if not self.stop.is_set():
                self.error = type(error).__name__ + ': ' + str(error)
        finally:
            self.server.close()
            self.done.set()

    def close(self):
        """Idempotent before start, during an accepted connection, and after completion."""
        self.stop.set()
        connection = self._connection
        if connection is not None:
            try:
                connection.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        try:
            self.server.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.server.close()
        if self.thread.ident is not None and self.thread is not threading.current_thread():
            self.thread.join(timeout=4)
            if self.thread.is_alive():
                raise RuntimeError('COLLECTOR_THREAD_DID_NOT_STOP')
        self.done.set()
