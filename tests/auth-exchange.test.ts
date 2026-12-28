import { describe, expect, it } from "vitest";
import {
  decryptVaultJson,
  encryptVaultJson,
  hashPasswordPbkdf2,
  looksLikePrivateKeyOrMnemonic,
  maskApiKey,
  randomHex,
  sha256Hex,
  verifyPasswordPbkdf2,
} from "../src/lib/security/crypto";
import { EXCHANGE_BY_ID, EXCHANGE_CATALOG } from "../src/lib/exchanges/catalog";

describe("Security Crypto Vault & PBKDF2 Auth", () => {
  it("hashes and verifies passwords using PBKDF2-HMAC-SHA256 with unique random salts", async () => {
    const first = await hashPasswordPbkdf2("strong-operator-passphrase");
    const second = await hashPasswordPbkdf2("strong-operator-passphrase");

    expect(first.saltHex).toHaveLength(32);
    expect(first.hashHex).toHaveLength(64);
    expect(first.saltHex).not.toBe(second.saltHex);
    expect(first.hashHex).not.toBe(second.hashHex);

    expect(await verifyPasswordPbkdf2("strong-operator-passphrase", first.saltHex, first.hashHex)).toBe(true);
    expect(await verifyPasswordPbkdf2("wrong-password", first.saltHex, first.hashHex)).toBe(false);
    expect(await verifyPasswordPbkdf2("", first.saltHex, first.hashHex)).toBe(false);
  });

  it("encrypts and decrypts exchange API credentials with AES-256-GCM", async () => {
    const vaultKey = randomHex(32);
    const payload = {
      exchangeId: "indodax",
      apiKey: "IDXK-ALPHA-1234567890",
      apiSecret: "SUPER-SECRET-HMAC-TOKEN-999",
      passphrase: "",
    };

    const enc1 = await encryptVaultJson(payload, vaultKey);
    const enc2 = await encryptVaultJson(payload, vaultKey);
    expect(enc1.ivB64).not.toBe(enc2.ivB64);
    expect(enc1.ciphertextB64).not.toBe(enc2.ciphertextB64);

    const dec = await decryptVaultJson<typeof payload>(enc1.ciphertextB64, enc1.ivB64, vaultKey);
    expect(dec).toEqual(payload);

    // Wrong key must fail decryption
    const wrongKey = randomHex(32);
    await expect(
      decryptVaultJson(enc1.ciphertextB64, enc1.ivB64, wrongKey)
    ).rejects.toThrow();
  });

  it("produces deterministic SHA-256 hashes for session tokens", async () => {
    const h1 = await sha256Hex("session-token-vector-1");
    const h2 = await sha256Hex("session-token-vector-1");
    const h3 = await sha256Hex("session-token-vector-2");
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toHaveLength(64);
  });

  it("masks API keys safely and blocks private keys or mnemonics", () => {
    expect(maskApiKey("ABCDEFGHIJKLMN1234")).toBe("ABCD...1234");
    expect(maskApiKey("short")).toBe("****");
    expect(maskApiKey("")).toBe("NONE");

    expect(looksLikePrivateKeyOrMnemonic("abandon ability able about above absent absorb abstract absurd abuse access accident")).toBe(true);
    const pemProbe = ["-----BEGIN", "PRIVATE KEY-----\nabc\n-----END", "PRIVATE KEY-----"].join(" ");
    expect(looksLikePrivateKeyOrMnemonic(pemProbe)).toBe(true);
    expect(looksLikePrivateKeyOrMnemonic("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789ABCDEFGHJKLMNPQRSTUVW")).toBe(true);
    expect(looksLikePrivateKeyOrMnemonic("0x71C7656EC7ab88b098defB751B7401B5f6d8976F")).toBe(false);
    expect(looksLikePrivateKeyOrMnemonic("BINANCE_API_KEY_994823487")).toBe(false);
  });
});

describe("ApolloBot-Grade 26-Exchange Catalog Integrity", () => {
  it("contains all 26 unique exchanges spanning International CEX, National Indonesia CEX, and DEXs", () => {
    expect(EXCHANGE_CATALOG.length).toBe(26);
    expect(EXCHANGE_BY_ID.size).toBe(26);

    const apolloCore = [
      "binance",
      "okx",
      "bybit",
      "bitget",
      "gateio",
      "kucoin",
      "htx",
      "bingx",
      "coinw",
      "mexc",
    ];
    for (const id of apolloCore) {
      expect(EXCHANGE_BY_ID.has(id)).toBe(true);
    }

    const indonesiaCore = [
      "indodax",
      "tokocrypto",
      "pintu_pro",
      "reku",
      "bittime",
      "triv",
      "pluang",
      "ajaib_kripto",
    ];
    for (const id of indonesiaCore) {
      const ex = EXCHANGE_BY_ID.get(id);
      expect(ex).toBeDefined();
      expect(ex?.category).toBe("NATIONAL_ID_CEX");
    }

    for (const id of ["hyperliquid", "jupiter_dex", "meteora_dlmm", "raydium_orca"]) {
      const ex = EXCHANGE_BY_ID.get(id);
      expect(ex).toBeDefined();
      expect(ex?.authMethod).toBe("WALLET_ADDRESS");
      expect(ex?.secretRequired).toBe(false);
    }
  });
});
