# Wharf Demo Video v4 — Transcript & Production Specs

- **Video:** [`docs/wharf-demo.mp4`](wharf-demo.mp4) (73.5 s, 1280×720, H.264 `yuv420p` `+faststart`, AAC 48 kHz, −14.0 LUFS)
- **Preview GIF:** [`docs/wharf-demo.gif`](wharf-demo.gif)
- **Live site recorded:** https://gillardlogan.github.io/wharf-stellar/ (real Stellar testnet RPC + real 8-tx two-business sandbox)
- **Narration:** ElevenLabs `eleven_multilingual_v2` — voice *Lowell (Warm, Confident, Conversational)*, two-pass normalized to −14.0 LUFS.

## Timestamped Transcript

- **0:00 – 0:11 (Upgraded Hero & W-Address Anatomy)**
  Every exchange and anchor on Stellar hits the same wall: pooled accounts break when a customer forgets a memo, and deploying a hundred thousand separate contracts locks up a hundred and fifty thousand XLM.

- **0:11 – 0:35 (Live Two-Business Sandbox — 8 Real Testnet Transactions)**
  Wharf solves this with one Soroban contract and Protocol 30 muxed W-addresses. Right here in the browser, with zero keeper and nothing installed, a throwaway testnet key deploys two fresh Wharfs — Business A and Business B — deposits into Business A, settles atomically to Business B's customers in a single transaction, and proves reserves on both.

- **0:35 – 0:49 (All-3-Wharfs Permissionless Proof of Reserves & Browser SHA-256 Journal Verifier)**
  Anyone can audit solvency permissionlessly. Wharf simulates `prove_reserves()` across all three live testnet contracts — Merchant, Partner, and Harbour — and replays every balance change's SHA-256 journal head right in your browser, matching on-chain state three for three.

- **0:49 – 1:04 (Customer 2001 Bound Owner Self-Custody + Instant `deposit()` & Stellar Wallets Kit)**
  Customers aren't trapped either. Customer 2001 binds their own owner key and locks out the operator for self-custody. And anyone can pay instantly via `deposit()`, or sign a W-address transfer from Freighter, xBull, or Albedo with Stellar Wallets Kit.

- **1:04 – 1:13 (Verified Stats & Closing)**
  One contract. Unlimited deposit addresses. Ninety-six tests, Sigstore-attested Wasm, and live on Stellar testnet today. Try Wharf right now.
