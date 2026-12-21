import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Contract, Keypair } from "@stellar/stellar-sdk";
import {
  STROOPS,
  StellarClient,
  TESTNET_USDC_ASSET,
  borrowUsdcFromBlend,
  fundFriendbot,
  hasTrustline,
  inspectBlendPools,
  keypairSigner,
  parseContractId,
  parseTokenAmount,
  scAddress,
  scI128,
  stellarCliSigner,
  type TxSubmissionResult,
} from "@redline/core";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

const COLLATERAL_XLM_PER_ACCOUNT = parseTokenAmount(9_500n * STROOPS);
const MAX_BORROW_USDC_PER_ACCOUNT = parseTokenAmount(2_000n * STROOPS);

const VAULT_TARGET_USDC = BigInt(process.env.VAULT_TARGET_USDC ?? "7500") * STROOPS;
const DEPLOYER_TARGET_USDC = BigInt(process.env.DEPLOYER_TARGET_USDC ?? "500") * STROOPS;
const DEPLOYER_IDENTITY = process.env.DEPLOYER_IDENTITY ?? "redline-deployer";

function assertSuccess(label: string, res: TxSubmissionResult): string {
  console.log(`[tx] ${label}: ${res.txHash} -> ${res.status}`);
  if (res.status !== "SUCCESS") {
    throw new Error(`${label} failed on-chain: ${res.error ?? res.status} (${res.txHash})`);
  }
  return res.txHash;
}

async function main(): Promise<void> {
  const deployment = JSON.parse(readFileSync(resolve(repoRoot, "deployments/testnet.json"), "utf8"));
  const usdcSac = parseContractId(deployment.token);
  const vaultId = parseContractId(deployment.contracts.vault);
  const stellar = new StellarClient();
  const deployer = stellarCliSigner(DEPLOYER_IDENTITY);

  if (!(await hasTrustline(stellar, deployer.address, TESTNET_USDC_ASSET))) {
    console.log(`Adding USDC trustline for deployer ${deployer.address}...`);
    assertSuccess("deployer.changeTrust(USDC)", await stellar.ensureTrustline(deployer));
  }

  const vaultBal = await stellar.tokenBalance(usdcSac, vaultId);
  const deployerBal = await stellar.tokenBalance(usdcSac, deployer.address);
  console.log(
    `Current vault USDC balance:    ${(Number(vaultBal) / 1e7).toFixed(2)} USDC (target ${(Number(VAULT_TARGET_USDC) / 1e7).toFixed(2)})`,
  );
  console.log(
    `Current deployer USDC balance: ${(Number(deployerBal) / 1e7).toFixed(2)} USDC (target ${(Number(DEPLOYER_TARGET_USDC) / 1e7).toFixed(2)})`,
  );

  const vaultShortfall = VAULT_TARGET_USDC > vaultBal ? VAULT_TARGET_USDC - vaultBal : 0n;
  const totalTargetForDeployer = vaultShortfall + DEPLOYER_TARGET_USDC;
  const borrowNeeded = totalTargetForDeployer > deployerBal ? totalTargetForDeployer - deployerBal : 0n;

  if (borrowNeeded === 0n && vaultShortfall === 0n) {
    console.log("Vault and deployer are already funded to target. Nothing to do.");
    return;
  }

  if (borrowNeeded > 0n) {
    console.log(`Need to borrow ${(Number(borrowNeeded) / 1e7).toFixed(2)} USDC from Blend testnet...`);
    const pools = await inspectBlendPools(stellar, usdcSac, {
      collateralXlm: COLLATERAL_XLM_PER_ACCOUNT,
      maxBorrowUsdc: MAX_BORROW_USDC_PER_ACCOUNT,
    });
    for (const pool of pools) {
      console.log(
        `Pool ${pool.name} (${pool.id}): tokenBal=${(Number(pool.poolUsdcBalance) / 1e7).toFixed(2)} USDC, ` +
          `safeAvailable=${(Number(pool.availableUsdc) / 1e7).toFixed(2)} USDC, ` +
          `safeBorrowPerAcct=${(Number(pool.safeBorrowPerAccount) / 1e7).toFixed(2)} USDC`,
      );
    }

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
      let poolRem: bigint = pool.availableUsdc;
      while (remaining > 0n && poolRem > 0n) {
        acctIndex += 1;
        const cap = remaining < poolRem ? remaining : poolRem;
        const borrowAmt = parseTokenAmount(
          cap < pool.safeBorrowPerAccount ? cap : pool.safeBorrowPerAccount,
        );
        if (borrowAmt <= 0n) break;

        const borrower = keypairSigner(Keypair.random());
        console.log(
          `\nBorrower #${acctIndex} (${borrower.address}) on ${pool.name}: ` +
            `supply ${Number(COLLATERAL_XLM_PER_ACCOUNT) / 1e7} XLM, borrow ${(Number(borrowAmt) / 1e7).toFixed(2)} USDC`,
        );

        await fundFriendbot(borrower.address);
        assertSuccess(
          `borrower#${acctIndex}.changeTrust(USDC)`,
          await stellar.ensureTrustline(borrower),
        );
        assertSuccess(
          `borrower#${acctIndex}.blend(${pool.name}).submit`,
          await borrowUsdcFromBlend(stellar, borrower, {
            poolId: pool.id,
            usdcSac,
            collateralXlm: COLLATERAL_XLM_PER_ACCOUNT,
            borrowUsdc: borrowAmt,
          }),
        );
        assertSuccess(
          `borrower#${acctIndex}.consolidateUSDC`,
          await stellar.submitOperation(
            borrower,
            new Contract(usdcSac).call(
              "transfer",
              scAddress(borrower.address),
              scAddress(deployer.address),
              scI128(borrowAmt),
            ),
          ),
        );

        remaining -= borrowAmt;
        poolRem -= borrowAmt;
      }
    }

    if (remaining > 0n) {
      throw new Error(
        `Could not borrow full amount; remaining ${(Number(remaining) / 1e7).toFixed(2)} USDC`,
      );
    }
  }

  if (vaultShortfall > 0n) {
    console.log(`\nDonating ${(Number(vaultShortfall) / 1e7).toFixed(2)} USDC to Zenex vault ${vaultId}...`);
    assertSuccess(
      "deployer.donateToVault",
      await stellar.submitOperation(
        deployer,
        new Contract(usdcSac).call(
          "transfer",
          scAddress(deployer.address),
          scAddress(vaultId),
          scI128(vaultShortfall),
        ),
      ),
    );
  }

  const finalVaultBal = await stellar.tokenBalance(usdcSac, vaultId);
  const finalDeployerBal = await stellar.tokenBalance(usdcSac, deployer.address);
  console.log(`\nFinal vault USDC balance:    ${(Number(finalVaultBal) / 1e7).toFixed(2)} USDC`);
  console.log(`Final deployer USDC balance: ${(Number(finalDeployerBal) / 1e7).toFixed(2)} USDC`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
