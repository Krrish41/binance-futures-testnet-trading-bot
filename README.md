# Simplified Trading Bot (Binance Futures Testnet)

🌐 **Live Demo**: [binance-futures-testnet-trading-bot](https://krrish41.github.io/binance-futures-testnet-trading-bot/)

Small Python CLI application for placing USD-M Futures orders on the Binance Futures Testnet using signed REST calls.

## Features

- Places `MARKET` and `LIMIT` orders on Binance Futures Testnet
- Supports both `BUY` and `SELL`
- Includes a bonus `STOP` order type (stop-limit style)
- Separates CLI, validation, and API client logic
- Logs API requests, responses, and failures to `logs/trading_bot.log`
- Handles invalid input, API failures, and network errors cleanly

## Project Structure

```text
.
├── cli.py
├── README.md
├── requirements.txt
├── logs/
└── trading_bot/
    ├── __init__.py
    ├── cli.py
    └── bot/
        ├── __init__.py
        ├── client.py
        ├── exceptions.py
        ├── logging_config.py
        ├── orders.py
        └── validators.py
```

## Setup

1. Create and activate a virtual environment.

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

2. Install dependencies.

```powershell
pip install -r requirements.txt
```

3. Provide your Binance Futures Testnet credentials.

```powershell
Copy-Item .env.example .env
```

Then update `.env`:

```env
BINANCE_API_KEY=your_testnet_api_key
BINANCE_API_SECRET=your_testnet_api_secret
BINANCE_BASE_URL=https://testnet.binancefuture.com
BINANCE_RECV_WINDOW=5000
BINANCE_TIMEOUT=15
TRADING_BOT_LOG_DIR=logs
```

## How To Run

Run as a module:

```powershell
py -3 -m trading_bot.cli --symbol BTCUSDT --side BUY --order-type MARKET --quantity 0.001
```

Or use the wrapper script:

```powershell
py -3 cli.py --symbol BTCUSDT --side BUY --order-type MARKET --quantity 0.001
```

### Example: Market Order

```powershell
py -3 -m trading_bot.cli --symbol BTCUSDT --side BUY --order-type MARKET --quantity 0.001
```

### Example: Limit Order

```powershell
py -3 -m trading_bot.cli --symbol BTCUSDT --side SELL --order-type LIMIT --quantity 0.001 --price 95000
```

### Example: Stop Order (Bonus)

```powershell
py -3 -m trading_bot.cli --symbol BTCUSDT --side BUY --order-type STOP --quantity 0.001 --price 96000 --stop-price 95500
```

## Output

The CLI prints:

- order request summary
- key response fields including `orderId`, `status`, `executedQty`, and `avgPrice`
- a final success or failure message
- the log file path

## Logging

The application writes request, response, and error details to:

```text
logs/trading_bot.log
```

To generate deliverable logs, run at least:

1. one successful `MARKET` order
2. one successful `LIMIT` order

Those runs will be captured in the log file automatically.

## Assumptions

- The application targets Binance USD-M Futures Testnet only.
- The default base URL is the one requested in the task: `https://testnet.binancefuture.com`.
- One-way position mode is assumed; hedge-mode-only fields are intentionally omitted.
- Quantity and price must respect exchange filters from `GET /fapi/v1/exchangeInfo`.
- `MARKET` orders use the exchange's market lot-size filter when available.

## Notes

- This project uses direct REST calls with `requests` instead of `python-binance`.
- The CLI validates inputs locally first, then validates symbol-specific rules from Binance exchange info before placing the order.
- `avgPrice` may be `0.00000` or unavailable for a newly placed unfilled limit order.
- Live order execution and the final submission logs still need to be generated with valid Binance Testnet credentials in your own environment.
