# Third-Party Notices

Redline integrates with third-party Stellar/Soroban contracts deployed on Stellar Testnet.

## Zenex Contracts

- **Project:** Zenex (`https://github.com/zenex-trade/zenex-contracts` and `https://github.com/zenex-trade/zenex-util-contracts`)
- **Release:** `v1.0.0`
- **License:** GNU Affero General Public License v3.0 (AGPL-3.0)

Zenex contract release WASM binaries (`oracle`, `treasury`, `market`, `strategy-vault`, `factory`, `market-router`) are downloaded unmodified from official GitHub releases at deployment time via `scripts/deploy-zenex.sh` and are not redistributed or vendored in this repository. All Redline contracts, TypeScript encoders, and scripts are written independently.
