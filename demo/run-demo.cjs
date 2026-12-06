const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const solc = require("solc");
const { ContractFactory, JsonRpcProvider, parseEther } = require("ethers");

const root = path.resolve(__dirname, "..");
const piDirectory = path.join(root, "pi");
const pythonVenv = path.join(piDirectory, ".venv", "Scripts", "python.exe");
const contractPath = path.join(root, "contract", "SmartSwitch.sol");
const anvilBinary = path.join(
  __dirname,
  "node_modules",
  "@foundry-rs",
  "anvil-win32-amd64",
  "bin",
  "anvil.exe",
);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with code ${result.status}`);
  }
}

function ensurePythonEnvironment() {
  if (!fs.existsSync(pythonVenv)) {
    console.log("[setup] Creating Python 3.11 virtual environment...");
    run("py", ["-3.11", "-m", "venv", path.dirname(path.dirname(pythonVenv))]);
  }

  const check = spawnSync(
    pythonVenv,
    ["-c", "import dotenv, gpiozero, web3"],
    { cwd: root, stdio: "ignore" },
  );
  if (check.status !== 0) {
    console.log("[setup] Installing Python dependencies...");
    run(pythonVenv, ["-m", "pip", "install", "-r", path.join(piDirectory, "requirements.txt")]);
  }
}

function compileContract() {
  const source = fs.readFileSync(contractPath, "utf8");
  const input = {
    language: "Solidity",
    sources: { "SmartSwitch.sol": { content: source } },
    settings: {
      outputSelection: {
        "*": { "*": ["abi", "evm.bytecode.object"] },
      },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (output.errors || []).filter((item) => item.severity === "error");
  if (errors.length > 0) {
    throw new Error(errors.map((item) => item.formattedMessage).join("\n"));
  }
  const compiled = output.contracts?.["SmartSwitch.sol"]?.SmartSwitch;
  if (!compiled?.evm?.bytecode?.object) {
    throw new Error("Solidity compiler did not produce SmartSwitch bytecode.");
  }
  return compiled;
}

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function main() {
  ensurePythonEnvironment();
  const compiled = compileContract();
  const port = await findAvailablePort();
  const rpcUrl = `http://127.0.0.1:${port}`;
  let blockchain;
  let blockchainError;
  let listener;
  let provider;

  try {
    blockchain = spawn(
      anvilBinary,
      ["--silent", "--host", "127.0.0.1", "--port", String(port)],
      { cwd: __dirname, stdio: ["ignore", "pipe", "pipe"] },
    );
    blockchain.stdout.on("data", (chunk) => process.stdout.write(`[chain] ${chunk}`));
    blockchain.stderr.on("data", (chunk) => process.stderr.write(`[chain] ${chunk}`));
    blockchain.once("error", (error) => {
      blockchainError = error;
    });

    provider = new JsonRpcProvider(rpcUrl, 31337, { staticNetwork: true });
    const startupDeadline = Date.now() + 30000;
    while (Date.now() < startupDeadline) {
      if (blockchainError) throw blockchainError;
      if (blockchain.exitCode !== null) {
        throw new Error(`Local blockchain exited with code ${blockchain.exitCode}.`);
      }
      try {
        await provider.send("eth_chainId", []);
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    if (Date.now() >= startupDeadline) {
      throw new Error("Timed out waiting for the local blockchain to start.");
    }

    const chainId = Number(BigInt(await provider.send("eth_chainId", [])));
    const deployer = await provider.getSigner(0);
    const factory = new ContractFactory(compiled.abi, compiled.evm.bytecode.object, deployer);
    const contract = await factory.deploy();
    await contract.waitForDeployment();
    await (await contract.setDuration(2)).wait();
    const contractAddress = await contract.getAddress();

    console.log(`[demo] Local blockchain ready at ${rpcUrl}`);
    console.log(`[demo] SmartSwitch deployed at ${contractAddress}`);

    listener = spawn(
      pythonVenv,
      ["-u", path.join(piDirectory, "smart_switch.py")],
      {
        cwd: piDirectory,
        env: {
          ...process.env,
          RPC_URL: rpcUrl,
          CONTRACT_ADDRESS: contractAddress,
          EXPECTED_CHAIN_ID: String(chainId),
          MOCK_GPIO: "1",
          CONFIRMATIONS: "1",
          POLL_SECONDS: "0.25",
          EXIT_AFTER_EVENT: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    let listenerOutput = "";
    let readyResolve;
    let readyReject;
    const ready = new Promise((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    const listenerExit = new Promise((resolve) => {
      listener.once("close", (code, signal) => resolve({ code, signal }));
    });

    listener.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      listenerOutput += text;
      process.stdout.write(text);
      if (listenerOutput.includes("Listening for DeviceActivated")) readyResolve();
    });
    listener.stderr.on("data", (chunk) => process.stderr.write(chunk));
    listener.once("error", readyReject);
    listener.once("close", (code) => {
      if (!listenerOutput.includes("Listening for DeviceActivated")) {
        readyReject(new Error(`Python listener exited before starting (code ${code}).`));
      }
    });

    const readyTimeout = setTimeout(
      () => readyReject(new Error("Timed out waiting for the Python listener to start.")),
      20000,
    );
    await ready;
    clearTimeout(readyTimeout);

    console.log("[demo] Sending a local test payment (no real ETH)...");
    await (await contract.activate({ value: parseEther("0.0001") })).wait();

    let exitTimer;
    const exitTimeout = new Promise((_, reject) => {
      exitTimer = setTimeout(
        () => reject(new Error("Timed out waiting for the GPIO simulation.")),
        30000,
      );
    });
    const result = await Promise.race([listenerExit, exitTimeout]).finally(() => {
      clearTimeout(exitTimer);
    });
    if (result.code !== 0) {
      throw new Error(`Python listener exited with code ${result.code ?? result.signal}.`);
    }
    if (!listenerOutput.includes("[gpio]  GPIO 17 OFF")) {
      throw new Error("The listener exited without completing the simulated activation.");
    }

    console.log("[demo] Success: contract event reached the Python listener and mock GPIO.");
  } finally {
    if (listener && listener.exitCode === null) listener.kill();
    if (blockchain && blockchain.exitCode === null) blockchain.kill();
    if (provider) await provider.destroy();
  }
}

main().catch((error) => {
  console.error(`[error] ${error.message}`);
  process.exitCode = 1;
});
