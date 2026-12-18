import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

const RPC_URL = "https://soroban-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const server = new rpc.Server(RPC_URL);

const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const USDC_ISSUER = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";
const USDC_ASSET = new Asset("USDC", USDC_ISSUER);

const BLEND_POOLS = [
  { name: "TestnetV2", id: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF" },
  { name: "TestnetV2.1", id: "CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q" },
] as const;

const REQUEST_SUPPLY_COLLATERAL = 2;
const REQUEST_BORROW = 4;

const RATE_SCALAR = 1_000_000_000_000n; // 1e12
const FACTOR_SCALAR = 10_000_000n; // 1e7
const STROOPS = 10_000_000n;

const COLLATERAL_XLM_PER_ACCOUNT = 9_500n * STROOPS;
const MAX_BORROW_USDC_PER_ACCOUNT = 2_000n * STROOPS;

const VAULT_TARGET_USDC = BigInt(process.env.VAULT_TARGET_USDC ?? "7500") * STROOPS;
const DEPLOYER_TARGET_USDC = BigInt(process.env.DEPLOYER_TARGET_USDC ?? "500") * STROOPS;
const DEPLOYER_IDENTITY = process.env.DEPLOYER_IDENTITY ?? "redline-deployer";

interface Signer {
  address: string;
  sign(tx: Transaction): Transaction;
}

function keypairSigner(kp: Keypair): Signer {
  return {
    address: kp.publicKey(),
    sign(tx) {
      tx.sign(kp);
      return tx;
    },
  };
}

function stellarCliSigner(identity: string): Signer {
  const address = execFileSync("stellar", ["keys", "address", identity], { encoding: "utf8" }).trim();
  return {
    address,
    sign(tx) {
      const signedXdr = execFileSync(
        "stellar",
        ["tx", "sign", "--network", "testnet", "--sign-with-key", identity],
        { input: tx.toXDR(), encoding: "utf8" },
      ).trim();
      return TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET) as Transaction;
    },
  };
}

const scAddress = (id: string) => new Address(id).toScVal();
const scI128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const scU32 = (v: number) => nativeToScVal(v, { type: "u32" });
const scStruct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k]! })),
  );

async function readContract<T>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const dummy = Keypair.random().publicKey();
  const tx = new TransactionBuilder(new Account(dummy, "0"), {
    fee: "1000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulate ${contractId}.${method} failed: ${sim.error}`);
  }
  if (!sim.result) {
    throw new Error(`Simulate ${contractId}.${method} returned no result`);
  }
  return scValToNative(sim.result.retval) as T;
}

async function hasUsdcTrustline(accountId: string): Promise<boolean> {
  const key = xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(accountId).xdrAccountId(),
      asset: USDC_ASSET.toTrustLineXdrObject(),
    }),
  );
  const res = await server.getLedgerEntries(key);
  return res.entries.length > 0;
}

async function sendAndVerify(signer: Signer, label: string, op: xdr.Operation, classic = false): Promise<string> {
  const acct = await server.getAccount(signer.address);
  const built = new TransactionBuilder(acct, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(120)
    .build();
  const prepared = classic ? built : await server.prepareTransaction(built);
  const signed = signer.sign(prepared);
  const sent = await server.sendTransaction(signed);
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    throw new Error(`${label} submission failed (${sent.status}): ${JSON.stringify(sent.errorResult?.result.type)}`);
  }
  const polled = await server.pollTransaction(sent.hash, { attempts: 45 });
  console.log(`[tx] ${label}: ${sent.hash} -> ${polled.status}`);
  if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`${label} failed on-chain: ${polled.status} (${sent.hash})`);
  }
  return sent.hash;
}

async function fundFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Friendbot failed for ${publicKey}: ${res.status} ${await res.text()}`);
  }
}

interface PoolLiquidity {
  name: string;
  id: string;
  availableUsdc: bigint;
  safeBorrowPerAccount: bigint;
}

async function inspectBlendPools(usdcSac: string): Promise<PoolLiquidity[]> {
  const results: PoolLiquidity[] = [];
  for (const pool of BLEND_POOLS) {
    const cfg = await readContract<{ oracle: string; status: number }>(pool.id, "get_config");
    const xlmRes = await readContract<{
      config: { c_factor: number; enabled: boolean };
    }>(pool.id, "get_reserve", scAddress(XLM_SAC));
    const usdcRes = await readContract<{
      config: { l_factor: number; max_util: number; enabled: boolean };
      data: { b_rate: bigint; b_supply: bigint; d_rate: bigint; d_supply: bigint };
    }>(pool.id, "get_reserve", scAddress(usdcSac));
    const poolUsdcBal = await readContract<bigint>(usdcSac, "balance", scAddress(pool.id));

    if (!xlmRes.config.enabled || !usdcRes.config.enabled) {
      console.log(`Pool ${pool.name}: reserve disabled, skipping`);
      continue;
    }

    const totalSupply = (usdcRes.data.b_supply * usdcRes.data.b_rate) / RATE_SCALAR;
    const totalLiab = (usdcRes.data.d_supply * usdcRes.data.d_rate) / RATE_SCALAR;
    // Leave a 2% utilization buffer below max_util so interest accrual does not hit the ceiling.
    const safeMaxUtil = BigInt(Math.max(0, usdcRes.config.max_util - 200_000));
    const utilCap = (totalSupply * safeMaxUtil) / FACTOR_SCALAR;
    const utilHeadroom = utilCap > totalLiab ? utilCap - totalLiab : 0n;
    const availableUsdc = utilHeadroom < poolUsdcBal ? utilHeadroom : poolUsdcBal;

    const xlmPrice = await readContract<{ price: bigint }>(
      cfg.oracle,
      "lastprice",
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), scAddress(XLM_SAC)]),
    );
    const usdcPrice = await readContract<{ price: bigint }>(
      cfg.oracle,
      "lastprice",
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), scAddress(usdcSac)]),
    );

    // Effective borrow limit in USDC units = collateralXlm * (xlmPrice / usdcPrice) * c_factor * l_factor.
    const maxBorrowAt1x =
      (COLLATERAL_XLM_PER_ACCOUNT *
        xlmPrice.price *
        BigInt(xlmRes.config.c_factor) *
        BigInt(usdcRes.config.l_factor)) /
      (usdcPrice.price * FACTOR_SCALAR * FACTOR_SCALAR);
    // Keep health factor >= ~1.65 by borrowing at most 60% of effective limit, capped at MAX_BORROW_USDC_PER_ACCOUNT.
    const conservativeBorrow = (maxBorrowAt1x * 60n) / 100n;
    const safeBorrowPerAccount =
      conservativeBorrow < MAX_BORROW_USDC_PER_ACCOUNT ? conservativeBorrow : MAX_BORROW_USDC_PER_ACCOUNT;

    console.log(
      `Pool ${pool.name} (${pool.id}): tokenBal=${(Number(poolUsdcBal) / 1e7).toFixed(2)} USDC, ` +
        `safeAvailable=${(Number(availableUsdc) / 1e7).toFixed(2)} USDC, ` +
        `safeBorrowPerAcct=${(Number(safeBorrowPerAccount) / 1e7).toFixed(2)} USDC`,
    );

    results.push({ name: pool.name, id: pool.id, availableUsdc, safeBorrowPerAccount });
  }
  return results;
}

async function main(): Promise<void> {
  const deployment = JSON.parse(readFileSync(resolve(repoRoot, "deployments/testnet.json"), "utf8"));
  const usdcSac: string = deployment.token;
  const vaultId: string = deployment.contracts.vault;
  const deployer = stellarCliSigner(DEPLOYER_IDENTITY);

  if (!(await hasUsdcTrustline(deployer.address))) {
    console.log(`Adding USDC trustline for deployer ${deployer.address}...`);
    await sendAndVerify(deployer, "deployer.changeTrust(USDC)", Operation.changeTrust({ asset: USDC_ASSET }), true);
  }

  const vaultBal = await readContract<bigint>(usdcSac, "balance", scAddress(vaultId));
  const deployerBal = await readContract<bigint>(usdcSac, "balance", scAddress(deployer.address));
  console.log(`Current vault USDC balance:    ${(Number(vaultBal) / 1e7).toFixed(2)} USDC (target ${(Number(VAULT_TARGET_USDC) / 1e7).toFixed(2)})`);
  console.log(`Current deployer USDC balance: ${(Number(deployerBal) / 1e7).toFixed(2)} USDC (target ${(Number(DEPLOYER_TARGET_USDC) / 1e7).toFixed(2)})`);

  const vaultShortfall = VAULT_TARGET_USDC > vaultBal ? VAULT_TARGET_USDC - vaultBal : 0n;
  const totalTargetForDeployer = vaultShortfall + DEPLOYER_TARGET_USDC;
  const borrowNeeded = totalTargetForDeployer > deployerBal ? totalTargetForDeployer - deployerBal : 0n;

  if (borrowNeeded === 0n && vaultShortfall === 0n) {
    console.log("Vault and deployer are already funded to target. Nothing to do.");
    return;
  }

  if (borrowNeeded > 0n) {
    console.log(`Need to borrow ${(Number(borrowNeeded) / 1e7).toFixed(2)} USDC from Blend testnet...`);
    const pools = await inspectBlendPools(usdcSac);
    const totalAvailable = pools.reduce((acc, p) => acc + p.availableUsdc, 0n);
    if (totalAvailable < borrowNeeded) {
      throw new Error(
        `Insufficient Blend testnet USDC liquidity: need ${(Number(borrowNeeded) / 1e7).toFixed(2)} USDC, ` +
          `available ${(Number(totalAvailable) / 1e7).toFixed(2)} USDC across pools.`,
      );
    }

    let remaining = borrowNeeded;
    let acctIndex = 0;

    for (const pool of pools) {
      let poolRem = pool.availableUsdc;
      while (remaining > 0n && poolRem > 0n) {
        acctIndex += 1;
        const cap = remaining < poolRem ? remaining : poolRem;
        const borrowAmt = cap < pool.safeBorrowPerAccount ? cap : pool.safeBorrowPerAccount;
        if (borrowAmt <= 0n) break;

        const borrowerKp = Keypair.random();
        const borrower = keypairSigner(borrowerKp);
        console.log(
          `\nBorrower #${acctIndex} (${borrower.address}) on ${pool.name}: ` +
            `supply ${Number(COLLATERAL_XLM_PER_ACCOUNT) / 1e7} XLM, borrow ${(Number(borrowAmt) / 1e7).toFixed(2)} USDC`,
        );

        await fundFriendbot(borrower.address);
        await sendAndVerify(
          borrower,
          `borrower#${acctIndex}.changeTrust(USDC)`,
          Operation.changeTrust({ asset: USDC_ASSET }),
          true,
        );

        const requests = xdr.ScVal.scvVec([
          scStruct({
            request_type: scU32(REQUEST_SUPPLY_COLLATERAL),
            address: scAddress(XLM_SAC),
            amount: scI128(COLLATERAL_XLM_PER_ACCOUNT),
          }),
          scStruct({
            request_type: scU32(REQUEST_BORROW),
            address: scAddress(usdcSac),
            amount: scI128(borrowAmt),
          }),
        ]);

        await sendAndVerify(
          borrower,
          `borrower#${acctIndex}.blend(${pool.name}).submit`,
          new Contract(pool.id).call(
            "submit",
            scAddress(borrower.address),
            scAddress(borrower.address),
            scAddress(borrower.address),
            requests,
          ),
        );

        await sendAndVerify(
          borrower,
          `borrower#${acctIndex}.consolidateUSDC`,
          new Contract(usdcSac).call(
            "transfer",
            scAddress(borrower.address),
            scAddress(deployer.address),
            scI128(borrowAmt),
          ),
        );

        remaining -= borrowAmt;
        poolRem -= borrowAmt;
      }
    }

    if (remaining > 0n) {
      throw new Error(`Could not borrow full amount; remaining ${(Number(remaining) / 1e7).toFixed(2)} USDC`);
    }
  }

  if (vaultShortfall > 0n) {
    console.log(`\nDonating ${(Number(vaultShortfall) / 1e7).toFixed(2)} USDC to Zenex vault ${vaultId}...`);
    await sendAndVerify(
      deployer,
      "deployer.donateToVault",
      new Contract(usdcSac).call(
        "transfer",
        scAddress(deployer.address),
        scAddress(vaultId),
        scI128(vaultShortfall),
      ),
    );
  }

  const finalVaultBal = await readContract<bigint>(usdcSac, "balance", scAddress(vaultId));
  const finalDeployerBal = await readContract<bigint>(usdcSac, "balance", scAddress(deployer.address));
  console.log(`\nFinal vault USDC balance:    ${(Number(finalVaultBal) / 1e7).toFixed(2)} USDC`);
  console.log(`Final deployer USDC balance: ${(Number(finalDeployerBal) / 1e7).toFixed(2)} USDC`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
