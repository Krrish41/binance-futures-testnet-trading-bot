"""A small futures exchange on this computer. It checks key, signature and time on its own."""

from __future__ import annotations

from decimal import Decimal
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import threading
import time
from urllib.parse import parse_qsl, urlsplit

from requests.adapters import HTTPAdapter

KEY = "test-key"
SECRET = "test-secret"

# The rules that the testnet published for BTCUSDT on 31 December 2026.
BTCUSDT = {
    "symbol": "BTCUSDT",
    "status": "TRADING",
    "filters": [
        {"filterType": "PRICE_FILTER", "minPrice": "261.10", "maxPrice": "809484", "tickSize": "0.10"},
        {"filterType": "LOT_SIZE", "minQty": "0.0001", "maxQty": "1000", "stepSize": "0.0001"},
        {"filterType": "MARKET_LOT_SIZE", "minQty": "0.0001", "maxQty": "120", "stepSize": "0.0001"},
        {"filterType": "MIN_NOTIONAL", "notional": "50"},
    ],
}
RECORDED = json.loads((Path(__file__).parent / "shared" / "rules.json").read_text(encoding="utf-8"))
OTHERS = [item for item in RECORDED if item["symbol"] in ("ETHUSDT", "SOLUSDT")]


class FakeExchange:
    def __init__(self) -> None:
        self.clock_offset_ms = 0
        self.prices = {"BTCUSDT": "93120.40", "ETHUSDT": "3100.00", "SOLUSDT": "130.00"}
        self.filled_share = Decimal(1)
        self.orders: dict[str, dict] = {}
        self.requests: list[tuple[str, str, str]] = []
        # Path -> what to do with a POST: a status with a body, or "accept, then hang up".
        self.faults: dict[str, object] = {}
        # The same for reading.
        self.read_faults: dict[str, tuple[int, object]] = {}
        self.retry_after: str | None = None
        self.redirect_to: str | None = None

        exchange = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                exchange.handle(self, urlsplit(self.path).query)

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", 0))
                exchange.handle(self, self.rfile.read(length).decode())

            def log_message(self, *args: object) -> None:
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()

    def now(self) -> int:
        return int(time.time() * 1000) + self.clock_offset_ms

    def sent(self, method: str) -> list[tuple[str, dict[str, str]]]:
        return [(path, dict(parse_qsl(text))) for verb, path, text in self.requests if verb == method]

    def handle(self, request: BaseHTTPRequestHandler, text: str) -> None:
        path = urlsplit(request.path).path
        self.requests.append((request.command, path, text))
        if self.redirect_to:
            request.send_response(302)
            request.send_header("Location", self.redirect_to)
            request.end_headers()
            return

        fault = (self.faults if request.command == "POST" else self.read_faults).get(path)
        if isinstance(fault, tuple):
            status, body = fault
        else:
            status, body = self.answer(request, path, text)
        if fault == "accept, then hang up":
            request.close_connection = True
            return

        content = json.dumps(body).encode() if not isinstance(body, str) else body.encode()
        request.send_response(status)
        if self.retry_after:
            request.send_header("Retry-After", self.retry_after)
        request.send_header("Content-Length", str(len(content)))
        request.end_headers()
        request.wfile.write(content)

    def answer(self, request: BaseHTTPRequestHandler, path: str, text: str) -> tuple[int, object]:
        if path == "/fapi/v1/time":
            return 200, {"serverTime": self.now()}
        if path == "/fapi/v1/exchangeInfo":
            return 200, {"symbols": [BTCUSDT, *OTHERS, {**BTCUSDT, "symbol": "OLDUSDT", "status": "SETTLING"}]}
        if path in ("/fapi/v1/depth", "/fapi/v1/aggTrades"):
            return 200, {"lastUpdateId": 1, "bids": [], "asks": []} if path.endswith("depth") else []

        signed, _, signature = text.rpartition("&signature=")
        if request.headers.get("X-MBX-APIKEY") != KEY:
            return 401, {"code": -2015, "msg": "Invalid API-key, IP, or permissions for action."}
        if signature != hmac.new(SECRET.encode(), signed.encode(), hashlib.sha256).hexdigest():
            return 400, {"code": -1022, "msg": "Signature for this request is not valid."}
        params = dict(parse_qsl(signed))
        sent_at = int(params["timestamp"])
        if not (sent_at < self.now() + 1000 and self.now() - sent_at <= int(params["recvWindow"])):
            return 400, {"code": -1021, "msg": "Timestamp for this request is outside of the recvWindow."}

        if path == "/fapi/v1/allOrders":
            found = [order for order in self.orders.values() if order.get("symbol") == params["symbol"]]
            return 200, found[-int(params["limit"]):]
        if path == "/fapi/v3/positionRisk":
            position = self.position(params["symbol"])
            return 200, [{"symbol": params["symbol"], "positionAmt": str(position)}] if position else []
        if request.command == "GET":
            order = self.orders.get(params.get("origClientOrderId") or params.get("clientAlgoId"))
            return (200, order) if order else (400, {"code": -2013, "msg": "Order does not exist."})
        if path == "/fapi/v1/algoOrder":
            return 200, self.accept(params["clientAlgoId"], {
                "algoId": 3000000041, "clientAlgoId": params["clientAlgoId"], "algoStatus": "NEW"})
        if params["type"] == "STOP":
            return 400, {"code": -4120, "msg": "Order type not supported for this endpoint."}
        filled = params["type"] == "MARKET"
        executed = Decimal(params["quantity"]) * self.filled_share
        order = self.accept(params["newClientOrderId"], {
            "orderId": 7001 + len(self.orders), "clientOrderId": params["newClientOrderId"],
            "symbol": params["symbol"], "side": params["side"], "updateTime": self.now(),
            "status": "NEW" if not filled else "FILLED" if self.filled_share == 1 else "EXPIRED",
            "origQty": f"{Decimal(params['quantity']):.4f}",
            "executedQty": f"{executed if filled else 0:.4f}",
            "avgPrice": self.prices[params["symbol"]] if filled and executed else "0.00"})
        # The real one doesn't name the price here either, seen on 1 January 2027. It stands only in the order itself.
        return 200, {name: value for name, value in order.items() if name != "avgPrice"}

    def position(self, symbol: str) -> Decimal:
        return sum((
            Decimal(order["executedQty"]) * (1 if order["side"] == "BUY" else -1)
            for order in self.orders.values() if order.get("symbol") == symbol), Decimal(0))

    def accept(self, client_id: str, order: dict) -> dict:
        self.orders[client_id] = order
        return order


class ToFakeExchange(HTTPAdapter):
    """Delivers requests for any address to the fake exchange and remembers the address."""

    def __init__(self, exchange: FakeExchange) -> None:
        super().__init__()
        self.port = exchange.server.server_port
        self.hosts: set[str] = set()

    def send(self, request, **kwargs):
        parts = urlsplit(request.url)
        self.hosts.add(f"{parts.scheme}://{parts.netloc}")
        request.url = parts._replace(scheme="http", netloc=f"127.0.0.1:{self.port}").geturl()
        return super().send(request, **kwargs)
