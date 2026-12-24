import { StrategyPicker } from "@/components/strategy-picker";
import { useEffect, useState } from "react";
import { InfoIcon, ShieldPlusIcon, SparklesIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { draftMandateApi, type LimitsPayload } from "@/lib/api";
import {
  parseUsdcInputToTokenAmount,
  shortAddress,
  type ConsoleMeta,
  type DraftResponseView,
  type StrategyOption,
  type TokenAmount,
} from "@/lib/wire";

interface MandateSetupCardProps {
  readonly meta: ConsoleMeta | null;
  readonly hasOwner: boolean;
  readonly busy: boolean;
  readonly options: readonly StrategyOption[];
  readonly onDeploy: (limits: LimitsPayload, depositStroops: string | null, strategyKind: string) => Promise<void>;
}

interface FormValues {
  depositUsdc: string;
  maxOrderUsdc: string;
  maxPositionUsdc: string;
  maxLeverageX: string;
  expiryLedgers: string;
  heartbeatLedgers: string;
  unwindBountyUsdc: string;
  maxDailyLossUsdc: string;
  maxDrawdownPct: string;
}

const DEFAULT_FORM: FormValues = {
  depositUsdc: "20",
  maxOrderUsdc: "10",
  maxPositionUsdc: "20",
  maxLeverageX: "5",
  expiryLedgers: "17280",
  heartbeatLedgers: "12",
  unwindBountyUsdc: "0.1",
  maxDailyLossUsdc: "0.5",
  maxDrawdownPct: "2.5",
};

// A loan-sized collateral swing would trip the trading loss limits before the hedge trigger.
const STRATEGY_FORM: Readonly<Record<string, Partial<FormValues>>> = {
  hedge: { maxOrderUsdc: "100", maxPositionUsdc: "100", maxDailyLossUsdc: "25", maxDrawdownPct: "25" },
};

function retargetDefaults(values: FormValues, from: string, to: string): FormValues {
  const before: FormValues = { ...DEFAULT_FORM, ...STRATEGY_FORM[from] };
  const after: FormValues = { ...DEFAULT_FORM, ...STRATEGY_FORM[to] };
  const next = { ...values };
  for (const key of Object.keys(after) as (keyof FormValues)[]) {
    if (values[key] === before[key]) next[key] = after[key];
  }
  return next;
}

type FormErrors = Partial<Record<keyof FormValues, string>>;

function validateForm(values: FormValues): {
  errors: FormErrors;
  limits?: LimitsPayload;
  depositStroops?: string | null;
} {
  const errors: FormErrors = {};

  const parseUsdcField = (key: keyof FormValues, allowZero = false): bigint | null => {
    try {
      const amt = parseUsdcInputToTokenAmount(values[key]);
      if (!allowZero && amt <= 0n) {
        errors[key] = "Must be greater than 0";
        return null;
      }
      return amt;
    } catch {
      errors[key] = "Enter a valid USDC amount";
      return null;
    }
  };

  const deposit = parseUsdcField("depositUsdc", true);
  const maxOrder = parseUsdcField("maxOrderUsdc");
  const maxPosition = parseUsdcField("maxPositionUsdc");
  const bounty = parseUsdcField("unwindBountyUsdc", true);
  const dailyLoss = parseUsdcField("maxDailyLossUsdc");

  const levNum = Number(values.maxLeverageX);
  if (!Number.isFinite(levNum) || levNum <= 0 || levNum > 50) {
    errors.maxLeverageX = "Enter 1x to 50x";
  }

  const expiryNum = Number.parseInt(values.expiryLedgers, 10);
  if (!Number.isSafeInteger(expiryNum) || expiryNum < 20) {
    errors.expiryLedgers = "At least 20 ledgers";
  }

  const hbNum = Number.parseInt(values.heartbeatLedgers, 10);
  if (!Number.isSafeInteger(hbNum) || hbNum < 3) {
    errors.heartbeatLedgers = "At least 3 ledgers";
  }

  const ddNum = Number(values.maxDrawdownPct);
  if (!Number.isFinite(ddNum) || ddNum <= 0 || ddNum > 100) {
    errors.maxDrawdownPct = "Enter 0.1% to 100%";
  }

  if (maxOrder !== null && maxPosition !== null && maxOrder > maxPosition) {
    errors.maxOrderUsdc = "Cannot exceed max position";
  }

  if (Object.keys(errors).length > 0 || maxOrder === null || maxPosition === null || bounty === null || dailyLoss === null) {
    return { errors };
  }

  return {
    errors,
    limits: {
      maxOrderNotional: maxOrder.toString(),
      maxPositionNotional: maxPosition.toString(),
      maxLeverageBps: Math.round(levNum * 10_000),
      expiresInLedgers: expiryNum,
      heartbeatLedgers: hbNum,
      unwindBounty: bounty.toString(),
      maxDailyLoss: dailyLoss.toString(),
      maxDrawdownBps: Math.round(ddNum * 100),
    },
    depositStroops: deposit && deposit > 0n ? deposit.toString() : null,
  };
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  strategyKind: "Strategy",
  deposit: "Initial Deposit",
  maxOrderNotional: "Max Order",
  maxPositionNotional: "Max Position",
  maxLeverageBps: "Max Leverage",
  expiresInLedgers: "Expiry",
  heartbeatLedgers: "Heartbeat",
  unwindBounty: "Unwind Bounty",
  maxDailyLoss: "Max Daily Loss",
  maxDrawdownBps: "Max Drawdown",
  includeLending: "Blend Pools",
  includeRefinancer: "Portage Refinancer",
};

const ALL_DRAFT_FIELDS = Object.keys(FIELD_LABELS);

function stroopsToInputString(amount: TokenAmount): string {
  const whole = amount / 10_000_000n;
  const frac = (amount % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function MandateSetupCard({
  meta,
  hasOwner,
  busy,
  options,
  onDeploy,
}: MandateSetupCardProps) {
  const [strategyKind, setStrategyKind] = useState("trend");
  const selected = options.find(option => option.id === strategyKind);
  const [values, setValues] = useState<FormValues>(DEFAULT_FORM);
  const [errors, setErrors] = useState<FormErrors>({});
  const isLive = meta?.runMode === "live";
  const [includeLending, setIncludeLending] = useState(isLive);
  const [includeRefinancer, setIncludeRefinancer] = useState(isLive);

  const [draftPrompt, setDraftPrompt] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [lastDraft, setLastDraft] = useState<DraftResponseView | null>(null);

  const aiEnabled = Boolean(meta?.ai?.enabled);

  useEffect(() => {
    if (meta) {
      const live = meta.runMode === "live";
      setIncludeLending(live);
      setIncludeRefinancer(live);
    }
  }, [meta?.runMode]);

  const handleDraft = async () => {
    const trimmed = draftPrompt.trim();
    if (!trimmed) {
      setDraftError("Describe the Mandate limits you want to draft.");
      return;
    }
    setDrafting(true);
    setDraftError(null);
    try {
      const draft = await draftMandateApi(trimmed);
      setStrategyKind(draft.strategyKind);
      setValues({
        depositUsdc: stroopsToInputString(draft.deposit),
        maxOrderUsdc: stroopsToInputString(draft.limits.maxOrderNotional),
        maxPositionUsdc: stroopsToInputString(draft.limits.maxPositionNotional),
        maxLeverageX: String(Number((draft.limits.maxLeverageBps / 10_000).toFixed(2))),
        expiryLedgers: String(draft.limits.expiresInLedgers),
        heartbeatLedgers: String(draft.limits.heartbeatLedgers),
        unwindBountyUsdc: stroopsToInputString(draft.limits.unwindBounty),
        maxDailyLossUsdc: stroopsToInputString(draft.limits.maxDailyLoss),
        maxDrawdownPct: String(Number((draft.limits.maxDrawdownBps / 100).toFixed(2))),
      });
      if (draft.limits.includeLending !== undefined) {
        setIncludeLending(draft.limits.includeLending);
      }
      if (draft.limits.includeRefinancer !== undefined) {
        setIncludeRefinancer(
          (draft.limits.includeLending ?? includeLending) && draft.limits.includeRefinancer,
        );
      }
      setErrors({});
      setLastDraft(draft);
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : String(err));
    } finally {
      setDrafting(false);
    }
  };

  const update = (key: keyof FormValues, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) {
      setErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const handleSubmit = async (includeDeposit: boolean) => {
    const result = validateForm(values);
    setErrors(result.errors);
    if (!result.limits) return;
    const limitsWithVenues: LimitsPayload = {
      ...result.limits,
      includeLending,
      includeRefinancer: includeLending && includeRefinancer,
    };
    await onDeploy(
      limitsWithVenues,
      includeDeposit ? (result.depositStroops ?? null) : null,
      strategyKind,
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Mandate Setup</CardTitle>
        <CardDescription>
          Deploy an on-chain Mandate with hard Soroban limits on {meta?.symbol ?? "XLM-USD"} (
          {meta ? shortAddress(meta.market) : "loading market"}).
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <FieldGroup>
          <Field data-disabled={!aiEnabled || busy || drafting} data-invalid={Boolean(draftError)}>
            <FieldLabel htmlFor="mandate-describe">Describe your Mandate</FieldLabel>
            {aiEnabled ? (
              <InputGroup>
                <InputGroupTextarea
                  id="mandate-describe"
                  rows={2}
                  maxLength={2000}
                  aria-invalid={Boolean(draftError)}
                  disabled={busy || drafting}
                  placeholder="Example: Protect my XLM loan with 35 USDC deposit, 60 USDC max order, 3x leverage, and 10% max drawdown."
                  value={draftPrompt}
                  onChange={(e) => {
                    setDraftPrompt(e.target.value);
                    if (draftError) setDraftError(null);
                  }}
                />
                <InputGroupAddon align="block-end" className="justify-between border-t border-border">
                  <InputGroupText className="text-xs">
                    {meta?.ai.provider} · {meta?.ai.model}
                  </InputGroupText>
                  <InputGroupButton
                    variant="secondary"
                    size="sm"
                    disabled={busy || drafting || draftPrompt.trim().length === 0}
                    onClick={() => void handleDraft()}
                  >
                    {drafting ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <SparklesIcon data-icon="inline-start" />
                    )}
                    Draft
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            ) : (
              <FieldDescription>
                AI drafting is off. Set <code className="font-mono text-xs">REDLINE_AI_PROVIDER</code> to enable it.
              </FieldDescription>
            )}
            {draftError && <FieldError>{draftError}</FieldError>}
          </Field>

          {lastDraft && (
            <Alert>
              <InfoIcon />
              <AlertTitle>Draft Applied — Review Before Signing</AlertTitle>
              <AlertDescription className="flex flex-col gap-1">
                <span>
                  From your request:{" "}
                  {ALL_DRAFT_FIELDS.filter((f) => !lastDraft.defaulted.includes(f))
                    .map((f) => FIELD_LABELS[f] ?? f)
                    .join(", ") || "none"}
                  .
                </span>
                {lastDraft.defaulted.length > 0 && (
                  <span>
                    Defaulted:{" "}
                    {lastDraft.defaulted.map((f) => FIELD_LABELS[f] ?? f).join(", ")}.
                  </span>
                )}
                {lastDraft.notes.length > 0 && (
                  <span>Notes: {lastDraft.notes.join(" ")}</span>
                )}
                <span>
                  Nothing has been deployed. Check every limit below before clicking Deploy and signing.
                </span>
              </AlertDescription>
            </Alert>
          )}
        </FieldGroup>

        <Separator />

        <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field className="col-span-full" data-disabled={busy}>
            <FieldLabel htmlFor="mandate-strategy">Strategy</FieldLabel>
            <StrategyPicker
              id="mandate-strategy"
              label="Strategy"
              options={options}
              value={strategyKind}
              onChange={(next) => {
                setValues((prev) => retargetDefaults(prev, strategyKind, next));
                setStrategyKind(next);
              }}
              disabled={busy}
            />
            <FieldDescription>{selected?.description}</FieldDescription>
          </Field>
          <Field data-invalid={Boolean(errors.depositUsdc)}>
            <FieldLabel htmlFor="mandate-deposit">Initial Deposit</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mandate-deposit"
                aria-invalid={Boolean(errors.depositUsdc)}
                value={values.depositUsdc}
                onChange={(e) => update("depositUsdc", e.target.value)}
                inputMode="decimal"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>USDC</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>Funded into Mandate after deploy.</FieldDescription>
            {errors.depositUsdc && <FieldError>{errors.depositUsdc}</FieldError>}
          </Field>

          <Field data-invalid={Boolean(errors.maxOrderUsdc)}>
            <FieldLabel htmlFor="mandate-max-order">Max Order Notional</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mandate-max-order"
                aria-invalid={Boolean(errors.maxOrderUsdc)}
                value={values.maxOrderUsdc}
                onChange={(e) => update("maxOrderUsdc", e.target.value)}
                inputMode="decimal"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>USDC</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>Enforced on-chain per open order.</FieldDescription>
            {errors.maxOrderUsdc && <FieldError>{errors.maxOrderUsdc}</FieldError>}
          </Field>

          <Field data-invalid={Boolean(errors.maxPositionUsdc)}>
            <FieldLabel htmlFor="mandate-max-position">Max Position Notional</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mandate-max-position"
                aria-invalid={Boolean(errors.maxPositionUsdc)}
                value={values.maxPositionUsdc}
                onChange={(e) => update("maxPositionUsdc", e.target.value)}
                inputMode="decimal"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>USDC</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>Post-fill exposure cap per side.</FieldDescription>
            {errors.maxPositionUsdc && <FieldError>{errors.maxPositionUsdc}</FieldError>}
          </Field>

          <Field data-invalid={Boolean(errors.maxLeverageX)}>
            <FieldLabel htmlFor="mandate-leverage">Max Leverage</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mandate-leverage"
                aria-invalid={Boolean(errors.maxLeverageX)}
                value={values.maxLeverageX}
                onChange={(e) => update("maxLeverageX", e.target.value)}
                inputMode="decimal"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>x</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>5x = 50,000 bps on-chain.</FieldDescription>
            {errors.maxLeverageX && <FieldError>{errors.maxLeverageX}</FieldError>}
          </Field>

          <Field data-invalid={Boolean(errors.heartbeatLedgers)}>
            <FieldLabel htmlFor="mandate-heartbeat">Heartbeat Window</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mandate-heartbeat"
                aria-invalid={Boolean(errors.heartbeatLedgers)}
                value={values.heartbeatLedgers}
                onChange={(e) => update("heartbeatLedgers", e.target.value)}
                inputMode="numeric"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>ledgers</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>12 ledgers is ~60 seconds.</FieldDescription>
            {errors.heartbeatLedgers && <FieldError>{errors.heartbeatLedgers}</FieldError>}
          </Field>

          <Field data-invalid={Boolean(errors.expiryLedgers)}>
            <FieldLabel htmlFor="mandate-expiry">Expiry Horizon</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mandate-expiry"
                aria-invalid={Boolean(errors.expiryLedgers)}
                value={values.expiryLedgers}
                onChange={(e) => update("expiryLedgers", e.target.value)}
                inputMode="numeric"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>ledgers</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>17,280 ledgers is ~1 day.</FieldDescription>
            {errors.expiryLedgers && <FieldError>{errors.expiryLedgers}</FieldError>}
          </Field>

          <Field data-invalid={Boolean(errors.unwindBountyUsdc)}>
            <FieldLabel htmlFor="mandate-bounty">Unwind Bounty</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mandate-bounty"
                aria-invalid={Boolean(errors.unwindBountyUsdc)}
                value={values.unwindBountyUsdc}
                onChange={(e) => update("unwindBountyUsdc", e.target.value)}
                inputMode="decimal"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>USDC</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>Paid to any stranger who unwinds.</FieldDescription>
            {errors.unwindBountyUsdc && <FieldError>{errors.unwindBountyUsdc}</FieldError>}
          </Field>

          <Field data-invalid={Boolean(errors.maxDailyLossUsdc)}>
            <FieldLabel htmlFor="mandate-daily-loss">Max Daily Loss</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mandate-daily-loss"
                aria-invalid={Boolean(errors.maxDailyLossUsdc)}
                value={values.maxDailyLossUsdc}
                onChange={(e) => update("maxDailyLossUsdc", e.target.value)}
                inputMode="decimal"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>USDC</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>Off-chain risk trip to ReduceOnly.</FieldDescription>
            {errors.maxDailyLossUsdc && <FieldError>{errors.maxDailyLossUsdc}</FieldError>}
          </Field>

          <Field data-invalid={Boolean(errors.maxDrawdownPct)}>
            <FieldLabel htmlFor="mandate-drawdown">Max Drawdown</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mandate-drawdown"
                aria-invalid={Boolean(errors.maxDrawdownPct)}
                value={values.maxDrawdownPct}
                onChange={(e) => update("maxDrawdownPct", e.target.value)}
                inputMode="decimal"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>%</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>Peak-to-trough trip from arm equity.</FieldDescription>
            {errors.maxDrawdownPct && <FieldError>{errors.maxDrawdownPct}</FieldError>}
          </Field>

          <FieldSet className="col-span-full">
            <FieldLegend variant="label">Lending &amp; Refinance Venues</FieldLegend>
            <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field orientation="horizontal" data-disabled={busy}>
                <FieldContent>
                  <FieldLabel htmlFor="mandate-lending">Allow Blend Pools (V2 &amp; V2.1)</FieldLabel>
                  <FieldDescription>
                    Enables idle USDC yield and Mandate-owned XLM/USDC loans.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="mandate-lending"
                  checked={includeLending}
                  disabled={busy}
                  onCheckedChange={(checked) => {
                    setIncludeLending(checked);
                    if (!checked) setIncludeRefinancer(false);
                  }}
                />
              </Field>
              <Field orientation="horizontal" data-disabled={busy || !includeLending}>
                <FieldContent>
                  <FieldLabel htmlFor="mandate-refinancer">Allow Portage Refinancer</FieldLabel>
                  <FieldDescription>
                    Enables single-tx flash-loan migration from Blend V2 to V2.1.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="mandate-refinancer"
                  checked={includeLending && includeRefinancer}
                  disabled={busy || !includeLending}
                  onCheckedChange={setIncludeRefinancer}
                />
              </Field>
            </FieldGroup>
          </FieldSet>
        </FieldGroup>
      </CardContent>
      <CardFooter className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          Mandates start in Stopped mode. Venue locked to Zenex {meta?.symbol ?? "XLM-USD"}.
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!hasOwner || busy || !selected}
            onClick={() => void handleSubmit(false)}
          >
            Deploy Mandate Only
          </Button>
          <Button
            type="button"
            disabled={!hasOwner || busy || !selected}
            onClick={() => void handleSubmit(true)}
          >
            {busy ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <ShieldPlusIcon data-icon="inline-start" />
            )}
            Deploy &amp; Deposit Mandate
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}
