"""Order request models and orchestration."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
import logging
from typing import Any

from trading_bot.bot.client import BinanceFuturesClient
from trading_bot.bot.validators import format_decimal, validate_order_inputs, validate_symbol_rules


@dataclass(frozen=True)
class OrderRequest:
    """Normalized order request data."""

    symbol: str
    side: str
    order_type: str
    quantity: Decimal
    price: Decimal | None = None
    stop_price: Decimal | None = None
    time_in_force: str | None = None

    @classmethod
    def from_raw(
        cls,
        *,
        symbol: str,
        side: str,
        order_type: str,
        quantity: str,
        price: str | None = None,
        stop_price: str | None = None,
        time_in_force: str | None = "GTC",
    ) -> "OrderRequest":
        """Validate raw CLI arguments and create an order request object."""

        validated = validate_order_inputs(
            symbol=symbol,
            side=side,
            order_type=order_type,
            quantity=quantity,
            price=price,
            stop_price=stop_price,
            time_in_force=time_in_force,
        )
        return cls(**validated)

    def to_api_payload(self) -> dict[str, str]:
        """Convert the request into a Binance order payload."""

        payload = {
            "symbol": self.symbol,
            "side": self.side,
            "type": self.order_type,
            "quantity": format_decimal(self.quantity),
            "newOrderRespType": "RESULT",
        }

        if self.order_type in {"LIMIT", "STOP"}:
            payload["timeInForce"] = self.time_in_force or "GTC"
            payload["price"] = format_decimal(self.price)

        if self.order_type == "STOP":
            payload["stopPrice"] = format_decimal(self.stop_price)

        return payload


@dataclass(frozen=True)
class OrderResult:
    """Container for the request and Binance responses."""

    request: OrderRequest
    placement_response: dict[str, Any]
    latest_response: dict[str, Any] | None = None

    @property
    def response(self) -> dict[str, Any]:
        """Return the most useful response payload for display purposes."""

        if not self.latest_response:
            return self.placement_response

        merged = dict(self.latest_response)
        merged.update({key: value for key, value in self.placement_response.items() if key not in merged})
        return merged


class OrderService:
    """Coordinates validation and order submission."""

    def __init__(self, client: BinanceFuturesClient) -> None:
        self.client = client
        self.logger = logging.getLogger(__name__)

    def submit(self, request: OrderRequest) -> OrderResult:
        """Validate against exchange info, place the order, and fetch final details."""

        self.client.validate_credentials()
        symbol_info = self.client.get_symbol_info(request.symbol)
        validate_symbol_rules(
            order_type=request.order_type,
            quantity=request.quantity,
            price=request.price,
            stop_price=request.stop_price,
            symbol_info=symbol_info,
        )

        payload = request.to_api_payload()
        self.logger.info("Submitting order payload for %s.", request.symbol)
        placement_response = self.client.place_order(payload)

        latest_response = None
        order_id = placement_response.get("orderId")
        if order_id is not None:
            try:
                latest_response = self.client.query_order(symbol=request.symbol, order_id=order_id)
            except Exception as exc:  # pragma: no cover - non-fatal enrichment step
                self.logger.warning("Unable to fetch post-order details: %s", exc)

        return OrderResult(
            request=request,
            placement_response=placement_response,
            latest_response=latest_response,
        )
