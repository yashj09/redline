# Working on Redline

Use Node 24 and pnpm 12.16.1 from the repository root.

- Run `pnpm i && pnpm demo` for the practice app at http://localhost:5173. It needs network access for prices. Fills are simulated.
- Run `pnpm cli run --mode replay` offline after installation. For read-only mainnet data use `pnpm cli run --mode shadow --strategy basis --max-ticks 3`.
- Run `pnpm typecheck`, `pnpm test` and `pnpm build`. Root pre-scripts compile core before typecheck, tests and CLI calls. The demo compiles it on startup. Direct scripts that import core need `pnpm --filter @redline/core build` first.
- Use stable Rust with `wasm32v1-none`. Run `scripts/fetch-zenex-wasm.sh` before `cargo test`. Without the WASMs the integration test returns early locally and fails in CI.
- For testnet setup, follow the [README](README.md). `pnpm demo:live` requires the report signer for your verifier and can send transactions. Use `scripts/extend-ttl.sh --check` for a read-only TTL check.

## Layout and conventions

- `packages/core` holds prices, Strategies, risk checks, adapters and the runner. Keep replay deterministic.
- `apps/agent` serves the loopback API. `apps/web` and `apps/cli` are the web app and command line.
- `contracts/mandate` enforces authority. `contracts/verifier` checks report signatures. `contracts/adopter` moves wallet Loans. `contracts/portage` refinances Loans between Blend pools. `contracts/blend` provides lending code for Mandate and Adopter.
- In `apps/web/src`, `app` holds the Owner's state and wording, `market` the candles and past-price runs, `terminal` the frame, keys and drills, `tabs` the four screens and `windows` the dialogs. Red means the limit or a refusal, so falling candles are grey-blue. Amber means the Agent's own brake, a scripted price, practice money or something that needs its Owner. Each screen has one large headline and one filled button: what is going on, and what to do next. `app/status-words.ts` holds both for every state.
- `apps/web/src/hosted` runs the paper Agent in the browser for the [hosted site](https://redline-stellar.vercel.app). `pnpm build:hosted` builds it. It must never contain keys or send transactions.
- `scripts` contains deployment and maintenance tools. [The testnet record](deployments/testnet.json) contains public deployment data.

Send transactions only to testnet. Keep keys in the Stellar CLI keystore or ignored local files. Never commit secrets, Zenex source or release binaries. Keep AI outside trade decisions.
