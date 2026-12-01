import {
  GetObjectCommand,
  HeadObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const region = process.env.AWS_REGION || process.env.S3_REGION || "ap-southeast-2";
const endpoint = process.env.S3_ENDPOINT || undefined;
const credentials = process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY
  ? { accessKeyId: process.env.S3_ACCESS_KEY, secretAccessKey: process.env.S3_SECRET_KEY }
  : undefined;
const commonConfig = {
  region,
  ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
  ...(credentials ? { credentials } : {})
};

export const objectStorage = new S3Client(commonConfig);
const presignEndpoint = process.env.S3_PRESIGN_ENDPOINT || endpoint;
export const presignStorage = presignEndpoint === endpoint
  ? objectStorage
  : new S3Client({ ...commonConfig, endpoint: presignEndpoint, forcePathStyle: true });

export function getBucketName() {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new Error("S3_BUCKET is required");
  return bucket;
}

export async function createUploadUrl(key, contentType = "application/zip") {
  return getSignedUrl(
    presignStorage,
    new PutObjectCommand({ Bucket: getBucketName(), Key: key, ContentType: contentType }),
    { expiresIn: 900 }
  );
}

export async function promoteUpload(sourceKey, destinationKey) {
  const bucket = getBucketName();
  await objectStorage.send(new CopyObjectCommand({
    Bucket: bucket,
    Key: destinationKey,
    CopySource: `${bucket}/${sourceKey}`,
    MetadataDirective: "REPLACE",
    ContentType: "application/zip"
  }));
}

export async function deleteObject(key) {
  if (!key) return;
  await objectStorage.send(new DeleteObjectCommand({ Bucket: getBucketName(), Key: key }));
}

export async function createDownloadUrl(key, filename) {
  return getSignedUrl(
    presignStorage,
    new GetObjectCommand({
      Bucket: getBucketName(),
      Key: key,
      ResponseContentType: "application/zip",
      ResponseContentDisposition: `attachment; filename="${filename}"`
    }),
    { expiresIn: 900 }
  );
}

export async function verifyZipObject(key, maximumBytes = 500 * 1024 * 1024) {
  const bucket = getBucketName();
  const head = await objectStorage.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  if (!Number.isFinite(head.ContentLength) || head.ContentLength < 4 || head.ContentLength > maximumBytes) {
    const error = new Error("ZIP object has an invalid size");
    error.statusCode = head.ContentLength > maximumBytes ? 413 : 400;
    error.code = head.ContentLength > maximumBytes ? "UPLOAD_TOO_LARGE" : "UPLOAD_INVALID";
    throw error;
  }
  if (head.ContentType !== "application/zip") {
    const error = new Error("ZIP object must use application/zip content type");
    error.statusCode = 400;
    error.code = "UPLOAD_INVALID";
    throw error;
  }
  const headerResponse = await objectStorage.send(new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    Range: "bytes=0-3"
  }));
  const bytes = await headerResponse.Body.transformToByteArray();
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    const error = new Error("Only valid ZIP files are accepted");
    error.statusCode = 400;
    error.code = "UPLOAD_INVALID";
    throw error;
  }
  const tailStart = Math.max(0, head.ContentLength - 65_557);
  const tailResponse = await objectStorage.send(new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    Range: `bytes=${tailStart}-${head.ContentLength - 1}`
  }));
  const tail = await tailResponse.Body.transformToByteArray();
  let eocdOffset = -1;
  for (let i = tail.length - 22; i >= Math.max(0, tail.length - 65_557); i -= 1) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0 || eocdOffset + 22 > tail.length) {
    const error = new Error("ZIP central directory is missing or invalid");
    error.statusCode = 400;
    error.code = "UPLOAD_INVALID";
    throw error;
  }
  const commentLength = tail[eocdOffset + 20] | (tail[eocdOffset + 21] << 8);
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const centralDirectorySize = view.getUint32(eocdOffset + 12, true);
  const centralDirectoryOffset = view.getUint32(eocdOffset + 16, true);
  const absoluteEocdOffset = tailStart + eocdOffset;
  if (
    eocdOffset + 22 + commentLength !== tail.length ||
    centralDirectorySize === 0xffffffff ||
    centralDirectoryOffset === 0xffffffff ||
    centralDirectoryOffset + centralDirectorySize > absoluteEocdOffset
  ) {
    const error = new Error("ZIP central directory is malformed or uses unsupported ZIP64 metadata");
    error.statusCode = 400;
    error.code = "UPLOAD_INVALID";
    throw error;
  }
  return head;
}
