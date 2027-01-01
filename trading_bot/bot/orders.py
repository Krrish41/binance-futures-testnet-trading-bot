"""The order itself, and the steps from the input to the answer of the exchange."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal
from typing import Any
import uuid

from trading_bot.bot.client import CONDITIONAL_ORDER_PATH, ORDER_PATH, BinanceFuturesClient
from trading_bot.bot.exceptions import OutcomeUnknownError, TradingBotError
from trading_bot.bot.validators import format_decimal, validate_order_inputs, validate_symbol_rules


@dataclass(frozen=True)
class OrderRequest:
    symbol: str
    side: str
    order_type: str
    quantity: Decimal
    price: Decimal | None = None
    stop_price: Decimal | None = None
    time_in_force: str | None = None

    @classmethod
    def from_raw(cls, **raw: str | None) -> OrderRequest:
        """Build an order from text. Raises ValidationError if a value is missing or wrong."""

        return cls(**validate_order_inputs(**raw))

    @property
    def path(self) -> str:
        """Binance takes STOP orders only at the address for conditional orders."""

        return CONDITIONAL_ORDER_PATH if self.order_type == "STOP" else ORDER_PATH

    def to_api_payload(self, client_order_id: str) -> dict[str, str]:
        payload = {
            "symbol": self.symbol,
            "side": self.side,
            "type": self.order_type,
            "quantity": format_decimal(self.quantity),
        }
        if self.order_type != "MARKET":
            payload["timeInForce"] = self.time_in_force
            payload["price"] = format_decimal(self.price)

        if self.order_type == "STOP":
            payload["algoType"] = "CONDITIONAL"
            payload["triggerPrice"] = format_decimal(self.stop_price)
            payload["clientAlgoId"] = client_order_id
        else:
            payload["newClientOrderId"] = client_order_id
            payload["newOrderRespType"] = "RESULT"
        return payload

    def to_search(self, client_order_id: str) -> dict[str, str]:
        if self.order_type == "STOP":
            return {"clientAlgoId": client_order_id}
        return {"symbol": self.symbol, "origClientOrderId": client_order_id}


class OrderService:
    def __init__(self, client: BinanceFuturesClient) -> None:
        self.client = client

    def check(self, request: OrderRequest) -> None:
        """Compare the order with the rules that the exchange publishes for the symbol."""

        validate_symbol_rules(
            order_type=request.order_type,
            quantity=request.quantity,
            price=request.price,
            stop_price=request.stop_price,
            symbol_info=self.client.get_symbol_info(request.symbol),
        )

    def submit(self, request: OrderRequest, client_order_id: str | Callable[[], str]) -> dict[str, Any]:
        """Check and send the order, and return what the exchange says about it.

        The ID can be a function, for an ID that holds the moment between the check and the sending.
        """

        self.client.check_credentials()
        self.check(request)
        if callable(client_order_id):
            client_order_id = client_order_id()
        try:
            answer = self.client.place_order(request.path, request.to_api_payload(client_order_id))
        except OutcomeUnknownError as unknown:
            return self._look_up(request, client_order_id, unknown)
        if "avgPrice" in answer or not Decimal(answer.get("executedQty", "0")):
            return answer
        # The testnet says that the order is filled, but not at which price. That stands in the order itself.
        try:
            return self.client.find_order(request.path, request.to_search(client_order_id))
        except TradingBotError:
            return answer

    def _look_up(
        self, request: OrderRequest, client_order_id: str, unknown: OutcomeUnknownError
    ) -> dict[str, Any]:
        try:
            return self.client.find_order(request.path, request.to_search(client_order_id))
        except TradingBotError as exc:
            raise OutcomeUnknownError(
                f"{unknown} Looking for it failed as well: {exc}. The order may exist. "
                f"Search the testnet for the client order ID {client_order_id} before you send it again."
            ) from exc


def new_client_order_id() -> str:
    """An ID to find the order by. Binance allows 36 characters."""

    return f"cli-{uuid.uuid4().hex}"
