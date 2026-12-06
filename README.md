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
| `demo/` | Local blockchain demo for Windows; no wallet or Pi needed |

## What you need

- A Raspberry Pi (any model with a 40-pin header) running Raspberry Pi OS (Bookworm or newer), connected to the internet
- An LED + 330 Ω resistor (or a 3.3 V-compatible relay module) and two jumper wires
- The [MetaMask](https://metamask.io) browser extension
- Free Sepolia test ETH from a faucet (for example Google Cloud's Web3 faucet, Alchemy's or Infura's Sepolia faucet)
- A free [Alchemy](https://www.alchemy.com) or [Infura](https://www.infura.io) account for a Sepolia RPC URL

> Test ETH has no real value. Never send real ETH (mainnet) to this contract.
> You can follow the Windows simulation steps below without owning a Raspberry Pi or wiring any hardware.

---

## Quick demo on Windows (no wallet, RPC key, or Pi)

This runs a temporary local Ethereum blockchain, compiles and deploys the project contract, sends a local test payment, and passes its event to the Python listener using mock GPIO pins. It needs no internet-based wallet, Sepolia ETH, or physical hardware. The test ETH exists only on the temporary local chain and has no value.

Install [Node.js 20 or newer](https://nodejs.org/) and Python 3.11 with the Python launcher (`py`). Then open PowerShell in the repository folder and run:

```powershell
cd .\demo
npm install
npm run demo
```

The demo creates `pi\.venv` and installs the Python dependencies if needed. A successful run ends with:

```text
[demo] Success: contract event reached the Python listener and mock GPIO.
```

This is a full local integration test, but it does not broadcast to Sepolia or operate a real device. To use Sepolia, follow the steps below.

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

## Listen to Sepolia from Windows (requires wallet setup and RPC)

This optional mode listens to the real Sepolia contract using mock pins; **it does not control any physical hardware**. First complete the Sepolia wallet, contract deployment, and RPC setup in Steps 1–3 above.

1. Install Python 3.11 or newer. In PowerShell, check that the Python launcher can find Python 3.11:

   ```powershell
   py -3.11 --version
   ```

2. From the repository folder, enter `pi/` and create a virtual environment:

   ```powershell
   Set-Location .\pi
   py -3.11 -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

   If PowerShell says script execution is disabled, allow activation for this terminal only, then activate again:

   ```powershell
   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
   .\.venv\Scripts\Activate.ps1
   ```

3. Install the packages and create your local configuration:

   ```powershell
   python -m pip install -r requirements.txt
   Copy-Item .env.example .env
   notepad .env
   ```

   In `.env`, set the Sepolia `RPC_URL` and deployed `CONTRACT_ADDRESS` from the earlier steps. Also set:

   ```env
   MOCK_GPIO=1
   ```

   Save the file. Do not share or commit `.env`; it contains your RPC provider key.

4. Start the listener:

   ```powershell
   python .\smart_switch.py
   ```

   Keep this window open. In Remix, call `activate` on the deployed contract and set **Value** to `100000000000000 Wei`. After the transaction is mined, the PowerShell window should show `[event]`, `[gpio] ... ON`, and `[gpio] ... OFF` messages. Stop the listener with `Ctrl+C`.

If `py -3.11 --version` fails, install Python 3.11 from [python.org](https://www.python.org/downloads/) and enable the Python launcher during setup. If no `[event]` appears, check that the transaction succeeded on Sepolia, the RPC URL and contract address are correct, and the listener was running before you sent the payment.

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
`--system-site-packages` lets it use the system GPIO drivers (`lgpio`, needed on the Pi 5):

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
