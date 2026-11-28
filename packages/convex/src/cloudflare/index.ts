/**
 * Writing a published file to R2 through its S3-compatible API and purging
 * its address from Cloudflare's cache: the settings, the SigV4 signing,
 * the requests' shapes, the cache lifetimes and how each answer is read.
 * The requests are made in convex/cloudflareTarget.ts, which the probe and
 * the publisher call, both run by hand; nothing is scheduled.
 */
export {
  cacheControlFor,
  isPreconditionFailed,
  keyRefused,
  PUBLISHED_FILE_CONTENT_TYPE,
  publishedAddress,
  purgeAccepted,
  purgedCopies,
  purgeRequest,
  putObjectRequest,
  s3ErrorCode,
  STATUS_FILE_MAX_AGE_S,
  STATUS_FILE_STALE_WHILE_REVALIDATE_S,
  SOURCES_FILE_MAX_AGE_S,
  type PreparedRequest,
  type PublishedFileKind,
  type WrittenFileKind,
} from "./requests";
export {
  CLOUDFLARE_API_BASE_URL,
  CLOUDFLARE_API_ORIGIN,
  CLOUDFLARE_PURGE_TOKEN,
  CLOUDFLARE_ZONE_ID,
  isLoopbackOrigin,
  MAX_SITE_ORIGINS,
  PUBLISHED_FILES_ORIGIN,
  R2_ACCESS_KEY_ID,
  R2_ACCOUNT_ID,
  R2_BUCKET,
  R2_ENDPOINT,
  R2_SECRET_ACCESS_KEY,
  r2EndpointOf,
  readCloudflareSettings,
  SITE_ORIGINS,
  type CloudflareSettings,
  type CloudflareSettingsRead,
} from "./settings";
export {
  amzDate,
  encodePath,
  hex,
  signingKey,
  signRequest,
  type RequestToSign,
  type Signature,
  type SigningCredentials,
  type SigningHashes,
} from "./sigv4";
