"""Thin Binance Futures REST client for the USDT-M testnet."""

from __future__ import annotations

from collections.abc import Mapping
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
    ValidationError,
)


class BinanceFuturesClient:
    """Small wrapper around the Binance Futures REST API."""

    def __init__(
        self,
        *,
        api_key: str,
        api_secret: str,
        base_url: str = "https://testnet.binancefuture.com",
        recv_window: int = 5_000,
        timeout: int = 15,
    ) -> None:
        self.api_key = (api_key or "").strip()
        self.api_secret = (api_secret or "").strip()
        self.base_url = base_url.rstrip("/")
        self.recv_window = recv_window
        self.timeout = timeout
        self.session = requests.Session()
        self.logger = logging.getLogger(__name__)
        self._exchange_info_cache: dict[str, Any] | None = None

    def get_server_time(self) -> int:
        """Fetch Binance server time for signing requests."""

        response = self._request("GET", "/fapi/v1/time")
        try:
            return int(response["serverTime"])
        except (KeyError, TypeError, ValueError) as exc:
            raise BinanceAPIError("Binance server time response was invalid.", payload=response) from exc

    def get_exchange_info(self, *, force_refresh: bool = False) -> dict[str, Any]:
        """Fetch and cache exchange information."""

        if self._exchange_info_cache is None or force_refresh:
            response = self._request("GET", "/fapi/v1/exchangeInfo")
            if not isinstance(response, dict):
                raise BinanceAPIError("Unexpected exchange info response.", payload=response)
            self._exchange_info_cache = response
        return self._exchange_info_cache

    def get_symbol_info(self, symbol: str) -> dict[str, Any]:
        """Return exchange metadata for a symbol."""

        exchange_info = self.get_exchange_info()
        for item in exchange_info.get("symbols", []):
            if item.get("symbol") == symbol:
                return item
        raise ValidationError(f"symbol {symbol} was not found on Binance Futures Testnet.")

    def validate_credentials(self) -> None:
        """Ensure API credentials are present for signed requests."""

        self._ensure_credentials()

    def place_order(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        """Submit a signed order request."""

        response = self._request("POST", "/fapi/v1/order", params=payload, signed=True)
        if not isinstance(response, dict):
            raise BinanceAPIError("Unexpected order response payload.", payload=response)
        return response

    def query_order(
        self,
        *,
        symbol: str,
        order_id: int | str | None = None,
        orig_client_order_id: str | None = None,
    ) -> dict[str, Any]:
        """Query the latest order status to enrich the CLI output."""

        if order_id is None and not orig_client_order_id:
            raise ValueError("order_id or orig_client_order_id is required.")

        params: dict[str, Any] = {"symbol": symbol}
        if order_id is not None:
            params["orderId"] = order_id
        if orig_client_order_id:
            params["origClientOrderId"] = orig_client_order_id

        response = self._request("GET", "/fapi/v1/order", params=params, signed=True)
        if not isinstance(response, dict):
            raise BinanceAPIError("Unexpected query order response.", payload=response)
        return response

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: Mapping[str, Any] | None = None,
        signed: bool = False,
    ) -> Any:
        """Execute an HTTP request and translate failures into app exceptions."""

        method = method.upper()
        prepared_params = {
            key: self._stringify_value(value)
            for key, value in (params or {}).items()
            if value is not None
        }

        if signed:
            self._ensure_credentials()
            prepared_params.setdefault("recvWindow", str(self.recv_window))
            prepared_params["timestamp"] = str(self.get_server_time())
            query_string = urlencode(prepared_params)
            signature = self._sign(query_string)
            prepared_payload = f"{query_string}&signature={signature}"
        else:
            prepared_payload = urlencode(prepared_params)

        headers = {}
        if signed:
            headers["X-MBX-APIKEY"] = self.api_key
        if method != "GET":
            headers["Content-Type"] = "application/x-www-form-urlencoded"

        url = f"{self.base_url}{path}"
        log_params = dict(prepared_params)
        if signed:
            log_params["signature"] = "***masked***"

        self.logger.info(
            "HTTP request | method=%s | path=%s | params=%s",
            method,
            path,
            json.dumps(log_params, sort_keys=True),
        )

        request_url = f"{url}?{prepared_payload}" if method == "GET" and prepared_payload else url

        try:
            response = self.session.request(
                method,
                request_url,
                data=prepared_payload if method != "GET" and prepared_payload else None,
                headers=headers,
                timeout=self.timeout,
            )
        except requests.RequestException as exc:
            self.logger.exception("Network error while calling Binance.")
            raise NetworkError(f"Network request to Binance failed: {exc}") from exc

        body = self._decode_response(response)
        self.logger.info(
            "HTTP response | method=%s | path=%s | status=%s | body=%s",
            method,
            path,
            response.status_code,
            self._truncate(body),
        )

        if response.ok:
            return body

        error_code = None
        error_message = response.text
        if isinstance(body, dict):
            error_code = body.get("code")
            error_message = body.get("msg", error_message)

        raise BinanceAPIError(
            f"Binance API request failed: {error_message}",
            status_code=response.status_code,
            error_code=error_code,
            payload=body,
        )

    def _ensure_credentials(self) -> None:
        if not self.api_key or not self.api_secret:
            raise ConfigurationError(
                "BINANCE_API_KEY and BINANCE_API_SECRET are required for signed endpoints."
            )

    def _sign(self, query_string: str) -> str:
        return hmac.new(
            self.api_secret.encode("utf-8"),
            query_string.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()

    @staticmethod
    def _stringify_value(value: Any) -> str:
        if isinstance(value, bool):
            return "true" if value else "false"
        return str(value)

    @staticmethod
    def _decode_response(response: requests.Response) -> Any:
        try:
            return response.json()
        except ValueError:
            return response.text

    @staticmethod
    def _truncate(value: Any, limit: int = 2_000) -> str:
        rendered = value if isinstance(value, str) else json.dumps(value, default=str)
        if len(rendered) <= limit:
            return rendered
        return f"{rendered[:limit]}...(truncated)"
