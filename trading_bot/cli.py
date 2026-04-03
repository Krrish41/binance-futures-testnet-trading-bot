"""CLI entry point for the Binance Futures testnet trading bot."""

from __future__ import annotations

import argparse
import logging
import os
from pathlib import Path
import sys

from dotenv import load_dotenv

from trading_bot.bot.client import BinanceFuturesClient
from trading_bot.bot.exceptions import TradingBotError
from trading_bot.bot.logging_config import configure_logging
from trading_bot.bot.orders import OrderRequest, OrderService
from trading_bot.bot.validators import format_decimal


DEFAULT_BASE_URL = "https://testnet.binancefuture.com"


class FriendlyArgumentParser(argparse.ArgumentParser):
    """ArgumentParser with friendlier validation messages."""

    def error(self, message: str) -> None:
        self.print_usage(sys.stderr)
        self.exit(2, f"Argument error: {message}\n")


def build_parser() -> argparse.ArgumentParser:
    """Build and return the CLI parser."""

    examples = """Examples:
  py -3 -m trading_bot.cli --symbol BTCUSDT --side BUY --order-type MARKET --quantity 0.001
  py -3 -m trading_bot.cli --symbol BTCUSDT --side SELL --order-type LIMIT --quantity 0.001 --price 95000
  py -3 -m trading_bot.cli --symbol BTCUSDT --side BUY --order-type STOP --quantity 0.001 --price 96000 --stop-price 95500
"""

    parser = FriendlyArgumentParser(
        description="Place Binance USD-M Futures testnet orders from the command line.",
        epilog=examples,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--symbol", required=True, help="Trading pair, for example BTCUSDT.")
    parser.add_argument("--side", required=True, help="BUY or SELL.")
    parser.add_argument(
        "--order-type",
        required=True,
        help="MARKET, LIMIT, or STOP (bonus stop-limit support).",
    )
    parser.add_argument("--quantity", required=True, help="Order quantity.")
    parser.add_argument("--price", help="Required for LIMIT and STOP orders.")
    parser.add_argument("--stop-price", help="Required for STOP orders.")
    parser.add_argument(
        "--time-in-force",
        default="GTC",
        help="Time in force for LIMIT or STOP orders. Default: GTC.",
    )
    parser.add_argument(
        "--api-key",
        default=os.getenv("BINANCE_API_KEY", ""),
        help="Binance API key. Falls back to BINANCE_API_KEY.",
    )
    parser.add_argument(
        "--api-secret",
        default=os.getenv("BINANCE_API_SECRET", ""),
        help="Binance API secret. Falls back to BINANCE_API_SECRET.",
    )
    parser.add_argument(
        "--base-url",
        default=os.getenv("BINANCE_BASE_URL", DEFAULT_BASE_URL),
        help=f"Binance Futures base URL. Default: {DEFAULT_BASE_URL}",
    )
    parser.add_argument(
        "--recv-window",
        type=int,
        default=int(os.getenv("BINANCE_RECV_WINDOW", "5000")),
        help="Binance receive window in milliseconds. Default: 5000.",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=int(os.getenv("BINANCE_TIMEOUT", "15")),
        help="HTTP timeout in seconds. Default: 15.",
    )
    parser.add_argument(
        "--log-dir",
        default=os.getenv("TRADING_BOT_LOG_DIR", "logs"),
        help="Directory for application logs. Default: logs/",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI entry point."""

    load_dotenv()
    parser = build_parser()
    args = parser.parse_args(argv)

    log_file = configure_logging(args.log_dir)
    logger = logging.getLogger(__name__)

    try:
        order_request = OrderRequest.from_raw(
            symbol=args.symbol,
            side=args.side,
            order_type=args.order_type,
            quantity=args.quantity,
            price=args.price,
            stop_price=args.stop_price,
            time_in_force=args.time_in_force,
        )

        _print_request_summary(order_request)

        client = BinanceFuturesClient(
            api_key=args.api_key,
            api_secret=args.api_secret,
            base_url=args.base_url,
            recv_window=args.recv_window,
            timeout=args.timeout,
        )
        service = OrderService(client)
        result = service.submit(order_request)

        _print_response_summary(result.response)
        print("\nSUCCESS: order submitted on Binance Futures Testnet.")
        print(f"Log file: {Path(log_file).resolve()}")
        return 0
    except TradingBotError as exc:
        logger.exception("Trading bot failure.")
        print(f"\nFAILED: {exc}", file=sys.stderr)
        print(f"Log file: {Path(log_file).resolve()}", file=sys.stderr)
        return 1
    except Exception as exc:  # pragma: no cover - last-resort guard
        logger.exception("Unexpected failure.")
        print(f"\nFAILED: Unexpected error: {exc}", file=sys.stderr)
        print(f"Log file: {Path(log_file).resolve()}", file=sys.stderr)
        return 1


def _print_request_summary(order_request: OrderRequest) -> None:
    print("Order Request Summary")
    print(f"  Symbol: {order_request.symbol}")
    print(f"  Side: {order_request.side}")
    print(f"  Type: {order_request.order_type}")
    print(f"  Quantity: {format_decimal(order_request.quantity)}")
    if order_request.price is not None:
        print(f"  Price: {format_decimal(order_request.price)}")
    if order_request.stop_price is not None:
        print(f"  Stop Price: {format_decimal(order_request.stop_price)}")
    if order_request.time_in_force is not None:
        print(f"  Time In Force: {order_request.time_in_force}")


def _print_response_summary(response: dict[str, object]) -> None:
    executed_qty = response.get("executedQty") or response.get("cumQty") or "0"
    avg_price = response.get("avgPrice") or "N/A"

    print("\nOrder Response Details")
    print(f"  Order ID: {response.get('orderId', 'N/A')}")
    print(f"  Status: {response.get('status', 'N/A')}")
    print(f"  Executed Quantity: {executed_qty}")
    print(f"  Average Price: {avg_price}")
    print(f"  Client Order ID: {response.get('clientOrderId', 'N/A')}")
    print(f"  Symbol: {response.get('symbol', 'N/A')}")


if __name__ == "__main__":
    raise SystemExit(main())
