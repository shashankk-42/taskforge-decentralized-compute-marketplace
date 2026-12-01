import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";

const storage = new S3Client({
  region: process.env.AWS_REGION || process.env.S3_REGION || "ap-southeast-2",
  ...(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true } : {}),
  ...(process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY
    ? { credentials: { accessKeyId: process.env.S3_ACCESS_KEY, secretAccessKey: process.env.S3_SECRET_KEY } }
    : {})
});

export async function deleteJobObject(key) {
  if (!key) return;
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new Error("S3_BUCKET is required");
  await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
