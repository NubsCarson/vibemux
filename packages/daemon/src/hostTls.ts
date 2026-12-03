// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { X509Certificate, createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { chmodSync, closeSync, constants as fsConstants, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import type { PairingInterfaceMap } from "./platform.ts";
import { assertRealpathContained } from "./worktrees.ts";

export const HOST_TLS_DIR_NAME = "tls";
export const HOST_TLS_CERT_FILE = "host-cert.pem";
export const HOST_TLS_KEY_FILE = "host-key.pem";
export const HOST_TLS_VALIDITY_DAYS = 365;
export const HOST_TLS_RENEW_THRESHOLD_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_BUFFER_MS = 5 * 60 * 1000;
const MAX_PEM_FILE_BYTES = 64 * 1024;
const VIRTUAL_NON_TAILSCALE_IFACE_RE =
  /^(?:utun|tun|tap|ppp|docker|br-|bridge|virbr|veth|vmnet|vboxnet|zt|wg|anpi|ap\d|awdl|llw|ipsec)/i;
const TAILSCALE_IFACE_RE = /^(?:tailscale|ts\d)/i;
const VALID_DNS_SAN_RE = /^(?:localhost|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)$/i;
const FINGERPRINT_STRIP_RE = /[:\s-]/g;
const FINGERPRINT_HEX_RE = /^[0-9A-F]{64}$/;
const DIGITS_ONLY_RE = /^\d+$/;
const IPV6_BRACKETS_RE = /^\[|\]$/g;
const IPV6_LOOPBACK_BYTES = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);

export interface HostTlsMaterial {
  readonly certPem: string;
  readonly keyPem: string;
  readonly certPath: string;
  readonly keyPath: string;
  readonly tlsFingerprintSha256: string;
  readonly dnsSans: readonly string[];
  readonly ipSans: readonly string[];
  readonly validFrom: string;
  readonly validTo: string;
  readonly regenerated: boolean;
}

export interface EnsureHostTlsOptions {
  readonly dataDir: string;
  readonly interfaces?: PairingInterfaceMap;
  readonly extraIpSans?: readonly string[];
  readonly extraDnsSans?: readonly string[];
  readonly commonName?: string;
  readonly validityDays?: number;
  readonly renewThresholdDays?: number;
  readonly now?: Date;
  readonly forceRegenerate?: boolean;
}

export interface GeneratedHostTlsCert {
  readonly certPem: string;
  readonly keyPem: string;
  readonly tlsFingerprintSha256: string;
  readonly dnsSans: readonly string[];
  readonly ipSans: readonly string[];
  readonly validFrom: string;
  readonly validTo: string;
}

export interface InspectedHostTlsCert {
  readonly tlsFingerprintSha256: string;
  readonly dnsSans: readonly string[];
  readonly ipSans: readonly string[];
  readonly validFrom: string;
  readonly validTo: string;
  readonly validFromMs: number;
  readonly validToMs: number;
}

/** @throws {never} */
export function parseTlsEnvFlag(raw: string | undefined): boolean {
  if (typeof raw !== "string") return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on";
}

/** @throws {never} */
export function normalizeTlsFingerprintSha256(raw: string | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(FINGERPRINT_STRIP_RE, "").toUpperCase();
  if (!FINGERPRINT_HEX_RE.test(cleaned)) return undefined;
  return cleaned;
}

export function computeCertDerSha256Fingerprint(certPemOrDer: string | Buffer): string {
  const x509 = new X509Certificate(certPemOrDer);
  return createHash("sha256").update(x509.raw).digest("hex").toUpperCase();
}

function parseIpv4Octets(ip: string): readonly [number, number, number, number] | undefined {
  const parts = ip.split(".");
  if (parts.length !== 4) return undefined;
  const nums = parts.map((part) => (DIGITS_ONLY_RE.test(part) ? Number(part) : -1));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return undefined;
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
}

function isTailscaleCgnat(octets: readonly [number, number, number, number]): boolean {
  return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

function isUnroutableIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224;
}

function encodeIpv4Bytes(ip: string): Buffer | undefined {
  const octets = parseIpv4Octets(ip);
  if (!octets) return undefined;
  return Buffer.from(octets);
}

function encodeIpv6Bytes(rawIp: string): Buffer | undefined {
  const zoneIdx = rawIp.indexOf("%");
  const stripped = (zoneIdx >= 0 ? rawIp.slice(0, zoneIdx) : rawIp).trim().toLowerCase();
  if (isIP(stripped) !== 6) return undefined;

  let expanded = stripped;
  const lastColon = expanded.lastIndexOf(":");
  if (lastColon >= 0 && expanded.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4Octets(expanded.slice(lastColon + 1));
    if (!v4) return undefined;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    expanded = `${expanded.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = expanded.split("::");
  if (halves.length > 2) return undefined;
  const left = halves[0] ? halves[0].split(":").filter((part) => part.length > 0) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter((part) => part.length > 0) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return undefined;

  const groups = [...left, ...Array.from({ length: missing }, () => "0"), ...right];
  if (groups.length !== 8) return undefined;
  const out = Buffer.alloc(16);
  for (let i = 0; i < 8; i += 1) {
    const val = Number.parseInt(groups[i] ?? "", 16);
    if (!Number.isInteger(val) || val < 0 || val > 0xffff) return undefined;
    out.writeUInt16BE(val, i * 2);
  }
  return out;
}

function encodeIpAddressBytes(ip: string): Buffer | undefined {
  const trimmed = ip.trim().replace(IPV6_BRACKETS_RE, "");
  const version = isIP(trimmed);
  if (version === 4) return encodeIpv4Bytes(trimmed);
  if (version === 6) return encodeIpv6Bytes(trimmed);
  return undefined;
}

function canonicalIpKey(ip: string): string | undefined {
  const bytes = encodeIpAddressBytes(ip);
  return bytes ? bytes.toString("hex") : undefined;
}

function normalizeDisplayIp(ip: string): string | undefined {
  const trimmed = ip.trim().replace(IPV6_BRACKETS_RE, "").toLowerCase();
  const version = isIP(trimmed);
  if (version === 4) return trimmed;
  if (version === 6) {
    const bytes = encodeIpv6Bytes(trimmed);
    if (!bytes) return undefined;
    if (bytes.equals(IPV6_LOOPBACK_BYTES)) {
      return "::1";
    }
    return trimmed;
  }
  return undefined;
}

/** @throws {never} */
export function collectHostTlsLanIpv4s(interfaces?: PairingInterfaceMap): readonly string[] {
  const ifaceMap: PairingInterfaceMap = interfaces ?? networkInterfaces();
  const ips = new Set<string>();
  for (const [ifaceName, entries] of Object.entries(ifaceMap)) {
    if (!entries) continue;
    const isTailscaleName = TAILSCALE_IFACE_RE.test(ifaceName);
    const isVirtualNonTs = !isTailscaleName && VIRTUAL_NON_TAILSCALE_IFACE_RE.test(ifaceName);
    for (const entry of entries) {
      if (entry.internal) continue;
      const isV4 = entry.family === "IPv4" || entry.family === 4;
      if (!isV4) continue;
      const octets = parseIpv4Octets(entry.address);
      if (!octets || isUnroutableIpv4(octets)) continue;
      if (isTailscaleCgnat(octets) || isTailscaleName || !isVirtualNonTs) {
        ips.add(entry.address);
      }
    }
  }
  return [...ips].sort();
}

function encodeDerLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const octets: number[] = [];
  let remaining = len;
  while (remaining > 0) {
    octets.unshift(remaining & 0xff);
    remaining = remaining >>> 8;
  }
  return Buffer.from([0x80 | octets.length, ...octets]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeDerLength(content.length), content]);
}

function derSeq(...items: readonly Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(...items: readonly Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}

function derInteger(raw: Buffer): Buffer {
  let trimmed = raw;
  while (trimmed.length > 1 && trimmed[0] === 0x00 && ((trimmed[1] ?? 0) & 0x80) === 0) {
    trimmed = trimmed.subarray(1);
  }
  if (((trimmed[0] ?? 0) & 0x80) !== 0) {
    trimmed = Buffer.concat([Buffer.from([0x00]), trimmed]);
  }
  return derTag(0x02, trimmed);
}

function derOid(oid: string): Buffer {
  const parts = oid.split(".").map((part) => Number.parseInt(part, 10));
  const out: number[] = [(parts[0] ?? 0) * 40 + (parts[1] ?? 0)];
  for (let i = 2; i < parts.length; i += 1) {
    let value = parts[i] ?? 0;
    const encoded: number[] = [value & 0x7f];
    value = value >>> 7;
    while (value > 0) {
      encoded.unshift((value & 0x7f) | 0x80);
      value = value >>> 7;
    }
    out.push(...encoded);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8String(value: string): Buffer {
  return derTag(0x0c, Buffer.from(value, "utf8"));
}

function derOctetString(value: Buffer): Buffer {
  return derTag(0x04, value);
}

function derBitString(value: Buffer, unusedBits = 0): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([unusedBits & 0x07]), value]));
}

function derTime(date: Date): Buffer {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const year = date.getUTCFullYear();
  const suffix = `${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  if (year >= 1950 && year < 2050) {
    return derTag(0x17, Buffer.from(`${String(year).slice(-2)}${suffix}`, "ascii"));
  }
  return derTag(0x18, Buffer.from(`${String(year)}${suffix}`, "ascii"));
}

function derExtension(oid: string, critical: boolean, valueDer: Buffer): Buffer {
  if (critical) {
    return derSeq(derOid(oid), derTag(0x01, Buffer.from([0xff])), derOctetString(valueDer));
  }
  return derSeq(derOid(oid), derOctetString(valueDer));
}

function buildSanExtensionDer(dnsSans: readonly string[], ipSans: readonly string[]): Buffer {
  const entries: Buffer[] = [];
  for (const dns of dnsSans) {
    entries.push(derTag(0x82, Buffer.from(dns, "ascii")));
  }
  for (const ip of ipSans) {
    const bytes = encodeIpAddressBytes(ip);
    if (bytes) {
      entries.push(derTag(0x87, bytes));
    }
  }
  return derSeq(...entries);
}

function formatPem(label: string, der: Buffer): string {
  const b64 = der.toString("base64");
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64));
  }
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

function normalizeSanSets(
  rawDnsSans: readonly string[],
  rawIpSans: readonly string[],
): { readonly dnsSans: readonly string[]; readonly ipSans: readonly string[] } {
  const dnsSet = new Set<string>(["localhost"]);
  for (const raw of rawDnsSans) {
    const cleaned = raw.trim().toLowerCase().replace(/\.+$/, "");
    if (cleaned.length > 0 && VALID_DNS_SAN_RE.test(cleaned)) {
      dnsSet.add(cleaned);
    }
  }
  const ipByCanonical = new Map<string, string>();
  for (const raw of ["127.0.0.1", "::1", ...rawIpSans]) {
    const key = canonicalIpKey(raw);
    const display = normalizeDisplayIp(raw);
    if (key && display && !ipByCanonical.has(key)) {
      ipByCanonical.set(key, display);
    }
  }
  return {
    dnsSans: [...dnsSet].sort(),
    ipSans: [...ipByCanonical.values()].sort(),
  };
}

export function generateSelfSignedHostTlsCert(options?: {
  readonly dnsSans?: readonly string[];
  readonly ipSans?: readonly string[];
  readonly commonName?: string;
  readonly validityDays?: number;
  readonly now?: Date;
}): GeneratedHostTlsCert {
  const { dnsSans, ipSans } = normalizeSanSets(options?.dnsSans ?? [], options?.ipSans ?? []);
  const validityDays = Math.max(1, Math.min(397, Math.trunc(options?.validityDays ?? HOST_TLS_VALIDITY_DAYS)));
  const now = options?.now ?? new Date();
  const notBefore = new Date(now.getTime() - CLOCK_SKEW_BUFFER_MS);
  const notAfter = new Date(now.getTime() + validityDays * MS_PER_DAY);
  const commonName = (options?.commonName?.trim() || "Vibemux Local Host").slice(0, 64);

  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spkiDer = publicKey.export({ type: "spki", format: "der" });
  const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

  const serial = randomBytes(16);
  serial[0] = (serial[0] ?? 1) & 0x7f;
  if (serial[0] === 0) serial[0] = 1;

  const sigAlgDer = derSeq(derOid("1.2.840.10045.4.3.2"));
  const dnDer = derSeq(
    derSet(derSeq(derOid("2.5.4.10"), derUtf8String("Vibemux"))),
    derSet(derSeq(derOid("2.5.4.3"), derUtf8String(commonName))),
  );
  const skiHash = createHash("sha256").update(spkiDer).digest().subarray(0, 20);
  const extensionsDer = derTag(
    0xa3,
    derSeq(
      derExtension("2.5.29.19", true, derSeq()),
      derExtension("2.5.29.15", true, derBitString(Buffer.from([0x80]), 7)),
      derExtension("2.5.29.37", false, derSeq(derOid("1.3.6.1.5.5.7.3.1"))),
      derExtension("2.5.29.14", false, derOctetString(skiHash)),
      derExtension("2.5.29.17", false, buildSanExtensionDer(dnsSans, ipSans)),
    ),
  );
  const tbsCertDer = derSeq(
    derTag(0xa0, derInteger(Buffer.from([2]))),
    derInteger(serial),
    sigAlgDer,
    dnDer,
    derSeq(derTime(notBefore), derTime(notAfter)),
    dnDer,
    spkiDer,
    extensionsDer,
  );
  const signatureDer = sign("sha256", tbsCertDer, { key: privateKey, dsaEncoding: "der" });
  const certDer = derSeq(tbsCertDer, sigAlgDer, derBitString(signatureDer, 0));
  const certPem = formatPem("CERTIFICATE", certDer);
  const inspected = inspectHostTlsCertificate(certPem);
  return {
    certPem,
    keyPem,
    tlsFingerprintSha256: inspected.tlsFingerprintSha256,
    dnsSans: inspected.dnsSans,
    ipSans: inspected.ipSans,
    validFrom: inspected.validFrom,
    validTo: inspected.validTo,
  };
}

function parseSubjectAltNames(rawSan: string | undefined): {
  readonly dnsSans: readonly string[];
  readonly ipSans: readonly string[];
} {
  const dnsSet = new Set<string>();
  const ipByCanonical = new Map<string, string>();
  if (!rawSan) return { dnsSans: [], ipSans: [] };
  for (const part of rawSan.split(",")) {
    const trimmed = part.trim();
    if (trimmed.startsWith("DNS:")) {
      const dns = trimmed.slice("DNS:".length).trim().toLowerCase();
      if (dns.length > 0) dnsSet.add(dns);
    } else if (trimmed.startsWith("IP Address:")) {
      const rawIp = trimmed.slice("IP Address:".length).trim();
      const key = canonicalIpKey(rawIp);
      const display = normalizeDisplayIp(rawIp);
      if (key && display && !ipByCanonical.has(key)) {
        ipByCanonical.set(key, display);
      }
    }
  }
  return {
    dnsSans: [...dnsSet].sort(),
    ipSans: [...ipByCanonical.values()].sort(),
  };
}

function inspectParsedX509(x509: X509Certificate): InspectedHostTlsCert {
  const { dnsSans, ipSans } = parseSubjectAltNames(x509.subjectAltName);
  const tlsFingerprintSha256 = createHash("sha256").update(x509.raw).digest("hex").toUpperCase();
  return {
    tlsFingerprintSha256,
    dnsSans,
    ipSans,
    validFrom: x509.validFrom,
    validTo: x509.validTo,
    validFromMs: Date.parse(x509.validFrom),
    validToMs: Date.parse(x509.validTo),
  };
}

export function inspectHostTlsCertificate(certPem: string): InspectedHostTlsCert {
  return inspectParsedX509(new X509Certificate(certPem));
}

function setsEqual(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function readRegularPemFile(filePath: string, allowedDir: string): string | undefined {
  try {
    const stat = lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_PEM_FILE_BYTES) return undefined;
    const safePath = assertRealpathContained(filePath, [allowedDir]);
    return readFileSync(safePath, "utf8");
  } catch {
    return undefined;
  }
}

function lstatIfExists(targetPath: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(targetPath);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

function assertSafeTlsTargetFile(filePath: string): void {
  const existing = lstatIfExists(filePath);
  if (existing?.isSymbolicLink()) {
    throw new Error(`Refusing symlink TLS file at ${filePath}`);
  }
  if (existing && !existing.isFile()) {
    throw new Error(`Refusing non-regular TLS file at ${filePath}`);
  }
}

function writeFileAtomicallyNoFollow(filePath: string, allowedDir: string, content: string, mode: number): void {
  assertSafeTlsTargetFile(filePath);
  assertRealpathContained(filePath, [allowedDir]);
  const tmpPath = `${filePath}.${String(process.pid)}.${randomBytes(6).toString("hex")}.tmp`;
  const flags =
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0);
  const fd = openSync(tmpPath, flags, mode);
  try {
    writeFileSync(fd, content, "utf8");
  } catch (error: unknown) {
    closeSync(fd);
    rmSync(tmpPath, { force: true });
    throw error;
  }
  closeSync(fd);
  try {
    chmodSync(tmpPath, mode);
    renameSync(tmpPath, filePath);
    chmodSync(filePath, mode);
  } catch (error: unknown) {
    rmSync(tmpPath, { force: true });
    throw error;
  }
}

function isPersistedCertReusable(
  certPem: string,
  keyPem: string,
  expectedDnsSans: readonly string[],
  expectedIpSans: readonly string[],
  nowMs: number,
  renewThresholdMs: number,
): InspectedHostTlsCert | undefined {
  try {
    const x509 = new X509Certificate(certPem);
    const privKey = createPrivateKey(keyPem);
    if (privKey.asymmetricKeyType !== "ec" || x509.publicKey.asymmetricKeyType !== "ec") return undefined;
    if (!x509.checkPrivateKey(privKey)) return undefined;
    if (!x509.verify(x509.publicKey)) return undefined;
    const inspected = inspectParsedX509(x509);
    if (!Number.isFinite(inspected.validFromMs) || !Number.isFinite(inspected.validToMs)) return undefined;
    if (inspected.validFromMs > nowMs + CLOCK_SKEW_BUFFER_MS) return undefined;
    if (inspected.validToMs - nowMs < renewThresholdMs) return undefined;
    const actualIpKeys = inspected.ipSans.map((ip) => canonicalIpKey(ip) ?? ip).sort();
    const expectedIpKeys = expectedIpSans.map((ip) => canonicalIpKey(ip) ?? ip).sort();
    if (!setsEqual(inspected.dnsSans, expectedDnsSans)) return undefined;
    if (!setsEqual(actualIpKeys, expectedIpKeys)) return undefined;
    return inspected;
  } catch {
    return undefined;
  }
}

export function ensurePersistentHostTlsMaterial(options: EnsureHostTlsOptions): HostTlsMaterial {
  const rootDir = resolve(options.dataDir);
  mkdirSync(rootDir, { recursive: true, mode: 0o700 });
  chmodSync(rootDir, 0o700);

  const tlsDir = join(rootDir, HOST_TLS_DIR_NAME);
  const dirStat = lstatIfExists(tlsDir);
  if (dirStat !== undefined) {
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new Error(`Refusing non-directory or symlink TLS directory at ${tlsDir}`);
    }
  } else {
    mkdirSync(tlsDir, { recursive: true, mode: 0o700 });
  }
  chmodSync(tlsDir, 0o700);
  const safeTlsDir = assertRealpathContained(tlsDir, [rootDir]);

  const certPath = join(safeTlsDir, HOST_TLS_CERT_FILE);
  const keyPath = join(safeTlsDir, HOST_TLS_KEY_FILE);
  assertSafeTlsTargetFile(keyPath);
  assertSafeTlsTargetFile(certPath);
  const lanIps = collectHostTlsLanIpv4s(options.interfaces);
  const expected = normalizeSanSets(options.extraDnsSans ?? [], [...lanIps, ...(options.extraIpSans ?? [])]);
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const renewThresholdDays = Math.max(1, options.renewThresholdDays ?? HOST_TLS_RENEW_THRESHOLD_DAYS);
  const renewThresholdMs = renewThresholdDays * MS_PER_DAY;

  if (!options.forceRegenerate) {
    const existingCert = readRegularPemFile(certPath, safeTlsDir);
    const existingKey = readRegularPemFile(keyPath, safeTlsDir);
    if (existingCert && existingKey) {
      const reused = isPersistedCertReusable(
        existingCert,
        existingKey,
        expected.dnsSans,
        expected.ipSans,
        nowMs,
        renewThresholdMs,
      );
      if (reused) {
        chmodSync(keyPath, 0o600);
        return {
          certPem: existingCert,
          keyPem: existingKey,
          certPath,
          keyPath,
          tlsFingerprintSha256: reused.tlsFingerprintSha256,
          dnsSans: reused.dnsSans,
          ipSans: reused.ipSans,
          validFrom: reused.validFrom,
          validTo: reused.validTo,
          regenerated: false,
        };
      }
    }
  }

  const generated = generateSelfSignedHostTlsCert({
    dnsSans: expected.dnsSans,
    ipSans: expected.ipSans,
    commonName: options.commonName,
    validityDays: options.validityDays,
    now,
  });
  writeFileAtomicallyNoFollow(keyPath, safeTlsDir, generated.keyPem, 0o600);
  writeFileAtomicallyNoFollow(certPath, safeTlsDir, generated.certPem, 0o644);
  return {
    certPem: generated.certPem,
    keyPem: generated.keyPem,
    certPath,
    keyPath,
    tlsFingerprintSha256: generated.tlsFingerprintSha256,
    dnsSans: generated.dnsSans,
    ipSans: generated.ipSans,
    validFrom: generated.validFrom,
    validTo: generated.validTo,
    regenerated: true,
  };
}
