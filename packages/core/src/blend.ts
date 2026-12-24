// Blend testnet pool helpers and reserve/APR readers; APR and reserve math adapted from Portage (MIT).
import { Asset, Contract, Keypair, xdr } from "@stellar/stellar-sdk";
import {
  parseContractId,
  parsePrice18,
  parseTokenAmount,
  type AccountId,
  type ContractId,
  type IdleSupply,
  type LoanSnapshot,
  type Price18,
  type TokenAmount,
  type UnixSeconds,
} from "./domain.js";
import type { MandateClient } from "./mandate.js";
import { PRICE_SCALE } from "./prices/decimal.js";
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

export const BLEND_V2_POOL: ContractId = BLEND_TESTNET_POOLS[0]!.id;
export const BLEND_V2_1_POOL: ContractId = BLEND_TESTNET_POOLS[1]!.id;
export const PORTAGE_TESTNET_RECEIVER: ContractId = parseContractId(
  "CA7YTCXKAXSJKL6LZFNH3R35EONDH2PO2PJXYCP42OIQM2YSZ52MII6E",
);
export const BLEND_TESTNET_ORACLE: ContractId = parseContractId(
  "CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI",
);

export const BLEND_REQUEST_SUPPLY = 0;
export const BLEND_REQUEST_WITHDRAW = 1;
export const BLEND_REQUEST_SUPPLY_COLLATERAL = 2;
export const BLEND_REQUEST_WITHDRAW_COLLATERAL = 3;
export const BLEND_REQUEST_BORROW = 4;
export const BLEND_REQUEST_REPAY = 5;

const RATE_SCALAR = 1_000_000_000_000n; // 1e12
const FACTOR_SCALAR = 10_000_000n; // 1e7

export interface BlendReserveConfig {
  readonly index: number;
  readonly enabled: boolean;
  readonly c_factor: number;
  readonly l_factor: number;
  readonly util: number;
  readonly max_util?: number;
  readonly r_base: number;
  readonly r_one: number;
  readonly r_two: number;
  readonly r_three: number;
}

export interface BlendReserveData {
  readonly b_rate: bigint;
  readonly d_rate: bigint;
  readonly b_supply: bigint;
  readonly d_supply: bigint;
  readonly ir_mod: bigint;
}

export interface BlendReserve {
  readonly asset: ContractId;
  readonly scalar: bigint;
  readonly config: BlendReserveConfig;
  readonly data: BlendReserveData;
}

export interface BlendPoolConfig {
  readonly oracle: ContractId;
  readonly status: number;
  readonly backstopRate: bigint;
}

export interface BlendPoolPositions {
  readonly supply: Readonly<Record<number, bigint>>;
  readonly collateral: Readonly<Record<number, bigint>>;
  readonly liabilities: Readonly<Record<number, bigint>>;
}

function ceilDiv(n: bigint, d: bigint): bigint {
  return (n + d - 1n) / d;
}

export function blendUtilization(reserve: Pick<BlendReserve, "data">): bigint {
  const supply = (reserve.data.b_supply * reserve.data.b_rate) / RATE_SCALAR;
  const borrowed = ceilDiv(reserve.data.d_supply * reserve.data.d_rate, RATE_SCALAR);
  if (borrowed === 0n) return 0n;
  if (borrowed >= supply) return FACTOR_SCALAR;
  return ceilDiv(borrowed * FACTOR_SCALAR, supply);
}

// Borrow APR at 7dp (e.g. 500_000n = 5.00% APR), adapted from Portage (MIT).
export function blendBorrowApr(reserve: Pick<BlendReserve, "config" | "data">): bigint {
  const { config, data } = reserve;
  const use = blendUtilization(reserve);
  const target = BigInt(config.util);
  const kink = 9_500_000n;
  const slope = (value: bigint, span: bigint, rate: number) =>
    ceilDiv(ceilDiv(value * FACTOR_SCALAR, span) * BigInt(rate), FACTOR_SCALAR);
  const adjust = (rate: bigint) => ceilDiv(rate * data.ir_mod, FACTOR_SCALAR);
  const base = BigInt(config.r_base);
  if (use <= target) return adjust(base + slope(use, target, config.r_one));
  const middle = base + BigInt(config.r_one);
  if (use <= kink) return adjust(middle + slope(use - target, kink - target, config.r_two));
  return adjust(middle + BigInt(config.r_two)) + slope(use - kink, FACTOR_SCALAR - kink, config.r_three);
}

// Supply APR at 7dp (e.g. 200_000n = 2.00% APR).
export function blendSupplyApr(
  reserve: Pick<BlendReserve, "config" | "data">,
  backstopRate: bigint = 1_000_000n,
): bigint {
  const borrowApr = blendBorrowApr(reserve);
  const use = blendUtilization(reserve);
  return (borrowApr * use * (FACTOR_SCALAR - backstopRate)) / (FACTOR_SCALAR * FACTOR_SCALAR);
}

export function blendPoolName(poolId: ContractId): string {
  return BLEND_TESTNET_POOLS.find((p) => p.id === poolId)?.name ?? `${poolId.slice(0, 6)}…${poolId.slice(-4)}`;
}

export async function readBlendPoolConfig(
  stellar: StellarClient,
  poolId: ContractId,
): Promise<BlendPoolConfig> {
  const raw = await stellar.readContract<{ oracle: string; status: number; bstop_rate?: number | bigint }>(
    poolId,
    "get_config",
  );
  return {
    oracle: parseContractId(raw.oracle),
    status: Number(raw.status),
    backstopRate: BigInt(raw.bstop_rate ?? 1_000_000),
  };
}

export async function readBlendReserve(
  stellar: StellarClient,
  poolId: ContractId,
  assetId: ContractId,
): Promise<BlendReserve> {
  const raw = await stellar.readContract<{
    asset: string;
    scalar: bigint;
    config: BlendReserveConfig;
    data: BlendReserveData;
  }>(poolId, "get_reserve", scAddress(assetId));
  return {
    asset: parseContractId(raw.asset),
    scalar: BigInt(raw.scalar),
    config: {
      index: Number(raw.config.index),
      enabled: Boolean(raw.config.enabled),
      c_factor: Number(raw.config.c_factor),
      l_factor: Number(raw.config.l_factor),
      util: Number(raw.config.util),
      ...(raw.config.max_util !== undefined ? { max_util: Number(raw.config.max_util) } : {}),
      r_base: Number(raw.config.r_base),
      r_one: Number(raw.config.r_one),
      r_two: Number(raw.config.r_two),
      r_three: Number(raw.config.r_three),
    },
    data: {
      b_rate: BigInt(raw.data.b_rate),
      d_rate: BigInt(raw.data.d_rate),
      b_supply: BigInt(raw.data.b_supply),
      d_supply: BigInt(raw.data.d_supply),
      ir_mod: BigInt(raw.data.ir_mod),
    },
  };
}

export async function readBlendPositions(
  stellar: StellarClient,
  poolId: ContractId,
  holder: ContractId | AccountId,
): Promise<BlendPoolPositions> {
  const raw = await stellar.readContract<{
    supply?: Record<string, bigint>;
    collateral?: Record<string, bigint>;
    liabilities?: Record<string, bigint>;
  }>(poolId, "get_positions", scAddress(holder));
  const normalize = (m?: Record<string, bigint>): Record<number, bigint> => {
    const out: Record<number, bigint> = {};
    if (!m) return out;
    for (const [k, v] of Object.entries(m)) {
      const val = BigInt(v);
      if (val > 0n) out[Number(k)] = val;
    }
    return out;
  };
  return {
    supply: normalize(raw.supply),
    collateral: normalize(raw.collateral),
    liabilities: normalize(raw.liabilities),
  };
}

export async function readBlendOraclePrice18(
  stellar: StellarClient,
  oracleId: ContractId,
  assetId: ContractId,
): Promise<Price18> {
  const [decimalsRaw, quote] = await Promise.all([
    stellar.readContract<number | bigint>(oracleId, "decimals"),
    stellar.readContract<{ price: bigint } | null>(
      oracleId,
      "lastprice",
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), scAddress(assetId)]),
    ),
  ]);
  if (!quote || quote.price <= 0n) {
    throw new Error(`Blend oracle ${oracleId} has no price for ${assetId}`);
  }
  const decimals = Number(decimalsRaw);
  const price = BigInt(quote.price);
  if (decimals === 18) return parsePrice18(price);
  if (decimals < 18) {
    return parsePrice18(price * 10n ** BigInt(18 - decimals));
  }
  return parsePrice18(price / 10n ** BigInt(decimals - 18));
}

export async function readMandateLoanSnapshot(
  stellar: StellarClient,
  mandateClient: MandateClient,
  usdcSac: ContractId,
  observedAt: UnixSeconds,
): Promise<LoanSnapshot | null> {
  const view = await mandateClient.loan();
  if (!view) return null;
  const [collatRes, debtRes] = await Promise.all([
    readBlendReserve(stellar, view.pool, view.collateral),
    readBlendReserve(stellar, view.pool, usdcSac),
  ]);
  return {
    pool: view.pool,
    collateral: view.collateral,
    collateralAmount: view.collateralAmount,
    debt: view.debtAmount,
    cFactor: collatRes.config.c_factor,
    lFactor: debtRes.config.l_factor,
    observedAt,
  };
}

export async function readMandateIdleSupplies(
  mandateClient: MandateClient,
  lendingPools: readonly ContractId[],
): Promise<IdleSupply[]> {
  if (lendingPools.length === 0) return [];
  const amounts = await Promise.all(
    lendingPools.map(async (pool) => ({
      pool,
      amount: await mandateClient.idleSupplied(pool),
    })),
  );
  return amounts.filter((entry) => entry.amount > 0n);
}

export type WalletBlendLoan =
  | { readonly kind: "adoptable"; readonly loan: LoanSnapshot }
  | { readonly kind: "unsupported"; readonly pool: ContractId; readonly reason: string };

export function blendAvailableLiquidity(
  reserve: Pick<BlendReserve, "config" | "data">,
  poolTokenBalance: TokenAmount,
): TokenAmount {
  const totalSupply = (reserve.data.b_supply * reserve.data.b_rate) / RATE_SCALAR;
  const totalLiab = ceilDiv(reserve.data.d_supply * reserve.data.d_rate, RATE_SCALAR);
  const maxUtil = reserve.config.max_util ?? Number(FACTOR_SCALAR);
  // Leave a 2% utilization buffer below max_util so interest accrual does not hit the ceiling.
  const safeMaxUtil = BigInt(Math.max(0, maxUtil - 200_000));
  const utilCap = (totalSupply * safeMaxUtil) / FACTOR_SCALAR;
  const utilHeadroom = utilCap > totalLiab ? utilCap - totalLiab : 0n;
  const available = utilHeadroom < poolTokenBalance ? utilHeadroom : poolTokenBalance;
  return parseTokenAmount(available);
}

export function classifyWalletBlendPosition(input: {
  readonly pool: ContractId;
  readonly positions: BlendPoolPositions;
  readonly reserveList: readonly ContractId[];
  readonly usdc: ContractId;
  readonly reservesByAsset: ReadonlyMap<ContractId, BlendReserve>;
  readonly observedAt: UnixSeconds;
}): WalletBlendLoan | null {
  const { pool, positions, reserveList, usdc, reservesByAsset, observedAt } = input;
  const collatEntries = Object.entries(positions.collateral)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([, v]) => v > 0n);
  const liabEntries = Object.entries(positions.liabilities)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([, v]) => v > 0n);

  if (collatEntries.length === 0 && liabEntries.length === 0) {
    return null;
  }
  if (liabEntries.length === 0) {
    return { kind: "unsupported", pool, reason: "Collateral position has no active debt" };
  }
  if (liabEntries.length > 1) {
    return { kind: "unsupported", pool, reason: "Loans with multiple debt assets cannot be adopted" };
  }
  const [debtIdx, debtShares] = liabEntries[0]!;
  const debtAsset = reserveList[debtIdx];
  if (!debtAsset || debtAsset !== usdc) {
    return { kind: "unsupported", pool, reason: "Only USDC-denominated debt can be adopted" };
  }
  if (collatEntries.length === 0) {
    return { kind: "unsupported", pool, reason: "Debt position has no collateral" };
  }
  if (collatEntries.length > 1) {
    return { kind: "unsupported", pool, reason: "Loans with multiple collateral assets cannot be adopted" };
  }
  const [collatIdx, collatShares] = collatEntries[0]!;
  const collatAsset = reserveList[collatIdx];
  if (!collatAsset || collatAsset === usdc) {
    return { kind: "unsupported", pool, reason: "Collateral must be a non-USDC asset" };
  }

  const debtReserve = reservesByAsset.get(debtAsset);
  const collatReserve = reservesByAsset.get(collatAsset);
  if (!debtReserve || !collatReserve) {
    return { kind: "unsupported", pool, reason: "Pool reserve metadata is unavailable" };
  }

  const collateralAmount = parseTokenAmount(
    (collatShares * collatReserve.data.b_rate) / RATE_SCALAR,
  );
  const debt = parseTokenAmount(ceilDiv(debtShares * debtReserve.data.d_rate, RATE_SCALAR));
  if (collateralAmount <= 0n || debt <= 0n) {
    return { kind: "unsupported", pool, reason: "Position balance rounds to zero" };
  }

  return {
    kind: "adoptable",
    loan: {
      pool,
      collateral: collatAsset,
      collateralAmount,
      debt,
      cFactor: collatReserve.config.c_factor,
      lFactor: debtReserve.config.l_factor,
      observedAt,
    },
  };
}

export async function readWalletLoans(
  stellar: StellarClient,
  wallet: AccountId,
  usdc: ContractId,
  opts: {
    readonly pools?: readonly { readonly name: string; readonly id: ContractId }[];
    readonly observedAt?: UnixSeconds;
  } = {},
): Promise<WalletBlendLoan[]> {
  const pools = opts.pools ?? BLEND_TESTNET_POOLS;
  const observedAt =
    opts.observedAt ?? ((Math.floor(Date.now() / 1000) as unknown) as UnixSeconds);

  const results: WalletBlendLoan[] = [];
  for (const pool of pools) {
    const [positions, rawReserveList] = await Promise.all([
      readBlendPositions(stellar, pool.id, wallet),
      stellar.readContract<string[]>(pool.id, "get_reserve_list"),
    ]);
    const hasCollat = Object.values(positions.collateral).some((v) => v > 0n);
    const hasLiab = Object.values(positions.liabilities).some((v) => v > 0n);
    if (!hasCollat && !hasLiab) continue;

    const reserveList = rawReserveList.map(parseContractId);
    const neededAssets = new Set<ContractId>();
    for (const k of [...Object.keys(positions.collateral), ...Object.keys(positions.liabilities)]) {
      const asset = reserveList[Number(k)];
      if (asset) neededAssets.add(asset);
    }
    const reservesByAsset = new Map<ContractId, BlendReserve>();
    await Promise.all(
      [...neededAssets].map(async (asset) => {
        reservesByAsset.set(asset, await readBlendReserve(stellar, pool.id, asset));
      }),
    );

    const classified = classifyWalletBlendPosition({
      pool: pool.id,
      positions,
      reserveList,
      usdc,
      reservesByAsset,
      observedAt,
    });
    if (classified) {
      results.push(classified);
    }
  }
  return results;
}

export { PRICE_SCALE as BLEND_PRICE_SCALE };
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
