import { Asset, Contract, Keypair, xdr } from "@stellar/stellar-sdk";
import {
  parseContractId,
  parseTokenAmount,
  type AccountId,
  type ContractId,
  type TokenAmount,
} from "./domain.js";
import {
  STROOPS,
  TESTNET_USDC_ASSET,
  fundFriendbot,
  scAddress,
  scI128,
  scStruct,
  scU32,
  type Signer,
  type StellarClient,
  type TxSubmissionResult,
} from "./stellar.js";

export const TESTNET_XLM_SAC: ContractId = parseContractId(
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
);

export const BLEND_TESTNET_POOLS: readonly { readonly name: string; readonly id: ContractId }[] = [
  {
    name: "TestnetV2",
    id: parseContractId("CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF"),
  },
  {
    name: "TestnetV2.1",
    id: parseContractId("CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q"),
  },
];

export const BLEND_REQUEST_SUPPLY_COLLATERAL = 2;
export const BLEND_REQUEST_BORROW = 4;

const RATE_SCALAR = 1_000_000_000_000n; // 1e12
const FACTOR_SCALAR = 10_000_000n; // 1e7
const DEFAULT_COLLATERAL_XLM = parseTokenAmount(9_500n * STROOPS);
const DEFAULT_MAX_BORROW_USDC = parseTokenAmount(2_000n * STROOPS);
const DEMO_COLLATERAL_XLM = parseTokenAmount(5_000n * STROOPS);
const DEMO_BORROW_USDC = parseTokenAmount(50n * STROOPS);

export interface BlendPoolLiquidity {
  readonly name: string;
  readonly id: ContractId;
  readonly poolUsdcBalance: TokenAmount;
  readonly availableUsdc: TokenAmount;
  readonly safeBorrowPerAccount: TokenAmount;
}

export interface InspectBlendPoolsOptions {
  readonly collateralXlm?: TokenAmount;
  readonly maxBorrowUsdc?: TokenAmount;
  readonly pools?: readonly { readonly name: string; readonly id: ContractId }[];
}

export async function hasTrustline(
  stellar: StellarClient,
  accountId: AccountId,
  asset: Asset = TESTNET_USDC_ASSET,
): Promise<boolean> {
  const key = xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(accountId).xdrAccountId(),
      asset: asset.toTrustLineXdrObject(),
    }),
  );
  const res = await stellar.server.getLedgerEntries(key);
  return res.entries.length > 0;
}

export async function inspectBlendPools(
  stellar: StellarClient,
  usdcSac: ContractId,
  opts: InspectBlendPoolsOptions = {},
): Promise<BlendPoolLiquidity[]> {
  const collateralXlm = opts.collateralXlm ?? DEFAULT_COLLATERAL_XLM;
  const maxBorrowUsdc = opts.maxBorrowUsdc ?? DEFAULT_MAX_BORROW_USDC;
  const pools = opts.pools ?? BLEND_TESTNET_POOLS;

  const results: BlendPoolLiquidity[] = [];
  for (const pool of pools) {
    const cfg = await stellar.readContract<{ oracle: string; status: number }>(
      pool.id,
      "get_config",
    );
    const xlmRes = await stellar.readContract<{
      config: { c_factor: number; enabled: boolean };
    }>(pool.id, "get_reserve", scAddress(TESTNET_XLM_SAC));
    const usdcRes = await stellar.readContract<{
      config: { l_factor: number; max_util: number; enabled: boolean };
      data: { b_rate: bigint; b_supply: bigint; d_rate: bigint; d_supply: bigint };
    }>(pool.id, "get_reserve", scAddress(usdcSac));
    const poolUsdcBal = await stellar.tokenBalance(usdcSac, pool.id);

    if (!xlmRes.config.enabled || !usdcRes.config.enabled) {
      continue;
    }

    const totalSupply = (usdcRes.data.b_supply * usdcRes.data.b_rate) / RATE_SCALAR;
    const totalLiab = (usdcRes.data.d_supply * usdcRes.data.d_rate) / RATE_SCALAR;
    // Leave a 2% utilization buffer below max_util so interest accrual does not hit the ceiling.
    const safeMaxUtil = BigInt(Math.max(0, usdcRes.config.max_util - 200_000));
    const utilCap = (totalSupply * safeMaxUtil) / FACTOR_SCALAR;
    const utilHeadroom = utilCap > totalLiab ? utilCap - totalLiab : 0n;
    const availableUsdc = utilHeadroom < poolUsdcBal ? utilHeadroom : poolUsdcBal;

    const oracleId = parseContractId(cfg.oracle);
    const xlmPrice = await stellar.readContract<{ price: bigint }>(
      oracleId,
      "lastprice",
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), scAddress(TESTNET_XLM_SAC)]),
    );
    const usdcPrice = await stellar.readContract<{ price: bigint }>(
      oracleId,
      "lastprice",
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), scAddress(usdcSac)]),
    );

    const maxBorrowAt1x =
      (collateralXlm *
        xlmPrice.price *
        BigInt(xlmRes.config.c_factor) *
        BigInt(usdcRes.config.l_factor)) /
      (usdcPrice.price * FACTOR_SCALAR * FACTOR_SCALAR);
    const conservativeBorrow = (maxBorrowAt1x * 60n) / 100n;
    const safeBorrowPerAccount =
      conservativeBorrow < maxBorrowUsdc ? conservativeBorrow : maxBorrowUsdc;

    results.push({
      name: pool.name,
      id: pool.id,
      poolUsdcBalance: poolUsdcBal,
      availableUsdc: parseTokenAmount(availableUsdc),
      safeBorrowPerAccount: parseTokenAmount(safeBorrowPerAccount),
    });
  }
  return results;
}

export interface BlendBorrowOptions {
  readonly poolId: ContractId;
  readonly usdcSac: ContractId;
  readonly collateralXlm: TokenAmount;
  readonly borrowUsdc: TokenAmount;
}

export async function borrowUsdcFromBlend(
  stellar: StellarClient,
  borrower: Signer,
  opts: BlendBorrowOptions,
): Promise<TxSubmissionResult> {
  const requests = xdr.ScVal.scvVec([
    scStruct({
      request_type: scU32(BLEND_REQUEST_SUPPLY_COLLATERAL),
      address: scAddress(TESTNET_XLM_SAC),
      amount: scI128(opts.collateralXlm),
    }),
    scStruct({
      request_type: scU32(BLEND_REQUEST_BORROW),
      address: scAddress(opts.usdcSac),
      amount: scI128(opts.borrowUsdc),
    }),
  ]);

  return stellar.submitOperation(
    borrower,
    new Contract(opts.poolId).call(
      "submit",
      scAddress(borrower.address),
      scAddress(borrower.address),
      scAddress(borrower.address),
      requests,
    ),
  );
}

export interface FundDemoAccountResult {
  readonly poolId: ContractId;
  readonly poolName: string;
  readonly collateralXlm: TokenAmount;
  readonly borrowedUsdc: TokenAmount;
  readonly trustlineTx: TxSubmissionResult;
  readonly borrowTx: TxSubmissionResult;
}

export async function fundDemoAccountWithBlend(
  stellar: StellarClient,
  signer: Signer,
  usdcSac: ContractId,
  opts: { readonly targetUsdc?: TokenAmount; readonly collateralXlm?: TokenAmount } = {},
): Promise<FundDemoAccountResult> {
  const collateralXlm = opts.collateralXlm ?? DEMO_COLLATERAL_XLM;
  const targetUsdc = opts.targetUsdc ?? DEMO_BORROW_USDC;

  await fundFriendbot(signer.address);
  const trustlineTx = await stellar.ensureTrustline(signer, TESTNET_USDC_ASSET);
  if (trustlineTx.status !== "SUCCESS") {
    throw new Error(`USDC trustline failed for ${signer.address}: ${trustlineTx.error ?? trustlineTx.txHash}`);
  }

  const pools = await inspectBlendPools(stellar, usdcSac, {
    collateralXlm,
    maxBorrowUsdc: targetUsdc,
  });
  const selected = pools.find(
    (p) => p.availableUsdc >= targetUsdc && p.safeBorrowPerAccount >= targetUsdc,
  ) ?? pools.find((p) => p.availableUsdc > 0n && p.safeBorrowPerAccount > 0n);

  if (!selected) {
    throw new Error("No Blend testnet pool has available USDC liquidity for demo funding");
  }

  const maxAllowed =
    selected.availableUsdc < selected.safeBorrowPerAccount
      ? selected.availableUsdc
      : selected.safeBorrowPerAccount;
  const borrowUsdc = targetUsdc < maxAllowed ? targetUsdc : maxAllowed;

  const borrowTx = await borrowUsdcFromBlend(stellar, signer, {
    poolId: selected.id,
    usdcSac,
    collateralXlm,
    borrowUsdc,
  });
  if (borrowTx.status !== "SUCCESS") {
    throw new Error(
      `Blend borrow from ${selected.name} failed for ${signer.address}: ${borrowTx.error ?? borrowTx.txHash}`,
    );
  }

  return {
    poolId: selected.id,
    poolName: selected.name,
    collateralXlm,
    borrowedUsdc: borrowUsdc,
    trustlineTx,
    borrowTx,
  };
}
