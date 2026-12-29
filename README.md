# Redline

[Watch the demo (3 min)](https://youtu.be/2CV193pI2ug) · [Try it in the browser](https://redline-stellar.vercel.app)

## What it does

Redline is an autonomous perpetual futures Agent for Stellar testnet. The Owner funds a Soroban **Mandate** and chooses one Strategy. The Agent trades with its own key. The Mandate holds the funds and positions.

**Who it is for.** Perps traders who want a bot to trade for them without giving it the power to withdraw their money or raise its own limits.

**On-chain enforcement.** The Mandate restricts the Agent to approved Venues and specific actions. It checks order size, position size per market and side, leverage per open, Mode and expiry. Only the Owner can withdraw, and withdrawals go to the Owner. The Owner can withdraw free cash or change the Limits at any time, including while the Agent trades. The Agent sends a periodic Heartbeat to prove it is running. The contract records the last Heartbeat ledger and checks when the window lapses.

| Mode | Perp trading |
| --- | --- |
| Stopped | Initial state. No opens or reductions. Only the Owner can leave it. |
| Normal | Open and reduce within the Limits. |
| ReduceOnly | Reduce or close existing positions. |
| Paused | No opens or reductions. The Agent requests this Mode for stale prices. |

The Agent can only tighten Mode, from Normal toward ReduceOnly, Paused and Stopped. The Owner can loosen it while the Mandate is active. The Owner's kill switch permanently ends trading and immediately enables Unwind.

**Off-chain risk checks.** The Agent measures daily loss and drawdown from peak equity. Exceeding either limit triggers a request for ReduceOnly, then Stopped once flat. The contract enforces the resulting Mode. It does not calculate losses.

**Unwind.** Anyone can call it after expiry, a kill or a lapse of the Heartbeat window. An open perp also needs a fresh signed price. Unwind recalls idle margin, closes perps, reserves a caller bounty, repays as much debt as possible and returns available funds to the Owner. See [Unwind limits](#unwind-limits) for signer and liquidity requirements.

| Strategy | Rule |
| --- | --- |
| Trend Follower (`trend`) | Go long when the fast moving average pulls ahead of the slow one. |
| Volatility Breakout (`breakout`) | Trade a channel break as short-term volatility rises. |
| Funding Carry (`carry`) | Take the side that receives funding and avoids borrowing costs. |
| SDEX Basis (`basis`) | Trade a gap between the perp mark and SDEX spot. |
| Loan Protection (`hedge`) | Short XLM as Loan health falls below 1.35. Release the Hedge on recovery to 1.50. |

The Agent can supply idle USDC to Blend and recall it in the same transaction that opens a perp. The Owner can open a Blend Loan in the Mandate by borrowing USDC against XLM. Loan Protection can hedge that collateral. **Refinance** moves a Mandate's Loan between pools on request. **Adopt** moves the Owner's wallet Loan into the Mandate through the other pool in one transaction. A Mandate can hold one Loan.

Optional AI drafts Limits for Owner review and signature and explains Decisions. It never trades. With AI off, use the form and template explanations.

## How to run

**[Try it in the browser](https://redline-stellar.vercel.app).** It needs no install, keys or wallet.

1. Press `b` or click **Test a $50 order**. The terminal asks the [deployed Mandate](https://stellar.expert/explorer/testnet/contract/CCUACMP65DNFHROTFPMYMYXBML4RGYV4QPXWOQEQJUM4MQ4SYBKK456Q) on testnet whether it allows that size. The contract answers with error 7 (`OrderTooLarge`). This is a simulated call, so nothing is submitted. **Edit test** tries any other amount.
2. Press `c`, **Crash the market**. The Agent passes its loss brake, sells and locks itself. A fast fall can overshoot the brake.
3. Press `x`, **Silence**. The Agent stops sending Heartbeats, and after a few seconds anyone can close the account. Press `x` again to do that. The money goes back to the Owner, less a small bounty.
4. Open **Strategy** to start your own Agent and see what its Strategy would have done on recent real prices. **Journal** lists everything it did. **Contract** shows the proof on testnet and what the contract cannot do.

The panel at the top always says what is going on and what to do next. A first visit starts a three-step tour, and `t` brings it back. `?` lists the keys and `Ctrl+K` or `Cmd+K` opens every command, including withdrawing and moving the limit. The hosted site runs the paper Agent inside your tab, with simulated fills and a clock that runs 10 times as fast. The chart starts with real XLM/USDC prices from the Stellar DEX. An amber line marks where the practice script takes over. Reloading clears the Agent and its practice money, and keeps the setup choices you typed.

### On your machine

Use Node.js 24 and pnpm 12.16.1 from the repository root. Paper mode fetches a live XLM price over the network and simulates fills. It requires no keys or Rust.

```sh
pnpm i && pnpm demo
```

Open [the terminal](http://localhost:5173) and follow the same steps.

### CLI

```sh
pnpm cli run --mode replay
pnpm cli run --mode shadow --strategy basis --max-ticks 3
pnpm cli status --mandate gate
```

Replay uses bundled data and works offline after installation. Shadow reads mainnet data and records Decisions without signing or sending anything. Status reads testnet. The example uses a historical Mandate in the checked-in deployment. Pass an instance name or contract ID to inspect your own.

On your own testnet deployment, `pnpm cli unwind --mandate default` sends transactions once Unwind is available. It funds a stranger through Friendbot and creates a USDC trustline. Use `--as <identity>` for an existing funded Stellar CLI identity with a trustline. The CLI loads `.local/report-signer.json` even when it can reuse a cached report.

### Tests

```sh
pnpm typecheck
pnpm test
pnpm build
```

For contracts, use stable Rust (tested with 1.100.1) with the `wasm32v1-none` target. Fetching the Zenex release requires Bash, curl, jq and either sha256sum or shasum.

```sh
scripts/fetch-zenex-wasm.sh
cargo test
```

The fetch script checks SHA-256 against [the deployment record](deployments/testnet.json). Without the files in `.wasm-cache/`, the Zenex integration test returns early locally and fails in CI.

### Your own testnet deployment

`pnpm demo:live` can send testnet transactions. The live Agent needs the ed25519 key that signs prices for the deployed verifier. It reads `.local/report-signer.json` or the path in `REDLINE_REPORT_SIGNER_FILE`. The signing key for our deployment is private. To run live with your own signer, deploy a separate stack.

Use a fresh checkout with dependencies installed, the contract tools above and Stellar CLI 30.0.1 on PATH. You need testnet RPC, Friendbot and sufficient Blend testnet USDC liquidity. These commands replace the checkout's deployment record and create testnet positions. Keep the new deployment record local to this checkout. Never put keys in it.

```sh
pnpm --filter @redline/core build
FORCE_REDEPLOY=1 scripts/deploy-zenex.sh
pnpm exec tsx scripts/seed-vault.ts
scripts/deploy-adopter.sh
INCLUDE_LENDING=1 scripts/deploy-mandate.sh default
pnpm demo:live
```

1. The Zenex script exits on an existing record unless forced. It creates and funds a missing deployer identity, creates or reuses the default report signer, then deploys the verifier and Zenex. An existing deployer must already be funded.
2. Seeding adds the deployer's USDC trustline if needed. Temporary Friendbot accounts borrow against XLM to cover the shortfall. They retain testnet debt. The defaults target 7,500 USDC in the vault and 500 USDC for the deployer.
3. The Adopter script deploys the shared receiver. The Mandate script uploads the WASM, creates a stopped instance named `default` and funds a missing Agent identity. The Owner identity must exist. If you change the deployer, set `OWNER_IDENTITY` accordingly. Use `INCLUDE_LENDING=1` to allow both Blend pools and Portage on this instance.
4. The app uses the recorded WASM hash to deploy its own Mandates. The demo wallet option funds a testnet account and borrows testnet USDC. The Agent generates its own key unless you set `AGENT_IDENTITY`.

### Keep testnet entries live

Soroban archives entries when their time to live runs out. With core compiled, run `scripts/extend-ttl.sh --check` for a read-only check of the tracked entries. It exits nonzero for short or archived entries. The default required date is 2027-01-31 at 00:00 UTC. Override it with `--until <date>` in ISO format.

Without `--check`, the script uses the deployer to restore and extend entries on testnet as needed. Extensions target seven days beyond the required date, capped by the network maximum. Add `--record` to write transaction hashes to the deployment record.

## Environment variables

Nothing loads the root `.env` automatically. To use [the example](.env.example), copy it once, edit it locally and export it in your shell.

```sh
cp .env.example .env
set -a; . ./.env; set +a
```

AI is off until you set `REDLINE_AI_PROVIDER`. An Anthropic key alone does not enable it. The [default Anthropic model](https://platform.claude.com/docs/en/models/opus-5-6/overview) requires 30-day data retention unless your organization qualifies for zero retention. Set `REDLINE_AI_MODEL` to change models.

The Mandate deployment settings apply to the shell script. The terminal has its own setup. One USDC equals 10,000,000 base units.

| Name | Default | Purpose |
| --- | --- | --- |
| `AGENT_PORT` | `4310` | Local Agent HTTP port. |
| `PORT` | Unset | Standalone Agent fallback if `AGENT_PORT` is unset. |
| `WEB_PORT` | `5173` | Web app port. |
| `VITE_AGENT_URL` | `http://127.0.0.1:4310` | Vite proxy target. The demo sets it from the Agent port. |
| `REDLINE_CLOCK_SPEED` | `10` in paper mode, `1` live | How many times faster than real time the Agent runs. Live mode accepts only 1. |
| `REDLINE_REPORT_SIGNER_FILE` | `.local/report-signer.json` | Live Agent signer file. Use an absolute path for an override. Deployment and CLI use the default path. |
| `REDLINE_AI_PROVIDER` | Off | `anthropic`, `openai-compatible` or `local`. |
| `REDLINE_AI_MODEL` | `claude-opus-5-6` for Anthropic | Required model name for the other providers. |
| `REDLINE_AI_BASE_URL` | Anthropic SDK default, `https://api.openai.com/v1` or `http://127.0.0.1:11434/v1` | Provider endpoint, respectively. |
| `REDLINE_AI_API_KEY` | Unset | Required for OpenAI-compatible, optional for local. |
| `ANTHROPIC_API_KEY` | Unset | Anthropic SDK key. |
| `ANTHROPIC_AUTH_TOKEN` | Unset | Alternative Anthropic bearer token. |
| `DEPLOYER_IDENTITY` | `redline-deployer` | Stellar CLI signer for Zenex, seeding, Adopter and TTL maintenance. |
| `OWNER_IDENTITY` | `redline-deployer` | Mandate deployment and CLI Owner signer. |
| `AGENT_IDENTITY` | `redline-agent` for scripts and CLI | Stellar CLI signer. If unset, the live Agent manages a local key. |
| `FORCE_REDEPLOY` | `0` | Set to 1 to replace the existing Zenex deployment record. |
| `FORCE_DOWNLOAD` | `0` | Set to 1 to refresh cached release WASMs. |
| `VAULT_TARGET_USDC` | `7500` | Vault seed target in whole USDC. |
| `DEPLOYER_TARGET_USDC` | `500` | Deployer balance target in whole USDC. |
| `INSTANCE_NAME` | `default` | Mandate record name. The first positional argument takes priority. |
| `MAX_ORDER_NOTIONAL` | `200000000` | Per-open cap in base units. |
| `MAX_POSITION_NOTIONAL` | `400000000` | Per-market, per-side cap in base units. |
| `MAX_LEVERAGE_BPS` | `50000` | Leverage cap in basis points (5×). |
| `EXPIRY_OFFSET` | `50000` | Ledgers from deployment to expiry. |
| `EXPIRES_AT_LEDGER` | Current ledger plus offset | Absolute expiry override. |
| `HEARTBEAT_LEDGERS` | `12` | Heartbeat lapse window. |
| `UNWIND_BOUNTY` | `1000000` | Caller bounty in base units, capped at available balance. |
| `INCLUDE_LENDING` | `0` | Set to 1 to allow lending and Refinance. |
| `BLEND_V2_POOL` | [Blend TestnetV2](.env.example) | V2 pool for Mandate deployment. |
| `BLEND_V2_1_POOL` | [Blend TestnetV2.1](.env.example) | V2.1 pool for Mandate deployment. |
| `PORTAGE_RECEIVER` | [Portage testnet receiver](.env.example) | Refinance receiver for Mandate deployment. |
| `CI` | Unset locally | Any value makes missing Zenex files fatal in the Rust integration test. |

## Testnet deployment

[Deployment record](deployments/testnet.json) · [Stellar Expert](https://stellar.expert/explorer/testnet)

The current Mandate WASM has SHA-256 digest `96539ff1be2861b076aef2f868a15aec1c2b9883db21bffab29512d7639a816d`

The Mandate instances below are historical examples. Earlier instances use earlier versions of the contract.

| Contract | Testnet ID |
| --- | --- |
| Settlement USDC | [`CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`](https://stellar.expert/explorer/testnet/contract/CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU) |
| Verifier | [`CC7SOTBVUZE2JA65MEHBTIQNSNX52YZFRFDUAUTICHRC4GTWWQGA7E4W`](https://stellar.expert/explorer/testnet/contract/CC7SOTBVUZE2JA65MEHBTIQNSNX52YZFRFDUAUTICHRC4GTWWQGA7E4W) |
| Oracle | [`CCJN74YBZSM463JSQCEXBP4Q4VTAMHG3PRDQTV5FNHO5W67UT347PCVV`](https://stellar.expert/explorer/testnet/contract/CCJN74YBZSM463JSQCEXBP4Q4VTAMHG3PRDQTV5FNHO5W67UT347PCVV) |
| Treasury | [`CDBQPN3MOQMG3CKMSNXRH22XBOO4QEEXDB23JRPPBIK5MWLP3WOAA5FS`](https://stellar.expert/explorer/testnet/contract/CDBQPN3MOQMG3CKMSNXRH22XBOO4QEEXDB23JRPPBIK5MWLP3WOAA5FS) |
| Factory | [`CDEDDIOKD3YY732X73MESJN7DNKKPK2CEAJLDTLHQQ4YSQXZOWEG6DLZ`](https://stellar.expert/explorer/testnet/contract/CDEDDIOKD3YY732X73MESJN7DNKKPK2CEAJLDTLHQQ4YSQXZOWEG6DLZ) |
| Market | [`CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP`](https://stellar.expert/explorer/testnet/contract/CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP) |
| Vault | [`CDGHL3PVQWUPV5KRYHLF7ZKCISB5ROEVBDBNJ64VTAJ43UDGSXWXLN4G`](https://stellar.expert/explorer/testnet/contract/CDGHL3PVQWUPV5KRYHLF7ZKCISB5ROEVBDBNJ64VTAJ43UDGSXWXLN4G) |
| Router | [`CCJYFUSI33Q3YTVOL3P6LO4SWEXKG55VEDTMPTNFWHFMBFY4WYBC4DXY`](https://stellar.expert/explorer/testnet/contract/CCJYFUSI33Q3YTVOL3P6LO4SWEXKG55VEDTMPTNFWHFMBFY4WYBC4DXY) |
| Adopter | [`CDAG737KVJLGYH4SGNPQXLW3XIZJO35FDCJVUB6EGUPSSLT2MOFXMNWX`](https://stellar.expert/explorer/testnet/contract/CDAG737KVJLGYH4SGNPQXLW3XIZJO35FDCJVUB6EGUPSSLT2MOFXMNWX) |
| Mandate · order checks | [`CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW`](https://stellar.expert/explorer/testnet/contract/CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW) |
| Mandate · trend | [`CDFABABG4VHE2QTFKYY3DZC6MXVVCUNCK2LXSU3B6PR24QUALVZZCKSM`](https://stellar.expert/explorer/testnet/contract/CDFABABG4VHE2QTFKYY3DZC6MXVVCUNCK2LXSU3B6PR24QUALVZZCKSM) |
| Mandate · hedge and refinance | [`CATDKX4OUE5FQ253AAFVMKXNKMW2FRPKWEOGIJH5HFACAD7OEOK264OT`](https://stellar.expert/explorer/testnet/contract/CATDKX4OUE5FQ253AAFVMKXNKMW2FRPKWEOGIJH5HFACAD7OEOK264OT) |
| Mandate · idle margin | [`CBDB4AV4GUW5ULQMJ4HTY5H2ZFDJWB74XWTHGQMMPTZBHWOQ3OLCP3QF`](https://stellar.expert/explorer/testnet/contract/CBDB4AV4GUW5ULQMJ4HTY5H2ZFDJWB74XWTHGQMMPTZBHWOQ3OLCP3QF) |
| Mandate · repayment | [`CBR76BNECW7VPSJKCDHI4SN5PEOTITPZSOVH6M2JHLJBE7VCC7PJNEN2`](https://stellar.expert/explorer/testnet/contract/CBR76BNECW7VPSJKCDHI4SN5PEOTITPZSOVH6M2JHLJBE7VCC7PJNEN2) |
| Mandate · hosted check | [`CCUACMP65DNFHROTFPMYMYXBML4RGYV4QPXWOQEQJUM4MQ4SYBKK456Q`](https://stellar.expert/explorer/testnet/contract/CCUACMP65DNFHROTFPMYMYXBML4RGYV4QPXWOQEQJUM4MQ4SYBKK456Q) |
| Mandate · adoption | [`CCESRBCDB47HZXA74PURRWAOKNS3QQIDDY4AHS3DEYLQFDXIN4FGFTVG`](https://stellar.expert/explorer/testnet/contract/CCESRBCDB47HZXA74PURRWAOKNS3QQIDDY4AHS3DEYLQFDXIN4FGFTVG) |

### Transactions

- [Agent opens a long](https://stellar.expert/explorer/testnet/tx/464783190742a72aa7b0980ead16e6f9c8a9bea04f6f1ef01f018898ba80e7f0)
- [Over-cap order rejected](https://stellar.expert/explorer/testnet/tx/ba0c8546510f73c5cabc75d4da58e7e6810f42faf81a2592cb51ccf40f903394) (failed on purpose)
- [ReduceOnly open rejected](https://stellar.expert/explorer/testnet/tx/2930331a303c45cff0e5d014a533a98ada818026169ede1e79c85a5446f85531) (failed on purpose)
- [Stranger Unwind after Heartbeat lapse](https://stellar.expert/explorer/testnet/tx/83c06fc7e85754aa3c95569d4b9bb5cf052a979b5650558d8a0d0b60da65e462)
- [Open funded from idle margin](https://stellar.expert/explorer/testnet/tx/ff9bbd3c72af68a7f216b1355228673c3df0c2ec6ab7ad4797bc0133d37d069d)
- [Hedge open](https://stellar.expert/explorer/testnet/tx/ef8cef7c783cd06a9c8e69d331aab7339159c2771ceaeec315a050386b57f95f)
- [Refinance a Loan](https://stellar.expert/explorer/testnet/tx/a4a6763b47d6b43f82fd30c3d3305c3f2fd85068b810ed6f0bf091f835095c0e)
- [Adopt a wallet Loan](https://stellar.expert/explorer/testnet/tx/4486cab70be1c20cfbce1aaeda45feebd179a4e2cfd7ef73ea8daeec5d49095b)
- [Close the adopted Loan](https://stellar.expert/explorer/testnet/tx/907e72ce3b2e54837a42d94304c64a8e2ec1a781ae03a15e3d6a6b163159e10c)

## Architecture

```mermaid
flowchart LR
  Web[Web app] <-->|HTTP and SSE| Agent
  Agent --> Runner
  CLI --> Runner
  Tick[Price tick] --> Runner
  Runner --> Decision[Strategy and risk checks]
  Decision --> Log[Decision log]
  Decision -->|Allowed live action| Mandate
  Mandate --> Zenex
  Mandate --> Blend
  Zenex --> Verifier
```

For each tick, the runner reads positions, computes equity and fetches the market data the Strategy needs. It evaluates risk and the intended action. In live mode, an allowed action becomes a signed testnet transaction. The Mandate checks it before calling a Venue. The Decision records the observation, intent, rationale, verdict and outcome, including holds and rejections.

- [Core](packages/core/src) provides the runner, Strategies, risk rules, price sources and Venue adapters.
- [Agent](apps/agent/src) manages signers and runners and serves HTTP and server-sent events.
- [Web](apps/web/src) is the trading terminal. It shows Decisions and sends Owner actions to the Agent.
- [CLI](apps/cli/src) runs Strategies and reads or operates Mandates from the terminal.
- [Mandate](contracts/mandate/src) holds funds and enforces permissions and Limits.
- [Verifier](contracts/verifier/src) verifies ed25519 signatures on the price reports used by the Zenex oracle.
- [Adopter](contracts/adopter/src) receives the flash loan that moves a wallet Loan.
- [Portage](contracts/portage/src) receives the flash loan that refinances a Loan from Blend V2 to V2.1.
- [Blend library](contracts/blend/src) shares pool types and calculations between Mandate and Adopter.

The Agent API listens only on `127.0.0.1`. It accepts only loopback Hosts and, when supplied, loopback HTTP Origins. A non-transient runner error stops that runner and its Heartbeats. Unwind becomes available when the Heartbeat window lapses.

## What is mocked / limits

**Testnet only. Unaudited.** Shadow is read-only. Only Trend Follower and Loan Protection have traded live on testnet. The testnet market runs [unmodified Zenex v1.0.0 contracts](#third-party).

- **Prices.** We sign our own reports. The live feed mirrors XLM using the mainnet SDEX XLM/USDC order book with Coinbase XLM/USD as fallback. It is not Chainlink. The labelled Scenarios (`rally`, `crash`, `round-trip`) deliberately change prices. The practice market uses overrides for both entry and crash. A short Hedge filled at a depressed Scenario price shows a loss when the feed returns to the higher live price.
- **Loan health.** Blend's testnet pools use a mock oracle that priced XLM at about $0.42 during testing. The Hedge uses our feed. Blend itself would not have liquidated the example Loan at the prices that triggered the Hedge.
- **Simulation.** Simulated and Shadow equity omit funding and borrowing accrual. Funding Carry replay uses synthetic funding. Shadow uses Coinbase as a proxy for the Zenex mark.
- **Lending.** Refinance runs only from V2 to V2.1. An adopted Loan can dwarf the default loss limits and trip ReduceOnly before a Hedge opens. Changing Strategy on an existing Mandate keeps its Limits.
- **Trade size.** Strategies open one trade of 10 USDC, or of the limit when that is smaller. A higher limit leaves room but does not make trades bigger.
- **Test coverage.** AI tests use mock servers. No real model has been exercised. Browser wallet signing has only been unit-tested.

### Unwind limits

Any caller can sign the Unwind transaction. For each market with an open perp, the caller must supply a fresh report signed by the verifier's configured signer. The live Agent provides one at `GET /api/report/latest` on loopback. Stopping Heartbeats leaves that API available. If the machine goes offline and cached reports go stale, the perp cannot be unwound until a fresh signed report is available. A direct contract call needs no price if there are no open perps.

Unwind is atomic. If a Blend pool lacks liquidity for a withdrawal or a perp is still locked, the whole transaction reverts. Retry once liquidity returns or the lock ends. Closing a perp also requires its execution fee. If closing a Loan exhausted liquid USDC and there is no idle supply to recall, the Owner may need to deposit more before closing the perp.

A debt shortfall is different. Unwind can finish with a partially repaid Loan. The Owner must cover the remaining debt with `close_loan` to recover the collateral.

## Third-party

- [Zenex contracts](https://github.com/zenex-trade/zenex-contracts) and [router](https://github.com/zenex-trade/zenex-util-contracts) are third-party AGPL-3.0 software. We deployed the unmodified v1.0.0 release WASMs on testnet. See [Third-Party Notices](THIRD_PARTY_NOTICES.md).
- [Blend](https://blend.capital/) provides the testnet lending pools and settlement USDC used here.

## Portage

We built Portage on 17 December 2026 as a standalone project during this hackathon, then moved its contract here unchanged. Some TypeScript helpers in `packages/core` were adapted from its CLI.

Redline uses the [receiver deployed then](https://stellar.expert/explorer/testnet/contract/CA7YTCXKAXSJKL6LZFNH3R35EONDH2PO2PJXYCP42OIQM2YSZ52MII6E). It was built with Soroban SDK 30.0.0. This workspace locks 30.1.0, so a build from here has a different WASM hash. The only difference is the SDK version recorded in the metadata; the executable code is identical.

## License

Redline's own code, including Portage, is under the [MIT License](LICENSE). Zenex and other third-party software keep their own licenses.
