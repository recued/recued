"""Serve this checkout's browser fixtures on an owned loopback listener."""

from errno import ENOBUFS
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from socketserver import TCPServer
from time import sleep


class HarnessHandler(SimpleHTTPRequestHandler):
    def copyfile(self, source, outputfile):
        # Concurrent downloads of the full app can exhaust loopback buffers on
        # macOS. sendall hides partial writes. Keep the unsent bytes and
        # limit the time spent waiting for buffers across the whole response.
        outputfile.flush()
        pauses = iter((0.01, 0.02, 0.04, 0.08, 0.16, 0.32))
        while chunk := source.read(64 * 1024):
            pending = memoryview(chunk)
            while pending:
                try:
                    sent = self.connection.send(pending)
                except OSError as error:
                    pause = next(pauses, None)
                    if error.errno != ENOBUFS or pause is None:
                        raise
                    sleep(pause)
                    continue
                if not sent:
                    raise BrokenPipeError("Socket closed during fixture download")
                pending = pending[sent:]


class HarnessServer(ThreadingHTTPServer):
    # Parallel browser contexts open the HTML, styles and script together.
    # Older Python versions queue only five connections and reset the rest.
    request_queue_size = max(64, ThreadingHTTPServer.request_queue_size)

    def server_bind(self):
        # HTTPServer also looks up this address's full name, which nothing here
        # reads. With a DNS server that does not answer it takes 35 seconds,
        # and the tests give up on the server after 30.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


directory = Path(__file__).resolve().parent
handler = partial(HarnessHandler, directory=str(directory))
with HarnessServer(("127.0.0.1", 0), handler) as server:
    print(f"RECUED_HARNESS_READY http://127.0.0.1:{server.server_port}", flush=True)
    server.serve_forever()
