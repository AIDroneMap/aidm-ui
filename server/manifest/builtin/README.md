# Built-in manifest entry

`2.9.1.json` contains the exact manifest published with API 2.9.1. `2.9.1.json.sig.b64` stores its raw Ed25519 signature as base64. The default setup offers this package before any release check. The manifest names engine 0.5.0 and sequence 2009001. It has five variants: Linux x64 for the processor and for an NVIDIA graphics card, Linux arm64, which Apple silicon also uses, and Windows x64 for the processor and for CUDA.

The publisher's public key is already accepted in `../keys.ts`. The built-in bytes pass through the same signature and schema verification as a downloaded manifest. The release's image digests, archive addresses and checksums, download sizes, socket capabilities and driver floor are preserved. Nothing is resigned, and no key, schema or sequence rule changes when selecting this entry.

The release is https://github.com/AIDroneMap/aidm-api/releases/tag/v2.9.1. The manifest SHA-256 is `bcdcbd761e6ec7fe852ac0cf17764784cae21d7c94eb5918512c46b393f2cd95`, and the SHA-256 of the raw signature is `8321808bd8451ebfa26f941ca11ae56467b44f49147b108ebdd38e55c9554835`. `server/manifest/verify.test.ts` checks both, every variant, and the refusal of changed bytes or a changed signature. `server/manifest/builtin-offer.test.ts` checks the offer of a fresh setup on each platform, the update offer of an older installation, an update and the way back, and stored manifests that are newer or older than this entry.

A new UI build does not silently replace an installed engine or its recorded data. The normal engine controls offer the newer package and require the operator to start the update. This preserves running work and rollback behavior. A stored manifest with a higher sequence stays the offer.

The `2.5.0`, `2.7.0` and `2.9.0` files are retained for the compatibility tests of older installations. `builtin.ts` no longer imports them for installation. The 2.5.0 entry predates publisher manifests and is signed by the development test key.

Every build accepts only the publisher's key in `../keys.ts`. Updating the default package does not change the accepted-key list.
