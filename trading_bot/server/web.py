"""What the page asks its server: /api/position and /api/market. /api/daily is only for the timer."""

from __future__ import annotations

from collections.abc import Callable, Iterable
import hmac
from http import HTTPStatus
import json
import logging
import os
import threading
import time
from typing import Any
from urllib.parse import parse_qs, urlencode

from trading_bot.bot.client import TESTNET_URLS, BinanceFuturesClient
from trading_bot.bot.exceptions import TradingBotError
from trading_bot.server.daily import DailyOrder

# The same three as in web/src/market.ts.
SYMBOLS = ("BTCUSDT", "ETHUSDT", "SOLUSDT")
POSITION_SECONDS = 60
MARKET_SECONDS = 1
LEAST_SECRET = 16

logger = logging.getLogger(__name__)


class Refused(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


class Kept:
    """Asks the exchange at most once in that many seconds, however many visitors there are."""

    def __init__(self, seconds: float, ask: Callable[[], dict[str, Any]]) -> None:
        self.cache = f"public, max-age=0, s-maxage={seconds}, stale-while-revalidate={seconds * 5}"
        self._seconds = seconds
        self._ask = ask
        self._asked = float("-inf")
        self._answer: dict[str, Any] = {}
        self._asking = threading.Lock()

    def get(self) -> dict[str, Any]:
        with self._asking:
            if time.monotonic() - self._asked > self._seconds:
                self._answer = self._ask()
                self._asked = time.monotonic()
            return self._answer


def create_app(*, api_key: str = "", api_secret: str = "", cron_secret: str = "") -> Callable[..., Iterable[bytes]]:
    daily = DailyOrder(api_key=api_key, api_secret=api_secret)
    public = BinanceFuturesClient(timeout=8)

    def read_position() -> dict[str, Any]:
        try:
            return {"last": daily.read_last()}
        except TradingBotError as exc:
            # The page shows an older order then, with its date.
            logger.error("The last order can't be read: %s", exc)
            return {"last": None}

    def read_market(symbol: str) -> dict[str, Any]:
        try:
            return {
                "depth": public.read("/fapi/v1/depth", {"symbol": symbol, "limit": "500"}),
                "trades": public.read("/fapi/v1/aggTrades", {"symbol": symbol, "limit": "100"}),
            }
        except TradingBotError as exc:
            raise Refused(502, "The test exchange doesn't answer at the moment.") from exc

    position = Kept(POSITION_SECONDS, read_position)
    markets = {symbol: Kept(MARKET_SECONDS, lambda symbol=symbol: read_market(symbol)) for symbol in SYMBOLS}

    def run_daily(authorization: str) -> dict[str, Any]:
        expected = f"Bearer {cron_secret}"
        if len(cron_secret) < LEAST_SECRET or not hmac.compare_digest(authorization.encode(), expected.encode()):
            raise Refused(401, "Only the timer may start the daily order.")
        try:
            return daily.run()
        except TradingBotError as exc:
            logger.error("The daily order failed: %s", exc)
            raise Refused(502, "The daily order failed. The reason stands in the log.") from exc

    def answer(environ: dict[str, Any]) -> tuple[dict[str, Any], str]:
        name = environ.get("PATH_INFO", "").rpartition("/")[2]
        if environ["REQUEST_METHOD"] == "GET" and name == "daily":
            return run_daily(environ.get("HTTP_AUTHORIZATION", "")), "no-store"
        kept = None
        if environ["REQUEST_METHOD"] == "GET" and name == "position":
            kept = position
        elif environ["REQUEST_METHOD"] == "GET" and name == "market":
            kept = markets.get(parse_qs(environ.get("QUERY_STRING", "")).get("symbol", [""])[0])
        if kept is None:
            raise Refused(404, "There is nothing at this address.")
        return kept.get(), kept.cache

    def app(environ: dict[str, Any], start_response: Callable[..., Any]) -> Iterable[bytes]:
        status, cache = 200, "no-store"
        try:
            body, cache = answer(environ)
        except Refused as exc:
            status, body = exc.status, {"error": str(exc)}
        except Exception:
            logger.exception("The server of the page failed.")
            status, body = 500, {"error": "The server of this page has a fault."}
        content = json.dumps(body).encode()
        start_response(f"{status} {HTTPStatus(status).phrase}", [
            ("Content-Type", "application/json"),
            ("Content-Length", str(len(content))),
            ("Cache-Control", cache),
        ])
        return [content]

    return app


def app_from_environment() -> Callable[..., Iterable[bytes]]:
    return create_app(
        api_key=os.environ.get("BINANCE_DEMO_KEY", ""),
        api_secret=os.environ.get("BINANCE_DEMO_SECRET", ""),
        cron_secret=os.environ.get("CRON_SECRET", ""),
    )
