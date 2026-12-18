# Wharf Demo Video v5 — Transcript & Production Specs

- **Video:** [`docs/wharf-demo.mp4`](wharf-demo.mp4) (74.0 s, 1280×720, H.264 `yuv420p` `+faststart`, AAC 48 kHz, −14.1 LUFS integrated, −1.9 dBTP)
- **Preview GIF:** [`docs/wharf-demo.gif`](wharf-demo.gif)
- **Live site recorded:** https://gillardlogan.github.io/wharf-stellar/ (real Stellar testnet; the two-business sandbox runs real testnet transactions in the browser)
- **Narration:** ElevenLabs `eleven_multilingual_v2`, voice *Lowell (Warm, Confident, Conversational)*. Plain-English script written for this cut.
- **Music & sound effects:** subtle ambient tech bed from ElevenLabs Music, mixed about 20 dB under the voice (bed ≈ −34 LUFS) with gentle fade in/out; soft whoosh on chapter changes and a clean chime when sandbox transactions land and reserves verify, from ElevenLabs Sound Effects. All audio was generated with existing ElevenLabs Starter-plan credits (about 1,535 credits in total for voice, music and effects); no new money was spent.
- **Captions:** burned in, placed in a dedicated bottom bar so they never cover the app.
- **AI assistance:** the script, edit, overlays and captions were produced with AI assistance.

## Timestamped Transcript

- **0:00 – 0:03 (Animated intro card)**
  *(no narration)* On screen: **Wharf · Private deposit accounts on Stellar**

- **0:03 – 0:15 (The problem)**
  Exchanges and payment apps on Stellar face a broken choice. Give every customer their own account, and lock up huge reserves: 150,000 XLM for 100,000 users. Or pool everyone behind memos, where one forgotten memo can strand a customer's money.
  *On screen: spotlight on "100K contracts · Locks ~150,000 XLM in base reserves", then on "Pooled + memos · forgotten memos".*

- **0:15 – 0:26 (The solution)**
  Wharf gives every customer their own unique deposit address, inside one smart contract. No memos. No reserves for each customer.
  *On screen: Protocol 30 W-address card (CAP-84); "150,000 XLM → 0 XLM per customer".*

- **0:26 – 0:35 (Settlement and public proof)**
  Payments settle instantly between businesses, and anyone can check a public proof that every dollar held equals every dollar owed.

- **0:35 – 0:48 (Live two-business sandbox on Stellar testnet)**
  Watch two businesses run live on Stellar Testnet, right in the browser. A customer deposits into Business A. Business A settles to Business B in one atomic transaction, and both ledgers stay balanced.
  *On screen: "LIVE ON STELLAR TESTNET", deposit() and settle() badges with real testnet tx hashes in the log, "Business B customers 101 & 102 credited · both ledgers balanced · held = owed".*

- **0:48 – 0:57 (Public proof of reserves)**
  Anyone can verify on-chain that every dollar held equals every dollar owed, backed by a hash chain you can replay yourself, in one click.
  *On screen: "held = owed on all 3 Wharfs ✓", then "SHA-256 journal replayed in the browser · matches on-chain ✓".*

- **0:57 – 1:07 (Wallets and SDK)**
  Customers can pay from Freighter, xBull, LOBSTR, or Albedo. And developers can drop Wharf into any app with a tiny SDK of about 5 kilobytes.
  *On screen: Stellar Wallets Kit modal listing xBull, Albedo, Varial (formerly Freighter), LOBSTR and Hana; "@wharf/core SDK · ≈5 KB packed".*

- **1:07 – 1:14 (Closing card)**
  Wharf. One contract. Unlimited deposit addresses. Try it live today.
  *On screen: **Wharf** · gillardlogan.github.io/wharf-stellar · Sigstore-attested Soroban contract · Stellar Hacks: Full Orbit.*
