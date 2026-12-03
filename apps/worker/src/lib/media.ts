import { mkdir, writeFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { waha } from "./waha.js";

const uploadDir = resolve(process.cwd(), process.env.UPLOAD_DIR ?? "../../uploads");

const extensionByMime: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "audio/ogg": ".ogg",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "video/mp4": ".mp4",
  "application/pdf": ".pdf",
};

export async function downloadInboundMedia(input: {
  messageId: string;
  mediaUrl?: string | null;
  mimetype?: string | null;
  filename?: string | null;
}): Promise<string | null> {
  if (!input.mediaUrl) return null;

  try {
    const media = await waha.downloadMedia(input.mediaUrl);
    await mkdir(uploadDir, { recursive: true });

    const mime = input.mimetype ?? media.contentType;
    const originalExt = input.filename ? extname(input.filename) : "";
    const ext = originalExt || extensionByMime[mime] || ".bin";
    const filename = `${input.messageId}${ext}`;

    await writeFile(resolve(uploadDir, filename), media.buffer);
    return `/media/${filename}`;
  } catch (error) {
    console.warn("[worker] Falha ao descarregar mídia:", (error as Error).message);
    return null;
  }
}
