// spec/core/resume.md, "Per-pane OSC 7577 tokens are branded secrets with redacted display and dedicated PTY-env egress"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import * as Schema from "effect/Schema";
import {
  Resume,
  declassifyOsc7577TokenRedacted,
  verifyWithOsc7577Token,
  withPtyEnvToken,
  type SecretOsc7577Token,
} from "@vibemux/core";

export const OSC7577_TOKEN_ENV = "OSC7577_TOKEN";
export const OSC7577_TOKEN_MIN_LEN = 22;
export const OSC7577_TOKEN_MAX_LEN = 64;
export const OSC7577_TOKEN_BYTES = 24;

const OSC7577_TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;
const OSC7577_MAC_HEX_RE = /^[0-9a-f]{64}$/;
const decodeSecretOsc7577Token = Schema.decodeUnknownSync(Resume.Schemas.SecretOsc7577Token);

export function generateOsc7577Token(): string {
  return randomBytes(OSC7577_TOKEN_BYTES).toString("base64url");
}

export function isValidOsc7577Token(token: string): boolean {
  return OSC7577_TOKEN_RE.test(token);
}

export function sealOsc7577Token(rawToken: string): SecretOsc7577Token {
  return decodeSecretOsc7577Token(rawToken);
}

export function generateSecretOsc7577Token(): SecretOsc7577Token {
  return sealOsc7577Token(generateOsc7577Token());
}

export function redactOsc7577Token(token: SecretOsc7577Token): string {
  return declassifyOsc7577TokenRedacted(token);
}

export function withOsc7577PtyEnv<R>(
  token: SecretOsc7577Token,
  sink: (env: { readonly OSC7577_TOKEN: string }) => R,
): R {
  return withPtyEnvToken(token, sink);
}

export function computeOsc7577Mac(bodyBeforeColonMac: string, token: string): string {
  return createHash("sha256")
    .update(bodyBeforeColonMac, "utf8")
    .update(":", "utf8")
    .update(token, "utf8")
    .digest("hex");
}

export function verifyOsc7577Mac(bodyBeforeColonMac: string, macHex: string, token: string): boolean {
  if (!OSC7577_MAC_HEX_RE.test(macHex) || token.length === 0) {
    return false;
  }
  const expected = createHash("sha256")
    .update(bodyBeforeColonMac, "utf8")
    .update(":", "utf8")
    .update(token, "utf8")
    .digest();
  const actual = Buffer.from(macHex, "hex");
  if (expected.length !== actual.length) {
    return false;
  }
  return timingSafeEqual(expected, actual);
}

export function verifyOsc7577MacWithSecret(
  bodyBeforeColonMac: string,
  macHex: string,
  token: SecretOsc7577Token,
): boolean {
  return verifyWithOsc7577Token(token, (rawToken) => verifyOsc7577Mac(bodyBeforeColonMac, macHex, rawToken));
}

export class Osc7577TokenVault {
  private readonly tokens = new Map<string, SecretOsc7577Token>();

  mint(sessionId: string): string {
    const rawToken = generateOsc7577Token();
    this.tokens.set(sessionId, sealOsc7577Token(rawToken));
    return rawToken;
  }

  mintSecret(sessionId: string): SecretOsc7577Token {
    const token = generateSecretOsc7577Token();
    this.tokens.set(sessionId, token);
    return token;
  }

  has(sessionId: string): boolean {
    return this.tokens.has(sessionId);
  }

  redacted(sessionId: string): string | null {
    const token = this.tokens.get(sessionId);
    return token === undefined ? null : declassifyOsc7577TokenRedacted(token);
  }

  withPtyEnv<R>(sessionId: string, sink: (env: { readonly OSC7577_TOKEN: string }) => R): R | undefined {
    const token = this.tokens.get(sessionId);
    if (token === undefined) return undefined;
    return withPtyEnvToken(token, sink);
  }

  verify(sessionId: string, bodyBeforeColonMac: string, macHex: string): boolean {
    const token = this.tokens.get(sessionId);
    if (token === undefined) return false;
    return verifyOsc7577MacWithSecret(bodyBeforeColonMac, macHex, token);
  }

  revoke(sessionId: string): void {
    this.tokens.delete(sessionId);
  }

  clear(): void {
    this.tokens.clear();
  }

  toJSON(): { readonly activeSessions: number } {
    return { activeSessions: this.tokens.size };
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return `Osc7577TokenVault(activeSessions=${String(this.tokens.size)})`;
  }
}
