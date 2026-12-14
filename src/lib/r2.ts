import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command, ListPartsCommand, HeadObjectCommand, CopyObjectCommand, CreateMultipartUploadCommand, UploadPartCommand, CompleteMultipartUploadCommand, AbortMultipartUploadCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// Cloudflare account IDs are exactly 32 hex characters. Anything else cannot
// address a real account, and the S3 endpoint it produces fails the TLS
// handshake at Cloudflare's edge (`sslv3 alert handshake failure`) — a
// signature mismatch never even gets that far. Rejecting the shape here is what
// turns "Connection error. Check your connection and try again." into a 503.
const R2_ACCOUNT_ID_PATTERN = /^[0-9a-f]{32}$/i;

// R2 bucket names: 3-63 chars, lowercase alphanumerics with internal dashes.
const R2_BUCKET_NAME_PATTERN = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

// Values shipped in .env.example and DEPLOYMENT.md as
// fill-in-the-blank. They are non-empty, so every truthiness check treats them
// as configured and the failure only surfaces as an opaque network error much
// later in the export pipeline.
const PLACEHOLDER_LITERALS = new Set([
  'your_account_id',
  'your-account-id',
  'your-cloudflare-account',
  'your-bucket-name',
  'your-access-key-id',
  'your-access-key',
  'your-secret-access-key',
  'your-secret-key',
  'placeholder',
  'changeme',
  'change-me',
  'replace-me',
  'replace_me',
  'todo',
  'tbd',
  'xxx',
]);

// Substring form, used only for the two credential values. A high-entropy key
// cannot contain these, whereas a bucket name legitimately can ("*-example-*"),
// so the bucket is matched against the exact set instead.
const PLACEHOLDER_SUBSTRING =
  /(your[_-]|xxx+|placeholder|changeme|change[_-]?me|replace[_-]?me|insert[_-]?here|dummy|example|todo|tbd|<[^>]*>|\$\{)/i;

function readConfigValue(name: string): string | undefined {
  const raw = process.env[name];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isUsableCredential(value: string | undefined): boolean {
  return !!value && !/\s/.test(value) && !PLACEHOLDER_SUBSTRING.test(value);
}

function isUsableBucketName(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.toLowerCase();
  if (PLACEHOLDER_LITERALS.has(normalized)) return false;
  if (PLACEHOLDER_LITERALS.has(normalized.replace(/[_-]/g, ''))) return false;
  return true;
}

/**
 * Returns a short, human-readable reason R2 is unusable, or null when the
 * configuration is well-formed. Callers surface this instead of a generic
 * "Storage not configured" so a misconfigured environment is self-describing.
 */
export function getR2ConfigurationError(): string | null {
  const accountId = readConfigValue('R2_ACCOUNT_ID');
  if (!accountId) return 'R2_ACCOUNT_ID is not set';
  if (PLACEHOLDER_LITERALS.has(accountId.toLowerCase())) return 'R2_ACCOUNT_ID is still a placeholder value';
  if (!R2_ACCOUNT_ID_PATTERN.test(accountId)) return 'R2_ACCOUNT_ID must be a 32-character Cloudflare account ID';

  const accessKeyId = readConfigValue('R2_ACCESS_KEY_ID');
  if (!accessKeyId) return 'R2_ACCESS_KEY_ID is not set';
  if (!isUsableCredential(accessKeyId)) return 'R2_ACCESS_KEY_ID is not a usable credential';

  const secretAccessKey = readConfigValue('R2_SECRET_ACCESS_KEY');
  if (!secretAccessKey) return 'R2_SECRET_ACCESS_KEY is not set';
  if (!isUsableCredential(secretAccessKey)) return 'R2_SECRET_ACCESS_KEY is not a usable credential';

  const bucket = readConfigValue('R2_BUCKET_NAME');
  if (!bucket) return 'R2_BUCKET_NAME is not set';
  if (!isUsableBucketName(bucket)) return 'R2_BUCKET_NAME is still a placeholder value';
  if (!R2_BUCKET_NAME_PATTERN.test(bucket)) return 'R2_BUCKET_NAME is not a valid R2 bucket name';

  return null;
}

export function isR2Configured(): boolean {
  return getR2ConfigurationError() === null;
}

function getR2Client(): S3Client | null {
  const configError = getR2ConfigurationError();
  if (configError) return null;

  return new S3Client({
    region: 'auto',
    endpoint: `https://${readConfigValue('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
    // R2 has no virtual-hosted-style endpoint. Since @aws-sdk/client-s3 v3.729
    // the SDK defaults this to false and would emit
    // https://<bucket>.<account>.r2.cloudflarestorage.com/... — a host that does
    // not exist, so every presigned URL 403s/handshake-fails at the browser.
    forcePathStyle: true,
    // Since v3.729 the SDK computes a CRC32 at signing time and pins it into
    // presigned URLs (x-amz-checksum-crc32 of the empty body plus
    // x-amz-sdk-checksum-algorithm). R2's S3 API does not implement any of the
    // x-amz-checksum-* parameters and rejects the request outright, so uploads
    // must only carry a checksum when the operation explicitly requires one.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: readConfigValue('R2_ACCESS_KEY_ID') as string,
      secretAccessKey: readConfigValue('R2_SECRET_ACCESS_KEY') as string,
    },
  });
}

function requireR2Client(): S3Client {
  const client = getR2Client();
  if (!client) throw new Error(`R2 not configured: ${getR2ConfigurationError()}`);
  return client;
}

function getBucketName(): string {
  const bucket = readConfigValue('R2_BUCKET_NAME');
  if (!bucket) throw new Error('R2_BUCKET_NAME is not configured');
  return bucket;
}

export async function uploadRecording(
  key: string,
  blob: Blob,
  metadata: Record<string, string>
): Promise<void> {
  const client = requireR2Client();

  const bucket = getBucketName();

  // The SDK streams a Blob body directly — no arrayBuffer()/Uint8Array
  // copies, so a multi-GB master recording is never fully resident in memory.
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: blob,
    ContentType: blob.type || 'video/webm',
    Metadata: metadata,
  });

  await client.send(command);
}

export async function getSignedDownloadUrl(
  key: string,
  expiresIn: number = 3600
): Promise<string> {
  const client = requireR2Client();

  const bucket = getBucketName();

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
  });

  return getSignedUrl(client, command, { expiresIn });
}

export async function deleteRecording(key: string): Promise<void> {
  const client = requireR2Client();

  const bucket = getBucketName();

  const command = new DeleteObjectCommand({
    Bucket: bucket,
    Key: key,
  });

  await client.send(command);
}

export async function deleteFile(key: string): Promise<void> {
  return deleteRecording(key);
}

export async function getSignedUploadUrl(
  key: string,
  contentType: string = 'video/mp4',
  expiresIn: number = 900
): Promise<string> {
  const client = requireR2Client();
  const bucket = getBucketName();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
  });
  return getSignedUrl(client, command, { expiresIn });
}

export async function copyRecording(sourceKey: string, destinationKey: string, sourceETag: string): Promise<void> {
  const client = requireR2Client();
  const bucket = getBucketName();
  const encodedSourceKey = sourceKey.split('/').map(encodeURIComponent).join('/');
  await client.send(new CopyObjectCommand({
    Bucket: bucket,
    Key: destinationKey,
    CopySource: `${bucket}/${encodedSourceKey}`,
    CopySourceIfMatch: sourceETag,
    MetadataDirective: 'COPY',
  }));
}

export async function headObject(key: string): Promise<{ size: number; contentType?: string; eTag?: string } | null> {
  const client = requireR2Client();
  const bucket = getBucketName();
  try {
    const command = new HeadObjectCommand({ Bucket: bucket, Key: key });
    const result = await client.send(command);
    return { size: result.ContentLength || 0, contentType: result.ContentType, eTag: result.ETag };
  } catch (e: unknown) {
    if (e instanceof Error && (e.name === 'NotFound' || (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404)) return null;
    throw e;
  }
}

/**
 * Phase 3 — reads a byte range of a private object (S3 `Range` GET).
 *
 * This is what lets artifact verification parse a stored MP4 without ever
 * buffering the whole artifact: the caller requests 8-byte box headers, the
 * 16 KiB head probe, and the moov box — never the up-to-2 GiB mdat payload.
 *
 * `ifMatch` pins the read to the exact ETag returned by `headObject`, so an
 * object swapped between HeadObject and the range GET fails the precondition
 * (throwing, i.e. retryable) instead of verifying bytes from a different
 * object. Returns null when the object no longer exists; any other failure
 * propagates so callers can distinguish "artifact invalid" from "read
 * unavailable".
 */
export async function getObjectRange(
  key: string,
  start: number,
  endInclusive: number,
  ifMatch?: string,
): Promise<Uint8Array | null> {
  const client = requireR2Client();
  const bucket = getBucketName();
  try {
    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      Range: `bytes=${start}-${endInclusive}`,
      ...(ifMatch ? { IfMatch: ifMatch } : {}),
    });
    const result = await client.send(command);
    const bytes = await result.Body?.transformToByteArray();
    if (!bytes) return null;
    return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  } catch (e: unknown) {
    if (e instanceof Error && (e.name === 'NotFound' || e.name === 'NoSuchKey' || (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404)) return null;
    throw e;
  }
}

export function generateExportKey(userId: string): string {
  const uuid = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `exports/${userId}/${uuid}.mp4`;
}

export function generateExportStagingKey(userId: string, jobId: string): string {
  // Staging uses exports/ prefix so the browser PUT is covered by the production
  // CORS policy (which only allows exports/*). The staging key is still
  // distinguishable by the -staging suffix; /api/exports/complete only finalizes
  // keys matching this exact pattern pinned on the job row.
  return `exports/${userId}/${jobId}-staging.mp4`;
}

export function generateFinalExportKey(userId: string, jobId: string): string {
  return `exports/${userId}/${jobId}.mp4`;
}

export async function listUserRecordings(
  prefix: string
): Promise<Array<{ key: string; size: number; lastModified: Date }>> {
  const client = requireR2Client();

  const bucket = getBucketName();

  // Paginate: a single call returns at most 1000 objects, and callers (notably
  // the account-deletion purge) must see every object under the prefix.
  const out: Array<{ key: string; size: number; lastModified: Date }> = [];
  let token: string | undefined;
  do {
    const response = await client.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      ContinuationToken: token,
    }));
    for (const item of response.Contents || []) {
      out.push({
        key: item.Key || '',
        size: item.Size || 0,
        lastModified: item.LastModified || new Date(),
      });
    }
    token = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (token);
  return out;
}

const ALLOWED_UPLOAD_EXTENSIONS = ['webm', 'mp4'];

export function generateRecordingKey(
  userId: string,
  extension: string
): string {
  if (!ALLOWED_UPLOAD_EXTENSIONS.includes(extension)) {
    throw new Error(`Invalid extension: ${extension}`);
  }
  const uuid = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `recordings/${userId}/${uuid}.${extension}`;
}

const MEDIA_ASSET_EXTENSIONS = [
  'mp4', 'webm', 'mov', 'mkv', 'avi',
  // No 'svg': served as image/svg+xml it executes script (stored-XSS vector
  // on the storage domain). If SVG assets ever become a requirement, serve
  // them with Content-Disposition: attachment instead of re-adding them here.
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'avif',
  'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac',
];

export function generateMediaAssetKey(userId: string, extension: string): string {
  const ext = extension.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!MEDIA_ASSET_EXTENSIONS.includes(ext)) {
    throw new Error(`Invalid media extension: ${extension}`);
  }
  const uuid = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `media/${userId}/${uuid}.${ext}`;
}

export function isAllowedMediaAssetExtension(extension: string): boolean {
  return MEDIA_ASSET_EXTENSIONS.includes(extension.toLowerCase().replace(/[^a-z0-9]/g, ''));
}

export interface MultipartPart {
  PartNumber: number;
  ETag: string;
}

// Shared multipart sizing for every direct-to-R2 upload path (media assets and
// export staging alike). Keeping them here prevents the two presign routes from
// drifting apart: a single presigned PUT dies when the transfer outlives its
// 15-minute expiry, which on a slow uplink every real recording does. 8 MB
// parts keep the per-part count modest (2 GiB / 8 MB = 256 parts, far under
// R2's 10,000-part limit) while letting clients show progress and retry
// individual failures. Part URLs outlive the whole transfer.
export const MULTIPART_THRESHOLD_BYTES = 16 * 1024 * 1024;
// 16 MB parts (instead of 8 MB) halve the request count for a large recording,
// so fewer round-trips are needed and each part streams long enough to fill the
// link; 2 GiB / 16 MB = 128 parts, still far under R2's limit. Uploads also run
// 4 parts in parallel (see uploadBlobParts), which keeps the pipe saturated.
export const MULTIPART_PART_SIZE_BYTES = 16 * 1024 * 1024;
export const MULTIPART_PART_URL_EXPIRY_SECONDS = 6 * 60 * 60;

/**
 * Multipart upload support. Large assets (recordings run to hundreds of MB)
 * cannot finish inside a single presigned PUT on a slow uplink — the signed
 * URL expires mid-transfer and the browser shows one indistinguishable,
 * unprogressable request. Splitting into parts lets the client upload with
 * per-part progress, retry individual failures, and take longer than any
 * single URL lifetime, since each part URL carries its own expiry.
 */

export async function createMultipartUpload(key: string, contentType: string): Promise<string> {
  const client = requireR2Client();
  const bucket = getBucketName();
  const response = await client.send(new CreateMultipartUploadCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
  }));
  if (!response.UploadId) throw new Error('R2 did not return an upload id');
  return response.UploadId;
}

export async function signUploadPartUrl(
  key: string,
  uploadId: string,
  partNumber: number,
  expiresIn: number = 21600,
): Promise<string> {
  const client = requireR2Client();
  const bucket = getBucketName();
  return getSignedUrl(client, new UploadPartCommand({
    Bucket: bucket,
    Key: key,
    PartNumber: partNumber,
    UploadId: uploadId,
  }), { expiresIn });
}

export async function completeMultipartUpload(key: string, uploadId: string, parts: MultipartPart[]): Promise<void> {
  const client = requireR2Client();
  const bucket = getBucketName();
  await client.send(new CompleteMultipartUploadCommand({
    Bucket: bucket,
    Key: key,
    UploadId: uploadId,
    MultipartUpload: { Parts: parts },
  }));
}

/**
 * Lists every uploaded part of a multipart upload, ordered by part number.
 * The browser cannot read part ETags (they are not a CORS-exposed header), so
 * the server assembles the upload from what R2 actually holds instead of
 * trusting the client to report them.
 */
export async function listMultipartParts(key: string, uploadId: string): Promise<MultipartPart[]> {
  const client = requireR2Client();
  const bucket = getBucketName();
  const parts: MultipartPart[] = [];
  let partNumberMarker: string | undefined;
  do {
    const response = await client.send(new ListPartsCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
      ...(partNumberMarker !== undefined ? { PartNumberMarker: partNumberMarker } : {}),
    }));
    for (const part of response.Parts ?? []) {
      if (typeof part.PartNumber === 'number' && part.ETag) {
        parts.push({ PartNumber: part.PartNumber, ETag: part.ETag });
      }
    }
    partNumberMarker = response.IsTruncated ? response.NextPartNumberMarker : undefined;
  } while (partNumberMarker !== undefined);
  return parts.sort((a, b) => a.PartNumber - b.PartNumber);
}

export async function abortMultipartUpload(key: string, uploadId: string): Promise<void> {
  const client = requireR2Client();
  const bucket = getBucketName();
  await client.send(new AbortMultipartUploadCommand({
    Bucket: bucket,
    Key: key,
    UploadId: uploadId,
  }));
}
