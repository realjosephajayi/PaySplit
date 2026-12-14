/**
 * AES-256-GCM for identity numbers at rest (FR-05, FR-26). The key is 32
 * random bytes, base64, from KYC_ENCRYPTION_KEY. Output is
 * `v1.<iv>.<tag>.<ciphertext>` in base64url, so a tampered value fails to open.
 */
import type { SecretBox } from "@paysplit/core";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function createSecretBox(base64Key: string): SecretBox {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) throw new Error("KYC_ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32).");
  return {
    seal(plaintext) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
    },
    open(sealed) {
      const [version, iv, tag, ciphertext] = sealed.split(".");
      if (version !== "v1" || !iv || !tag || !ciphertext) throw new Error("Unrecognised sealed value.");
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
    },
  };
}
