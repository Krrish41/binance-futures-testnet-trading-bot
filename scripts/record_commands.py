"""Run the order tool for the six orders of the page and save what it prints. It sends nothing and needs no keys.

Run it from the main folder: python -m scripts.record_commands
"""

from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).parents[1]
TARGET = ROOT / "web" / "src" / "recorded-commands.json"
# The amounts of the buttons in web/src/market.ts. web/tests/market.test.ts compares them.
AMOUNTS = {"BTCUSDT": "0.002", "ETHUSDT": "0.05", "SOLUSDT": "1"}


def main() -> None:
    runs = []
    for symbol, quantity in AMOUNTS.items():
        for side in ("BUY", "SELL"):
            options = ["--symbol", symbol, "--side", side, "--order-type", "MARKET", "--quantity", quantity, "--dry-run"]
            done = subprocess.run(
                [sys.executable, "cli.py", *options], cwd=ROOT, capture_output=True, text=True, check=True
            )
            runs.append({
                "symbol": symbol,
                "side": side,
                "command": " ".join(["python cli.py", *options]),
                "output": done.stdout.strip(),
            })
    recorded = {"recorded": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "runs": runs}
    TARGET.write_text(json.dumps(recorded, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(runs)} runs written to {TARGET}")


if __name__ == "__main__":
    main()
