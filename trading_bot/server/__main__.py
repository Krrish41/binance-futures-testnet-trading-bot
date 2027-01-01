"""The server of the page on this computer: python -m trading_bot.server"""

from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIServer, make_server

from dotenv import load_dotenv

from trading_bot.server.web import app_from_environment

PORT = 5355


class Server(ThreadingMixIn, WSGIServer):
    daemon_threads = True


if __name__ == "__main__":
    load_dotenv()
    with make_server("127.0.0.1", PORT, app_from_environment(), Server) as server:
        print(f"Server of the page on port {PORT}. The page itself: npm run dev --prefix web", flush=True)
        server.serve_forever()
