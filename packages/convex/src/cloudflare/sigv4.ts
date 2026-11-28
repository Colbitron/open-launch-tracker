/**
 * AWS Signature Version 4, the signing R2's S3-compatible API takes, for a
 * request with no query string. Pure: the two hash functions come from the
 * caller (convex/cloudflareTarget.ts gives Web Crypto's), since src/ has
 * neither Web Crypto's nor Node's types.
 *
 * The steps are AWS's "Create a signed AWS API request" (IAM user guide,
 * https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html):
 * a canonical request, a string to sign naming its hash, a signing key
 * derived from the secret by four HMACs, and the signature over the string.
 */

/** The hashes signing needs, over UTF-8 text. */
export interface SigningHashes {
  /** SHA-256 of the text's UTF-8 bytes, as lowercase hexadecimal. */
  sha256Hex(text: string): Promise<string>;
  /** HMAC-SHA-256 of the text's UTF-8 bytes; a string key is its UTF-8 bytes. */
  hmacSha256(key: string | Uint8Array, text: string): Promise<Uint8Array>;
}

export interface SigningCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  /** R2 takes `auto`. */
  region: string;
  /** `s3` for R2. */
  service: string;
}

export interface RequestToSign {
  method: string;
  /** The path as sent, already encoded with `encodePath`. */
  encodedPath: string;
  /** Every header to sign, `host` and `x-amz-date` among them, in any case. */
  headers: Readonly<Record<string, string>>;
  /** The SHA-256 of the body, lowercase hexadecimal. */
  payloadSha256Hex: string;
}

export interface Signature {
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
  /** The value of the `Authorization` header. */
  authorization: string;
}

const ALGORITHM = "AWS4-HMAC-SHA256";

/** `ms` as SigV4's basic ISO 8601 time, such as `20150830T123600Z`. */
export function amzDate(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/**
 * A path encoded as S3 signs it: each segment percent-encoded once, every
 * byte but the unreserved `A-Z a-z 0-9 - . _ ~`, with `/` kept between
 * segments.
 */
export function encodePath(path: string): string {
  return path
    .split("/")
    .map((segment) =>
      encodeURIComponent(segment).replace(
        /[!'()*]/g,
        (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join("/");
}

export async function signRequest(
  request: RequestToSign,
  credentials: SigningCredentials,
  hashes: SigningHashes,
): Promise<Signature> {
  const headers = Object.entries(request.headers)
    .map(([name, value]) => [
      name.toLowerCase(),
      value.trim().replace(/ +/g, " "),
    ])
    .sort(([a = ""], [b = ""]) => (a < b ? -1 : a > b ? 1 : 0));
  const signedHeaders = headers.map(([name]) => name).join(";");
  const time = headers.find(([name]) => name === "x-amz-date")?.[1] ?? "";
  if (!/^\d{8}T\d{6}Z$/.test(time)) {
    throw new Error(
      "signRequest: the headers to sign need an x-amz-date such as 20150830T123600Z",
    );
  }
  const day = time.slice(0, 8);
  const scope = `${day}/${credentials.region}/${credentials.service}/aws4_request`;
  const canonicalRequest = [
    request.method,
    request.encodedPath,
    "",
    ...headers.map(([name, value]) => `${name ?? ""}:${value ?? ""}`),
    "",
    signedHeaders,
    request.payloadSha256Hex,
  ].join("\n");
  const stringToSign = [
    ALGORITHM,
    time,
    scope,
    await hashes.sha256Hex(canonicalRequest),
  ].join("\n");
  const key = await signingKey(credentials, day, hashes);
  const signature = hex(await hashes.hmacSha256(key, stringToSign));
  return {
    canonicalRequest,
    stringToSign,
    signature,
    authorization: `${ALGORITHM} Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/** The signing key for one day, region and service. */
export async function signingKey(
  credentials: SigningCredentials,
  day: string,
  hashes: SigningHashes,
): Promise<Uint8Array> {
  const dateKey = await hashes.hmacSha256(
    `AWS4${credentials.secretAccessKey}`,
    day,
  );
  const regionKey = await hashes.hmacSha256(dateKey, credentials.region);
  const serviceKey = await hashes.hmacSha256(regionKey, credentials.service);
  return await hashes.hmacSha256(serviceKey, "aws4_request");
}

export function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
