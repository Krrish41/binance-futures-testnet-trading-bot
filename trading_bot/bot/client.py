"""Signed REST calls to the Binance USD-M Futures testnet."""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
import hashlib
import hmac
import json
import logging
from typing import Any
from urllib.parse import urlencode

import requests

from trading_bot.bot.exceptions import (
    BinanceAPIError,
    ConfigurationError,
    NetworkError,
    OutcomeUnknownError,
    ValidationError,
)


# Both addresses are named as the testnet in the Binance documentation.
TESTNET_URLS = ("https://testnet.binancefuture.com", "https://demo-fapi.binance.com")
ORDER_PATH = "/fapi/v1/order"
CONDITIONAL_ORDER_PATH = "/fapi/v1/algoOrder"
LOGGED_CHARACTERS = 2_000


def check_testnet_url(url: str) -> str:
    """Return the address, or raise if it is anything but a testnet address."""

    if url.rstrip("/") not in TESTNET_URLS:
        raise ConfigurationError(
            f"{url!r} is not a testnet address. Allowed: {', '.join(TESTNET_URLS)}."
        )
    return url.rstrip("/")


class BinanceFuturesClient:
    def __init__(
        self,
        *,
        api_key: str = "",
        api_secret: str = "",
        base_url: str = TESTNET_URLS[0],
        recv_window: int = 5_000,
        timeout: float = 15,
    ) -> None:
        if not 1 <= recv_window <= 60_000:
            raise ConfigurationError(f"recv window {recv_window} is not between 1 and 60000 ms.")
        if timeout <= 0:
            raise ConfigurationError(f"timeout {timeout} is not greater than 0.")
        self.base_url = check_testnet_url(base_url)
        self.api_key = api_key.strip()
        self.api_secret = api_secret.strip()
        self.recv_window = recv_window
        self.timeout = timeout
        self.session = requests.Session()
        self.logger = logging.getLogger(__name__)

    def check_credentials(self) -> None:
        if not self.api_key or not self.api_secret:
            raise ConfigurationError(
                "BINANCE_API_KEY and BINANCE_API_SECRET are needed to send an order. "
                "Set them in the environment or in a .env file, or use --dry-run."
            )

    def read(self, path: str, params: Mapping[str, str]) -> Any:
        """Ask an address that needs no key."""

        return self._send("GET", path, urlencode(params))

    def get_server_time(self) -> int:
        """Milliseconds since 1970 by the clock of the exchange."""

        body = self._send("GET", "/fapi/v1/time", "")
        if not isinstance(body, dict) or not isinstance(body.get("serverTime"), int):
            raise BinanceAPIError("Binance sent no server time.")
        return body["serverTime"]

    def get_symbols(self) -> list[dict[str, Any]]:
        """All symbols with their rules."""

        body = self._send("GET", "/fapi/v1/exchangeInfo", "")
        if not isinstance(body, dict) or "symbols" not in body:
            raise BinanceAPIError("Binance sent no list of symbols.")
        return body["symbols"]

    def get_symbol_info(self, symbol: str) -> dict[str, Any]:
        for item in self.get_symbols():
            if item["symbol"] == symbol:
                return item
        raise ValidationError(f"symbol {symbol} does not exist on the futures testnet.")

    def place_order(self, path: str, payload: Mapping[str, str]) -> dict[str, Any]:
        """Send an order once. It is never repeated, because it may have been accepted."""

        body = self._send_signed("POST", path, payload)
        if not isinstance(body, dict):
            raise OutcomeUnknownError("Binance answered the order with something unreadable.")
        return body

    def find_order(self, path: str, params: Mapping[str, str]) -> dict[str, Any]:
        body = self._send_signed("GET", path, params)
        if not isinstance(body, dict):
            raise BinanceAPIError("Binance answered the search with something unreadable.")
        return body

    def list_orders(self, symbol: str, limit: int) -> list[dict[str, Any]]:
        """The latest orders of the account, the oldest first."""

        return self._read_list("/fapi/v1/allOrders", {"symbol": symbol, "limit": str(limit)})

    def get_position(self, symbol: str) -> Decimal:
        """How much of the contract the account holds. It is less than zero after selling."""

        found = self._read_list("/fapi/v3/positionRisk", {"symbol": symbol})
        return sum((Decimal(item["positionAmt"]) for item in found), Decimal(0))

    def _read_list(self, path: str, params: Mapping[str, str]) -> list[dict[str, Any]]:
        body = self._send_signed("GET", path, params)
        if not isinstance(body, list):
            raise BinanceAPIError("Binance answered with something else than a list.")
        return body

    def sign(self, text: str) -> str:
        return hmac.new(self.api_secret.encode(), text.encode(), hashlib.sha256).hexdigest()

    def _send_signed(self, method: str, path: str, params: Mapping[str, str]) -> Any:
        self.check_credentials()
        # The time of the exchange, so that a wrong clock on this computer does no harm.
        timestamp = self.get_server_time()
        text = self.write_signed_text(params, timestamp)
        return self._send(method, path, text, signature=self.sign(text))

    def write_signed_text(self, params: Mapping[str, str], timestamp: int) -> str:
        return urlencode({**params, "recvWindow": self.recv_window, "timestamp": timestamp})

    def _send(self, method: str, path: str, text: str, *, signature: str = "") -> Any:
        self.logger.info("%s %s %s", method, path, text)
        if signature:
            text = f"{text}&signature={signature}"

        # Without redirects, because a redirect could carry the key to another address.
        options: dict[str, Any] = {"timeout": self.timeout, "allow_redirects": False, "headers": {}}
        if signature:
            options["headers"]["X-MBX-APIKEY"] = self.api_key
        url = f"{self.base_url}{path}"
        if method == "POST":
            options["headers"]["Content-Type"] = "application/x-www-form-urlencoded"
            options["data"] = text
        elif text:
            url = f"{url}?{text}"

        try:
            response = self.session.request(method, url, **options)
        except requests.RequestException as exc:
            # The text of the exception holds the address with the signature, so only its type is kept.
            reason = f"No answer from {self.base_url} ({type(exc).__name__})."
            self.logger.error("%s %s: %s", method, path, reason)
            if method == "POST":
                raise OutcomeUnknownError(reason) from None
            raise NetworkError(reason) from None

        try:
            body = response.json()
        except ValueError:
            body = response.text
        shown = body if isinstance(body, str) else json.dumps(body)
        self.logger.info("%s %s: HTTP %s %s", method, path, response.status_code, shown[:LOGGED_CHARACTERS])

        if 200 <= response.status_code < 300:
            return body
        raise self._describe_failure(method, response, body)

    def _describe_failure(
        self, method: str, response: requests.Response, body: Any
    ) -> BinanceAPIError | OutcomeUnknownError:
        status = response.status_code
        message = f"HTTP status {status}"
        code = None
        if isinstance(body, dict):
            message = body.get("msg", message)
            code = body.get("code")

        if method == "POST" and (status == 408 or status >= 500):
            return OutcomeUnknownError(f"Binance could not say what happened to the order: {message}")
        if status in (418, 429):
            wait = response.headers.get("Retry-After")
            message = f"Too many requests. Wait {wait or 'some'} seconds before the next one"
        return BinanceAPIError(message, status_code=status, error_code=code)
