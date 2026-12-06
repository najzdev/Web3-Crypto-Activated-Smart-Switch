# Web3 Crypto-Activated Smart Switch (Pay-Per-Use GPIO Controller)

Someone pays a small amount of Sepolia test ETH to a smart contract → the contract emits
`DeviceActivated(address user, uint256 duration)` → a Raspberry Pi watching the chain sees
the event → **GPIO 17 turns on for 10 seconds** (an LED, buzzer or relay).

```
 Wallet (MetaMask) ──pay──▶ SmartSwitch contract (Sepolia)
                                  │ emits DeviceActivated
                                  ▼
          Alchemy / Infura RPC ◀──polls every 5 s── Raspberry Pi ──▶ GPIO 17 ON 10 s
```

## Project files

| File | What it is |
|---|---|
| `contract/SmartSwitch.sol` | The Solidity contract (deploy with Remix) |
| `pi/smart_switch.py` | The Raspberry Pi listener (web3.py + gpiozero) |
| `pi/requirements.txt` | Python packages |
| `pi/.env.example` | Settings template; copy it to `pi/.env` |

## What you need

- A Raspberry Pi (any model with a 40-pin header) running Raspberry Pi OS (Bookworm or newer), connected to the internet
- An LED + 330 Ω resistor (or a 3.3 V-compatible relay module) and two jumper wires
- The [MetaMask](https://metamask.io) browser extension
- Free Sepolia test ETH from a faucet (for example Google Cloud's Web3 faucet, Alchemy's or Infura's Sepolia faucet)
- A free [Alchemy](https://www.alchemy.com) or [Infura](https://www.infura.io) account for a Sepolia RPC URL

> Test ETH has no real value. Never send real ETH (mainnet) to this contract.

---

## Step 1: Get a wallet ready on Sepolia

1. Install MetaMask and create a wallet. Write the recovery phrase on paper; never share it.
2. In MetaMask, turn on **Show test networks** (Settings → Advanced), then switch to **Sepolia**.
3. Copy your wallet address and request test ETH from a Sepolia faucet. 0.05 ETH is plenty.

## Step 2: Deploy the contract with Remix IDE

1. Open <https://remix.ethereum.org>.
2. In the **File Explorer**, create a new file named `SmartSwitch.sol` and paste in the contents of `contract/SmartSwitch.sol`.
3. Open the **Solidity Compiler** tab (the "S" icon). Choose compiler `0.8.20` or newer and click **Compile SmartSwitch.sol**. A green check means it worked.
4. Open the **Deploy & Run Transactions** tab (the Ethereum icon).
   - **Environment:** choose **Injected Provider - MetaMask**. Approve the connection in MetaMask and make sure it says *Sepolia (11155111)*.
   - **Contract:** `SmartSwitch`.
   - Click **Deploy** and confirm in MetaMask. Wait about 15 seconds for the transaction to be mined.
5. Under **Deployed Contracts**, copy the contract address (click the copy icon). You need it for the Pi.

### Test it from Remix

1. Above the Deploy button, set **Value** to `100000000000000` and the unit to **Wei** (that's 0.0001 ETH, the default price).
2. Expand the deployed contract and click the red **activate** button. Confirm in MetaMask.
3. Open the transaction in the Remix console or on <https://sepolia.etherscan.io>. Under **Logs**, you should see `DeviceActivated` with your address and `10`.

If you send less than the price, the transaction fails with "Not enough ETH sent". That's expected.

Owner-only extras: `setPrice(wei)`, `setDuration(seconds)` and `withdraw()` to collect the ETH people paid.

## Step 3: Get a Sepolia RPC URL

- **Alchemy:** Dashboard → Create new app → Chain *Ethereum*, Network *Sepolia* → copy the HTTPS URL
  (looks like `https://eth-sepolia.g.alchemy.com/v2/abc123...`).
- **Infura:** Dashboard → API Keys → create key → enable Ethereum Sepolia → copy
  `https://sepolia.infura.io/v3/<your-key>`.

Treat this URL like a password: anyone who has it can use up your free quota.

## Step 4: Wire the LED to the Pi

Shut the Pi down before wiring.

```
GPIO 17 (physical pin 11) ──▶ 330 Ω resistor ──▶ LED long leg (+)
GND     (physical pin 9)  ◀── LED short leg (−)
```

For a relay module instead: `VCC` → 5 V (pin 2), `GND` → GND (pin 6), `IN` → GPIO 17 (pin 11).
Use the relay only for low-voltage loads (a 5–12 V lamp, fan or motor). **Don't switch mains (110/230 V) on a beginner project.**

## Step 5: Install dependencies on the Pi

Copy the `pi/` folder to the Pi (USB stick, `scp -r pi pi@raspberrypi.local:~/smart-switch`, or `git clone`). Then on the Pi:

```bash
cd ~/smart-switch
```

```bash
sudo apt update && sudo apt install -y python3-venv python3-gpiozero
```

Raspberry Pi OS Bookworm blocks system-wide `pip install`, so use a virtual environment.
`--system-site-packages` lets it use the preinstalled `gpiozero` and its pin drivers (`lgpio`, needed on the Pi 5):

```bash
python3 -m venv --system-site-packages venv
```

```bash
source venv/bin/activate
```

```bash
pip install -r requirements.txt
```

## Step 6: Configure and run

```bash
cp .env.example .env
```

```bash
nano .env
```

Set `RPC_URL` to your Alchemy/Infura URL and `CONTRACT_ADDRESS` to the address from Remix. Save with `Ctrl+O`, `Enter`, `Ctrl+X`.

```bash
python smart_switch.py
```

You should see:

```
[info] Listening for DeviceActivated on 0x1234...
[info] Starting at block 7123456, GPIO 17, 10s per payment
```

Now click **activate** in Remix again (with the 0.0001 ETH value). Within about 15–25 seconds:

```
[event] Paid by 0xAbC... in block 7123460 (tx 0x9f...)
[gpio]  GPIO 17 ON for 10s
[gpio]  GPIO 17 OFF
```

and the LED lights for 10 seconds. Stop the script with `Ctrl+C`.

### Optional: try it on a laptop without a Pi

Install `gpiozero` too (`pip install gpiozero web3 python-dotenv`), set `MOCK_GPIO=1` in `.env` and run the script. It uses gpiozero's fake pins and prints the same messages.

### Optional: start automatically at boot

Create `/etc/systemd/system/smart-switch.service` (replace `pi` with your username):

```ini
[Unit]
Description=Web3 Smart Switch
After=network-online.target
Wants=network-online.target

[Service]
User=pi
WorkingDirectory=/home/pi/smart-switch
ExecStart=/home/pi/smart-switch/venv/bin/python smart_switch.py
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now smart-switch
```

```bash
journalctl -u smart-switch -f
```

## How the script works

1. Connects to Sepolia through your RPC URL and checks the chain id (11155111).
2. Remembers the current block number, so old payments don't replay on startup.
3. Every 5 seconds, asks the RPC for `DeviceActivated` logs in the new blocks (`eth_getLogs`), at most 10 blocks per request to stay within free-plan limits.
4. For each event: GPIO 17 on → wait 10 s → off. Several payments in a row run one after another.
5. Network errors are printed and retried; the pin is always switched off on errors and on exit.

## Troubleshooting

| Problem | Fix |
|---|---|
| `Could not connect to the RPC URL` | Check the URL in `.env`, and that the Pi is online. |
| `CONTRACT_ADDRESS is missing or invalid` | Paste the full `0x...` address from Remix, without quotes. |
| No `[event]` lines after paying | Make sure the transaction succeeded on sepolia.etherscan.io, that it went to the same address as in `.env`, and that the script was already running when you paid. |
| `[warn] ... limit` / `429` messages | Your RPC is rate limiting you. Raise `POLL_SECONDS` to 10–15 or lower `MAX_BLOCK_RANGE`. |
| `BadPinFactory` / pin errors | Use the venv with `--system-site-packages` and install `python3-gpiozero` via apt. |
| Relay is ON when it should be OFF | Your relay board is active-low. In `smart_switch.py`, change `active_high=True` to `active_high=False`. |
| Remix "gas estimation failed" on activate | You sent less than the price. Set Value to `100000000000000` Wei. |

## Ideas for next steps

- Use the `duration` from the event instead of the fixed 10 s, so paying more buys more time.
- Show a QR code next to the device that links to a simple payment web page.
- Switch from polling to a WebSocket subscription (`wss://` RPC URL) for faster reactions.
