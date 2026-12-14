import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set in .env`);
  return value;
}

function client(): { s3: S3Client; bucket: string; baseUrl: string } {
  const accountId = required("R2_ACCOUNT_ID");
  const bucket = required("R2_BUCKET_NAME");
  const baseUrl = required("R2_PUBLIC_BASE_URL").replace(/\/+$/, "");
  const s3 = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: required("R2_ACCESS_KEY_ID"),
      secretAccessKey: required("R2_SECRET_ACCESS_KEY"),
    },
  });
  return { s3, bucket, baseUrl };
}

/** Reads a private object. Returns null when the key does not exist yet. */
export async function readObject(key: string): Promise<string | null> {
  const { s3, bucket } = client();
  try {
    const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return (await result.Body?.transformToString()) ?? null;
  } catch (err) {
    const name = (err as { name?: string }).name;
    if (name === "NoSuchKey" || name === "NotFound") return null;
    throw err;
  }
}

/** Writes a private object, such as scheduler state. */
export async function writeObject(key: string, body: string): Promise<void> {
  const { s3, bucket } = client();
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: "application/json",
    }),
  );
}

/** Uploads slide JPEGs in filename order and returns their public URLs. */
export async function uploadSlides(files: string[], slug: string): Promise<string[]> {
  const { s3, bucket, baseUrl } = client();
  const ordered = [...files].sort((a, b) => basename(a).localeCompare(basename(b)));
  const urls: string[] = [];

  for (const file of ordered) {
    const key = `${slug}/${basename(file)}`;
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: await readFile(file),
        ContentType: file.endsWith(".mp4") ? "video/mp4" : file.endsWith(".png") ? "image/png" : "image/jpeg",
      }),
    );
    urls.push(`${baseUrl}/${key}`);
  }

  return urls;
}
