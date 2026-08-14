# Binance Futures Testnet Trading Bot
> A simplified Python CLI application for placing USD-M Futures orders on the Binance Futures Testnet.

## Overview
This project provides a small, straightforward CLI tool for interacting with the Binance Futures Testnet. It solves the need for a simple, programmable interface to test trading strategies without risking real capital. By using signed REST calls, it ensures secure and authentic interactions with the Binance API.

## Highlights / Key Features
- **Order Types**: Places \MARKET\ and \LIMIT\ orders.
- **Direction**: Supports both \BUY\ and \SELL\ operations.
- **Advanced Orders**: Includes a bonus \STOP\ order type (stop-limit style).
- **Architecture**: Separates CLI, validation, and API client logic for maintainability.

## Getting Started / Installation
1. Clone the repository:
   \\ash
   git clone https://github.com/Krrish41/binance-futures-testnet-trading-bot.git
   cd binance-futures-testnet-trading-bot
   \2. Set up your environment variables for Binance Testnet API Keys.
3. Install dependencies:
   \\ash
   pip install -r requirements.txt
   \
## Usage
Run the CLI tool using Python. (Example commands assuming main.py is the entry point):
\\ash
python main.py --type MARKET --side BUY --quantity 0.01 --symbol BTCUSDT
\
## Built With
- **Python** - Command Line Interface and API logic

## Contributing
Contributions are welcome! Open an issue or submit a PR if you have suggestions.

## License & Credits
This project is open-source. Please check the repository for the specific LICENSE file.

## Support & Contact
For any queries, contact krrish4173@gmail.com or open an issue on GitHub.
