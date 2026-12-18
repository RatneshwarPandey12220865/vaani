import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "./config";

const s3 =
  env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
    ? new S3Client({
        region: env.S3_REGION,
        endpoint: env.S3_ENDPOINT,
        forcePathStyle: Boolean(env.S3_ENDPOINT),
        credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
      })
    : null;

const LOCAL_DIR = path.resolve("recordings");

/** Upload a recording. Falls back to the local disk when S3 is not configured (dev). */
export async function putRecording(key: string, body: Buffer, contentType = "audio/wav"): Promise<string> {
  if (s3) {
    await s3.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: body, ContentType: contentType }));
    return key;
  }
  const file = path.join(LOCAL_DIR, key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body);
  return key;
}

export async function recordingUrl(key: string): Promise<string | null> {
  if (s3) return getSignedUrl(s3, new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }), { expiresIn: 3600 });
  return null;
}

export async function readLocalRecording(key: string): Promise<Buffer | null> {
  try {
    const file = path.join(LOCAL_DIR, key);
    if (!file.startsWith(LOCAL_DIR)) return null;
    return await fs.readFile(file);
  } catch {
    return null;
  }
}
