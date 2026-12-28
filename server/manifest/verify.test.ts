import { describe, expect, test } from "bun:test";
import { base64ToBytes } from "../../shared/base64.ts";
import { generateSigner, manifestBytes, sampleManifest, signedRelease } from "../../test-support/signed-manifest.ts";
import { verifyBuiltinManifest } from "./builtin.ts";
import { ACCEPTED_KEYS } from "./keys.ts";
import { releaseKeyProblems, verifyManifest, verifySignature } from "./verify.ts";

describe("verifySignature", () => {
  test("accepts a signature made by a listed key and names the key", async () => {
    const signer = await generateSigner("one");
    const bytes = new TextEncoder().encode("hello");
    expect(await verifySignature(bytes, await signer.sign(bytes), [signer.key])).toEqual({ ok: true, keyId: "one" });
  });

  test("finds the right key in a list of several", async () => {
    const first = await generateSigner("first");
    const second = await generateSigner("second");
    const bytes = new TextEncoder().encode("hello");
    expect(await verifySignature(bytes, await second.sign(bytes), [first.key, second.key])).toEqual({
      ok: true,
      keyId: "second",
    });
  });

  test("refuses a key that is not listed, a changed byte and an empty list", async () => {
    const signer = await generateSigner();
    const other = await generateSigner();
    const bytes = new TextEncoder().encode("hello");
    const signature = await signer.sign(bytes);
    expect((await verifySignature(bytes, signature, [other.key])).ok).toBe(false);
    expect((await verifySignature(new TextEncoder().encode("hellp"), signature, [signer.key])).ok).toBe(false);
    expect((await verifySignature(bytes, signature, [])).ok).toBe(false);
  });

  test("refuses a signature that is not 64 bytes, or a changed signature", async () => {
    const signer = await generateSigner();
    const bytes = new TextEncoder().encode("hello");
    const signature = await signer.sign(bytes);
    expect((await verifySignature(bytes, signature.subarray(0, 63), [signer.key])).ok).toBe(false);
    expect((await verifySignature(bytes, new Uint8Array(65), [signer.key])).ok).toBe(false);
    expect((await verifySignature(bytes, new Uint8Array(0), [signer.key])).ok).toBe(false);
    const changed = signature.slice();
    changed[10] = (changed[10] as number) ^ 1;
    expect((await verifySignature(bytes, changed, [signer.key])).ok).toBe(false);
  });

  test("skips a listed key that is not a public key", async () => {
    const signer = await generateSigner("good");
    const bytes = new TextEncoder().encode("hello");
    const broken = { id: "broken", publicKey: btoa("short"), test: false };
    expect(await verifySignature(bytes, await signer.sign(bytes), [broken, signer.key])).toEqual({ ok: true, keyId: "good" });
  });
});

describe("verifyManifest", () => {
  // Exact release bytes from https://github.com/AIDroneMap/aidm-api/releases/tag/v2.7.0.
  test("accepts the published API 2.7.0 manifest through the default trust list", async () => {
    const bytes = new Uint8Array(await Bun.file(new URL("../../test-support/fixtures/api-2.7.0-manifest.json", import.meta.url)).arrayBuffer());
    const encoded = await Bun.file(new URL("../../test-support/fixtures/api-2.7.0-manifest.sig.b64", import.meta.url)).text();
    const signature = Uint8Array.from(atob(encoded.trim()), (byte) => byte.charCodeAt(0));
    const result = await verifyManifest(bytes, signature);
    expect(result).toMatchObject({
      ok: true,
      keyId: "api-release-2026",
      manifest: {
        schemaVersion: 1,
        sequence: 2007000,
        packageVersion: "2.7.0",
        engineVersion: "0.2.0",
        minimumUiVersion: "0.1.0",
        variants: {
          "linux-amd64-cpu": { digest: "sha256:a16acea2c75ab17204748fe3e28a19df5ec18c0c1f3af875cdc371158876e7e3", gpu: false, taskApiSocket: true },
          "linux-arm64-cpu": { digest: "sha256:864b04cf67ac594ece1347977891dd8b67117012e206f30581af543320193c02", gpu: false, taskApiSocket: true },
          "linux-amd64-gpu": { digest: "sha256:d2174ca647d618f64ddecef3435b14a0d04646dbc6f5cdf158e90d5ea391cef6", gpu: true, taskApiSocket: true },
        },
      },
    });
    const changedBytes = bytes.slice();
    changedBytes[0] = changedBytes[0]! ^ 1;
    expect((await verifyManifest(changedBytes, signature)).ok).toBe(false);
    const changedSignature = signature.slice();
    changedSignature[0] = changedSignature[0]! ^ 1;
    expect((await verifyManifest(bytes, changedSignature)).ok).toBe(false);
    expect((await verifyManifest(bytes, signature, ACCEPTED_KEYS.filter((key) => key.id !== "api-release-2026"))).ok).toBe(false);
  });

  test("a signed, valid manifest is returned with the key that signed it", async () => {
    const signer = await generateSigner("k");
    const { bytes, signature } = await signedRelease(signer, sampleManifest());
    expect(await verifyManifest(bytes, signature, [signer.key])).toEqual({ ok: true, manifest: sampleManifest(), keyId: "k", skippedVariants: [] });
  });

  test("the signature is checked before the content", async () => {
    const signer = await generateSigner();
    const other = await generateSigner();
    const bytes = manifestBytes({ not: "a manifest" });
    const result = await verifyManifest(bytes, await other.sign(bytes), [signer.key]);
    expect(result).toEqual({ ok: false, error: { code: "manifest.signature_invalid", data: {} } });
  });

  test("a signed file that is not a valid manifest is malformed", async () => {
    const signer = await generateSigner();
    const { bytes, signature } = await signedRelease(signer, { schemaVersion: 1 });
    const result = await verifyManifest(bytes, signature, [signer.key]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("manifest.malformed");
  });
});

describe("the built-in published 2.9.0 entry", () => {
  // Exact release bytes from https://github.com/AIDroneMap/aidm-api/releases/tag/v2.9.0.
  const MANIFEST_SHA256 = "617c38d158f0e2bbb1f52366f13a0b7253c270fba0c3c53ece607b5e5d43280b";
  const SIGNATURE_SHA256 = "3933abc371c9496fa9a2766ffa8c82e4dc6fdfbf76156d6965dfed0802a2f32c";
  const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

  async function entry(): Promise<{ bytes: Uint8Array; signature: Uint8Array }> {
    const bytes = await Bun.file(new URL("./builtin/2.9.0.json", import.meta.url)).bytes();
    return { bytes, signature: base64ToBytes(await Bun.file(new URL("./builtin/2.9.0.json.sig.b64", import.meta.url)).text()) };
  }

  test("holds the manifest and the signature of the release, unchanged", async () => {
    const { bytes, signature } = await entry();
    expect(sha256(bytes)).toBe(MANIFEST_SHA256);
    expect(sha256(signature)).toBe(SIGNATURE_SHA256);
  });

  test("verifies against the accepted keys through the same path as a downloaded manifest", async () => {
    const image = "ghcr.io/aidronemap/aidm-api";
    const downloads = "https://github.com/AIDroneMap/aidm-api/releases/download/v2.9.0";
    expect(await verifyBuiltinManifest()).toEqual({
      ok: true,
      keyId: "api-release-2026",
      skippedVariants: [],
      manifest: {
        schemaVersion: 1,
        sequence: 2009000,
        packageVersion: "2.9.0",
        engineVersion: "0.5.0",
        minimumUiVersion: "0.1.0",
        variants: {
          "linux-amd64-cpu": { kind: "container", image, digest: "sha256:d5868b3c96153291a2e7e5c51fe6f910aef1dd954d43393af6f389f15a2eadb4", size: 579529472, gpu: false, taskApiSocket: true },
          "linux-arm64-cpu": { kind: "container", image, digest: "sha256:6bfb93827f2b20db432eb16254c53f6e769169183278295a3042c037c3b27f8c", size: 516092083, gpu: false, taskApiSocket: true },
          "linux-amd64-gpu": { kind: "container", image, digest: "sha256:85f2d7ef77b865e60c6ccb181f79d0b2890b3a2072a3a432562ee1ba6dfcb92d", size: 4019666112, gpu: true, taskApiSocket: true },
          "windows-x64": { kind: "native", url: `${downloads}/aidm-native-2.9.0-windows-x64.tar.gz`, size: 722224937, sha256: "37a5942a8225f9154d57a96c47f1ce91d25f525e820e486332ddf57f81060395", gpu: false },
          "windows-x64-cuda": { kind: "native", url: `${downloads}/aidm-native-2.9.0-windows-x64-cuda.tar.gz`, size: 750346358, sha256: "b3a2f1d10a7695fca9a4cb9a0dcf44e384503d25db9e0c8a32f1ad0ad557459a", gpu: true, minimumDriverVersion: "576.57" },
        },
      },
    });
  });

  test("does not verify against a key list without its key", async () => {
    const stranger = await generateSigner();
    expect((await verifyBuiltinManifest([stranger.key])).ok).toBe(false);
    expect((await verifyBuiltinManifest(ACCEPTED_KEYS.filter((key) => key.id !== "api-release-2026"))).ok).toBe(false);
  });

  test.each([
    ["a higher sequence", '"sequence": 2009000', '"sequence": 2009001'],
    ["another image digest", "sha256:d5868b3c", "sha256:d5868b3d"],
    ["another archive address", "releases/download/v2.9.0/aidm-native-2.9.0-windows-x64.tar.gz", "releases/download/v2.9.1/aidm-native-2.9.0-windows-x64.tar.gz"],
    ["a lower driver floor", '"minimumDriverVersion": "576.57"', '"minimumDriverVersion": "500.00"'],
    ["other line endings", "\n", "\r\n"],
  ])("is refused with %s", async (_, from, to) => {
    const { bytes, signature } = await entry();
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain(from);
    const changed = new TextEncoder().encode(text.replaceAll(from, to));
    expect(await verifyManifest(changed, signature)).toEqual({ ok: false, error: { code: "manifest.signature_invalid", data: {} } });
  });

  test("is refused with a changed signature, or the signature of another release", async () => {
    const { bytes, signature } = await entry();
    const changed = signature.slice();
    changed[0] = changed[0]! ^ 1;
    const older = base64ToBytes(await Bun.file(new URL("./builtin/2.7.0.json.sig.b64", import.meta.url)).text());
    for (const wrong of [changed, older]) {
      expect(await verifyManifest(bytes, wrong)).toEqual({ ok: false, error: { code: "manifest.signature_invalid", data: {} } });
    }
  });
});

describe("releaseKeyProblems", () => {
  const test1 = { id: "t", publicKey: "x", test: true };
  const prod = { id: "p", publicKey: "x", test: false };

  test("no problem when only production keys remain and the entry is signed by one", () => {
    expect(releaseKeyProblems([prod], "p")).toEqual([]);
  });

  test("a test key in the list is a problem", () => {
    expect(releaseKeyProblems([prod, test1], "p")).toHaveLength(1);
  });

  test("a built-in entry signed by a test key, or not verifying, is a problem", () => {
    expect(releaseKeyProblems([test1], "t").length).toBeGreaterThanOrEqual(1);
    expect(releaseKeyProblems([prod], null)).toHaveLength(1);
  });
});
