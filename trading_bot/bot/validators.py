"""Validation helpers for CLI input and exchange symbol filters."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
import re

from trading_bot.bot.exceptions import ValidationError


VALID_SIDES = {"BUY", "SELL"}
VALID_ORDER_TYPES = {"MARKET", "LIMIT", "STOP"}
VALID_TIME_IN_FORCE = {"GTC", "IOC", "FOK", "GTX"}
SYMBOL_PATTERN = re.compile(r"^[A-Z0-9]{3,20}$")


def parse_positive_decimal(value: str | Decimal | None, field_name: str) -> Decimal:
    """Parse and validate a positive decimal value."""

    if value is None:
        raise ValidationError(f"{field_name} is required.")

    try:
        decimal_value = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ValidationError(f"{field_name} must be a valid decimal number.") from exc

    if decimal_value <= 0:
        raise ValidationError(f"{field_name} must be greater than 0.")

    return decimal_value


def format_decimal(value: Decimal | None) -> str | None:
    """Render decimals without scientific notation or redundant zeroes."""

    if value is None:
        return None

    normalized = format(value.normalize(), "f")
    if "." in normalized:
        normalized = normalized.rstrip("0").rstrip(".")
    return normalized or "0"


def validate_order_inputs(
    *,
    symbol: str,
    side: str,
    order_type: str,
    quantity: str,
    price: str | None = None,
    stop_price: str | None = None,
    time_in_force: str | None = "GTC",
) -> dict[str, str | Decimal | None]:
    """Validate and normalize basic order inputs before API requests."""

    normalized_symbol = symbol.strip().upper()
    normalized_side = side.strip().upper()
    normalized_order_type = order_type.strip().upper()
    normalized_tif = time_in_force.strip().upper() if time_in_force else None

    if not SYMBOL_PATTERN.fullmatch(normalized_symbol):
        raise ValidationError("symbol must be uppercase like BTCUSDT.")

    if normalized_side not in VALID_SIDES:
        raise ValidationError(f"side must be one of: {', '.join(sorted(VALID_SIDES))}.")

    if normalized_order_type not in VALID_ORDER_TYPES:
        raise ValidationError(
            f"order type must be one of: {', '.join(sorted(VALID_ORDER_TYPES))}."
        )

    quantity_decimal = parse_positive_decimal(quantity, "quantity")
    price_decimal = parse_positive_decimal(price, "price") if price is not None else None
    stop_price_decimal = (
        parse_positive_decimal(stop_price, "stop_price") if stop_price is not None else None
    )

    if normalized_order_type == "MARKET":
        if price_decimal is not None:
            raise ValidationError("price is only valid for LIMIT or STOP orders.")
        if stop_price_decimal is not None:
            raise ValidationError("stop_price is only valid for STOP orders.")
        normalized_tif = None

    if normalized_order_type == "LIMIT":
        if price_decimal is None:
            raise ValidationError("price is required for LIMIT orders.")
        if stop_price_decimal is not None:
            raise ValidationError("stop_price is only valid for STOP orders.")
        normalized_tif = normalized_tif or "GTC"

    if normalized_order_type == "STOP":
        if price_decimal is None:
            raise ValidationError("price is required for STOP orders.")
        if stop_price_decimal is None:
            raise ValidationError("stop_price is required for STOP orders.")
        normalized_tif = normalized_tif or "GTC"

    if normalized_tif is not None and normalized_tif not in VALID_TIME_IN_FORCE:
        raise ValidationError(
            f"time_in_force must be one of: {', '.join(sorted(VALID_TIME_IN_FORCE))}."
        )

    return {
        "symbol": normalized_symbol,
        "side": normalized_side,
        "order_type": normalized_order_type,
        "quantity": quantity_decimal,
        "price": price_decimal,
        "stop_price": stop_price_decimal,
        "time_in_force": normalized_tif,
    }


def validate_symbol_rules(
    *,
    order_type: str,
    quantity: Decimal,
    price: Decimal | None,
    stop_price: Decimal | None,
    symbol_info: dict,
) -> None:
    """Validate the order against exchange filters for the selected symbol."""

    status = symbol_info.get("status")
    if status != "TRADING":
        raise ValidationError(
            f"symbol {symbol_info.get('symbol', '<unknown>')} is not tradable: status={status}."
        )

    filters = {item["filterType"]: item for item in symbol_info.get("filters", [])}

    quantity_filter_name = "MARKET_LOT_SIZE" if order_type == "MARKET" else "LOT_SIZE"
    quantity_filter = filters.get(quantity_filter_name) or filters.get("LOT_SIZE")
    if quantity_filter:
        _validate_range_and_step(
            value=quantity,
            min_value=quantity_filter.get("minQty"),
            max_value=quantity_filter.get("maxQty"),
            step=quantity_filter.get("stepSize"),
            label="quantity",
        )

    price_filter = filters.get("PRICE_FILTER")
    if price is not None and price_filter:
        _validate_range_and_step(
            value=price,
            min_value=price_filter.get("minPrice"),
            max_value=price_filter.get("maxPrice"),
            step=price_filter.get("tickSize"),
            label="price",
        )

    if stop_price is not None and price_filter:
        _validate_range_and_step(
            value=stop_price,
            min_value=price_filter.get("minPrice"),
            max_value=price_filter.get("maxPrice"),
            step=price_filter.get("tickSize"),
            label="stop_price",
        )

    min_notional = filters.get("MIN_NOTIONAL", {}).get("notional")
    if min_notional and price is not None:
        minimum = Decimal(str(min_notional))
        notional = quantity * price
        if notional < minimum:
            raise ValidationError(
                f"quantity * price must be at least {format_decimal(minimum)} USDT for this symbol."
            )


def _validate_range_and_step(
    *,
    value: Decimal,
    min_value: str | None,
    max_value: str | None,
    step: str | None,
    label: str,
) -> None:
    """Validate a value against exchange min/max and step rules."""

    if min_value is not None and value < Decimal(str(min_value)):
        raise ValidationError(f"{label} must be at least {min_value}.")

    if max_value is not None and value > Decimal(str(max_value)):
        raise ValidationError(f"{label} must be at most {max_value}.")

    if step is None:
        return

    step_decimal = Decimal(str(step))
    if step_decimal == 0:
        return

    scaled = value / step_decimal
    if scaled != scaled.to_integral_value():
        raise ValidationError(f"{label} must align with step size {step}.")
