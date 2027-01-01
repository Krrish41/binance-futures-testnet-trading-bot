"""The tool's own order. Once a day it closes the position of the day before and opens a new one.

There is no database: the ID of an order says that it comes from here and in which millisecond it was written, and the
exchange keeps the rest. So everything that the page shows about it can be read back at any time.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime, timezone
from decimal import Decimal
import logging
import re
import threading
from typing import Any

from trading_bot.bot.client import TESTNET_URLS, BinanceFuturesClient
from trading_bot.bot.orders import OrderRequest, OrderService
from trading_bot.bot.validators import format_decimal

SYMBOL = "BTCUSDT"
QUANTITY = "0.002"
OPEN_ID = re.compile(r"daily-open-(\d{13})")
LIST_LENGTH = 500
SHOWN_SIGNATURE = 12

logger = logging.getLogger(__name__)


class DailyClient(BinanceFuturesClient):
    """Signs an order with the millisecond that its ID holds. So the signed text can be written again later."""

    def __init__(self, *, api_key: str, api_secret: str) -> None:
        # Keys from demo.binance.com belong to this address, says the Binance documentation.
        super().__init__(api_key=api_key, api_secret=api_secret, base_url=TESTNET_URLS[1], timeout=8)
        self._written: int | None = None

    def get_server_time(self) -> int:
        return self._written or super().get_server_time()

    def place_order(self, path: str, payload: Mapping[str, str]) -> dict[str, Any]:
        self._written = int(payload["newClientOrderId"][-13:])
        try:
            return super().place_order(path, payload)
        finally:
            self._written = None


class DailyOrder:
    def __init__(self, *, api_key: str, api_secret: str) -> None:
        self._keys = {"api_key": api_key, "api_secret": api_secret}
        self._running = threading.Lock()

    def run(self) -> dict[str, Any]:
        """Close what is open and open the position of today. A second run on the same day does nothing."""

        with self._running:
            client = DailyClient(**self._keys)
            today = day_of(client.get_server_time())
            last = self._find_last(client)
            if last and day_of(written_at(last)) == today:
                return {"closed": None, "opened": None}
            position = client.get_position(SYMBOL)
            closed = None
            if position:
                closed = self._send(client, "close", "SELL" if position > 0 else "BUY", format_decimal(abs(position)))
            # A fixed rule instead of an opinion about the market: it buys on even days and sells on odd ones.
            opened = self._send(client, "open", "SELL" if today.day % 2 else "BUY", QUANTITY)
            return {"closed": closed, "opened": opened}

    def read_last(self) -> dict[str, Any] | None:
        """The last order that opened a position, with everything that was sent for it."""

        client = DailyClient(**self._keys)
        order = self._find_last(client)
        if order is None:
            return None
        written = written_at(order)
        payload = request_for(order["side"], order["origQty"]).to_api_payload(order["clientOrderId"])
        signed = client.write_signed_text(payload, written)
        position = client.get_position(SYMBOL)
        return {
            "order": {
                "side": order["side"],
                "symbol": order["symbol"],
                "quantity": order["executedQty"],
                "price": order["avgPrice"],
                "orderId": order["orderId"],
                "time": order["updateTime"],
            },
            "written": written,
            "isOpen": (position if order["side"] == "BUY" else -position) >= Decimal(order["executedQty"]),
            "payload": payload,
            "signed": f"{signed}&signature={client.sign(signed)[:SHOWN_SIGNATURE]}…",
            "record": order,
        }

    def _find_last(self, client: DailyClient) -> dict[str, Any] | None:
        orders = client.list_orders(SYMBOL, LIST_LENGTH)
        opened = [item for item in orders if OPEN_ID.fullmatch(item["clientOrderId"]) and Decimal(item["executedQty"])]
        return max(opened, key=written_at, default=None)

    def _send(self, client: DailyClient, action: str, side: str, quantity: str) -> int:
        answer = OrderService(client).submit(
            request_for(side, quantity), lambda: f"daily-{action}-{client.get_server_time()}"
        )
        logger.info("%s: %s %s, order %s, %s", action, side, quantity, answer["orderId"], answer["status"])
        return answer["orderId"]


def request_for(side: str, quantity: str) -> OrderRequest:
    return OrderRequest.from_raw(
        symbol=SYMBOL, side=side, order_type="MARKET", quantity=quantity, price=None, stop_price=None, time_in_force=None
    )


def written_at(order: Mapping[str, Any]) -> int:
    return int(order["clientOrderId"][-13:])


def day_of(milliseconds: int) -> date:
    return datetime.fromtimestamp(milliseconds / 1000, timezone.utc).date()
