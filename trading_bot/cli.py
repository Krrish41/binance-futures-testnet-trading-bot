"""Command line for orders on the Binance USD-M Futures testnet."""

from __future__ import annotations

import argparse
from decimal import Decimal
import json
import logging
import os
import sys
from typing import Any

from dotenv import load_dotenv

from trading_bot.bot.client import TESTNET_URLS, BinanceFuturesClient
from trading_bot.bot.exceptions import TradingBotError
from trading_bot.bot.logging_config import configure_logging
from trading_bot.bot.orders import OrderRequest, OrderService, new_client_order_id
from trading_bot.bot.validators import format_decimal


EXAMPLES = """examples:
  python cli.py --symbol BTCUSDT --side BUY --order-type MARKET --quantity 0.001
  python cli.py --symbol BTCUSDT --side SELL --order-type LIMIT --quantity 0.001 --price 95000 --dry-run
  python cli.py --symbol BTCUSDT --side BUY --order-type STOP --quantity 0.001 --price 96000 --stop-price 95500

The keys are read from BINANCE_API_KEY and BINANCE_API_SECRET, in the environment or in a .env file.
"""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="cli.py",
        description="Place an order on the Binance USD-M Futures testnet. Other addresses are not accepted.",
        epilog=EXAMPLES,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--symbol", required=True, help="for example BTCUSDT")
    parser.add_argument("--side", required=True, help="BUY or SELL")
    parser.add_argument("--order-type", required=True, help="MARKET, LIMIT or STOP (a limit order that waits for the stop price)")
    parser.add_argument("--quantity", required=True, help="amount in the base asset, for BTCUSDT in BTC")
    parser.add_argument("--price", help="limit price, for LIMIT and STOP")
    parser.add_argument("--stop-price", help="price that activates a STOP order")
    parser.add_argument("--time-in-force", help="GTC (default), IOC, FOK or GTX, for LIMIT and STOP")
    parser.add_argument("--dry-run", action="store_true", help="check the order against the live rules and don't send it, no keys needed")
    parser.add_argument("--json", action="store_true", help="print the result as JSON")
    parser.add_argument("--base-url", default=os.getenv("BINANCE_BASE_URL", TESTNET_URLS[0]), help=" or ".join(TESTNET_URLS))
    parser.add_argument("--recv-window", type=int, default=os.getenv("BINANCE_RECV_WINDOW", "5000"), help="how many milliseconds a request stays valid, default 5000")
    parser.add_argument("--timeout", type=float, default=os.getenv("BINANCE_TIMEOUT", "15"), help="seconds to wait for an answer, default 15")
    parser.add_argument("--log-dir", default=os.getenv("TRADING_BOT_LOG_DIR", "logs"), help="folder of the log file, default logs")
    return parser


def main(argv: list[str] | None = None) -> int:
    load_dotenv()
    args = build_parser().parse_args(argv)
    log_file = configure_logging(args.log_dir)

    try:
        request = OrderRequest.from_raw(
            symbol=args.symbol,
            side=args.side,
            order_type=args.order_type,
            quantity=args.quantity,
            price=args.price,
            stop_price=args.stop_price,
            time_in_force=args.time_in_force,
        )
        client = BinanceFuturesClient(
            api_key=os.getenv("BINANCE_API_KEY", ""),
            api_secret=os.getenv("BINANCE_API_SECRET", ""),
            base_url=args.base_url,
            recv_window=args.recv_window,
            timeout=args.timeout,
        )
        service = OrderService(client)
        client_order_id = new_client_order_id()
        if args.dry_run:
            service.check(request)
            answer = None
        else:
            answer = service.submit(request, client_order_id)
    except TradingBotError as exc:
        logging.getLogger(__name__).error("%s: %s", type(exc).__name__, exc)
        if args.json:
            print(json.dumps({"error": type(exc).__name__, "message": str(exc)}), file=sys.stderr)
        else:
            print(f"{exc}\nLog: {log_file}", file=sys.stderr)
        return 1

    payload = request.to_api_payload(client_order_id)
    if args.json:
        print(json.dumps({"sent": answer is not None, "order": payload, "answer": answer}, indent=2))
    else:
        print_order(payload)
        print_answer(answer)
        print(f"Log: {log_file}")
    return 0


def print_order(payload: dict[str, str]) -> None:
    price = f" at {payload['price']}" if "price" in payload else ""
    trigger = f" once the price reaches {payload['triggerPrice']}" if "triggerPrice" in payload else ""
    print(f"{payload['type']} {payload['side']} {payload['quantity']} {payload['symbol']}{price}{trigger}")


def print_answer(answer: dict[str, Any] | None) -> None:
    if answer is None:
        print("Dry run: the order fits the rules of the symbol and was not sent.")
    elif "algoId" in answer:
        print(f"Accepted by the testnet: conditional order {answer['algoId']}, status {answer.get('algoStatus')}")
    else:
        print(f"Accepted by the testnet: order {answer.get('orderId')}, status {answer.get('status')}")
        filled = Decimal(answer.get("executedQty", "0"))
        if not filled:
            print("Nothing executed yet")
        elif "avgPrice" in answer:
            price = format_decimal(Decimal(answer["avgPrice"]))
            print(f"Executed {format_decimal(filled)} at an average price of {price}")
        else:
            print(f"Executed {format_decimal(filled)}, the price could not be read")


if __name__ == "__main__":
    raise SystemExit(main())
