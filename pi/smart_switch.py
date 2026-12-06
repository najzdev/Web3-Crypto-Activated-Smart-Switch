#!/usr/bin/env python3
"""
Web3 Crypto-Activated Smart Switch - Raspberry Pi listener.

Polls Ethereum Sepolia for the SmartSwitch contract's
DeviceActivated(address user, uint256 duration) event and switches
GPIO 17 on for 10 seconds each time someone pays.

Configuration comes from a .env file next to this script (see .env.example).
"""

import os
import sys
import time
from pathlib import Path

from dotenv import load_dotenv
from gpiozero import Device, OutputDevice
from web3 import Web3

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
load_dotenv(Path(__file__).with_name(".env"))

RPC_URL = os.getenv("RPC_URL", "").strip()
CONTRACT_ADDRESS = os.getenv("CONTRACT_ADDRESS", "").strip()
GPIO_PIN = int(os.getenv("GPIO_PIN", "17"))
ON_SECONDS = int(os.getenv("ON_SECONDS", "10"))
POLL_SECONDS = float(os.getenv("POLL_SECONDS", "5"))
# Wait this many blocks before trusting an event (protects against reorgs).
CONFIRMATIONS = int(os.getenv("CONFIRMATIONS", "1"))
# Free RPC plans limit how many blocks one eth_getLogs call may cover.
MAX_BLOCK_RANGE = int(os.getenv("MAX_BLOCK_RANGE", "10"))
EXPECTED_CHAIN_ID = int(os.getenv("EXPECTED_CHAIN_ID", "11155111"))
# Set MOCK_GPIO=1 to run on a laptop without a real Pi.
MOCK_GPIO = os.getenv("MOCK_GPIO", "0") == "1"
EXIT_AFTER_EVENT = os.getenv("EXIT_AFTER_EVENT", "0") == "1"

# Only the event is needed to listen, so the ABI is tiny.
CONTRACT_ABI = [
    {
        "anonymous": False,
        "inputs": [
            {"indexed": False, "internalType": "address", "name": "user", "type": "address"},
            {"indexed": False, "internalType": "uint256", "name": "duration", "type": "uint256"},
        ],
        "name": "DeviceActivated",
        "type": "event",
    }
]


def fail(msg: str) -> None:
    print(f"[error] {msg}", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    if not RPC_URL:
        fail("RPC_URL is not set. Put your Alchemy/Infura Sepolia URL in pi/.env")
    if not Web3.is_address(CONTRACT_ADDRESS):
        fail("CONTRACT_ADDRESS is missing or invalid. Copy it from Remix into pi/.env")

    if MOCK_GPIO:
        from gpiozero.pins.mock import MockFactory
        Device.pin_factory = MockFactory()
        print("[info] MOCK_GPIO=1 - no real pins will be touched")

    # active_high=True: pin goes HIGH (3.3V) when "on".
    # Many cheap relay boards are active-LOW; if yours clicks on at startup,
    # set active_high=False.
    switch = OutputDevice(GPIO_PIN, active_high=True, initial_value=False)

    w3 = Web3(Web3.HTTPProvider(RPC_URL, request_kwargs={"timeout": 20}))
    if not w3.is_connected():
        fail("Could not connect to the RPC URL. Check the URL and your internet.")
    chain_id = w3.eth.chain_id
    if chain_id != EXPECTED_CHAIN_ID:
        print(f"[warn] Connected to chain id {chain_id}, expected {EXPECTED_CHAIN_ID}")

    contract = w3.eth.contract(
        address=Web3.to_checksum_address(CONTRACT_ADDRESS), abi=CONTRACT_ABI
    )

    # Start from the current block so old payments don't replay on startup.
    next_block = w3.eth.block_number - CONFIRMATIONS + 1
    print(f"[info] Listening for DeviceActivated on {contract.address}")
    print(f"[info] Starting at block {next_block}, GPIO {GPIO_PIN}")

    try:
        while True:
            try:
                safe_head = w3.eth.block_number - CONFIRMATIONS + 1
                while next_block <= safe_head:
                    to_block = min(next_block + MAX_BLOCK_RANGE - 1, safe_head)
                    logs = contract.events.DeviceActivated.get_logs(
                        from_block=next_block, to_block=to_block
                    )
                    for log in logs:
                        user = log["args"]["user"]
                        duration = int(log["args"]["duration"])
                        tx = Web3.to_hex(log["transactionHash"])
                        print(f"[event] Paid by {user} in block {log['blockNumber']} (tx {tx})")
                        print(f"[gpio]  GPIO {GPIO_PIN} ON for {duration}s")
                        switch.on()
                        time.sleep(duration)
                        switch.off()
                        print(f"[gpio]  GPIO {GPIO_PIN} OFF")
                        if EXIT_AFTER_EVENT:
                            return
                    next_block = to_block + 1
            except Exception as exc:  # network hiccups, rate limits, etc.
                switch.off()
                print(f"[warn] {type(exc).__name__}: {exc} - retrying")
            time.sleep(POLL_SECONDS)
    except KeyboardInterrupt:
        print("\n[info] Stopping")
    finally:
        switch.off()
        switch.close()


if __name__ == "__main__":
    main()
