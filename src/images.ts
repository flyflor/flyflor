import { FlyflorError, type ImageInput } from "./types";

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_IMAGES = 4;
function invalid(message: string): never { throw new FlyflorError("invalid_image", message); }
function imageMime(bytes: Uint8Array): ImageInput["mime"] | null {
  if (bytes.length >= 8 && Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

export function validateImages(value: unknown): ImageInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_IMAGES) invalid(`images must be an array of at most ${MAX_IMAGES} images`);
  return value.map(image => {
    if (!image || typeof image !== "object" || !["image/png", "image/jpeg", "image/webp"].includes(image.mime) || typeof image.data !== "string") invalid("Each image needs a PNG, JPEG, or WebP mime and base64 data");
    if (!image.data.length || image.data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || image.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(image.data)) invalid("Image data must be canonical base64, at most 4 MiB decoded");
    const bytes = Buffer.from(image.data, "base64");
    if (bytes.length > MAX_IMAGE_BYTES || bytes.toString("base64") !== image.data) invalid("Image data must be canonical base64, at most 4 MiB decoded");
    if (imageMime(bytes) !== image.mime) invalid("Image bytes do not match their PNG, JPEG, or WebP mime");
    return { mime: image.mime, data: image.data };
  });
}

export async function imageFromFile(path: string): Promise<ImageInput> {
  const file = Bun.file(path);
  if (!(await file.exists())) invalid("Image file does not exist");
  if (file.size > MAX_IMAGE_BYTES) invalid("Image files may not exceed 4 MiB");
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = imageMime(bytes);
  if (!mime) invalid("Only PNG, JPEG, and WebP image files are supported");
  return validateImages([{ mime, data: bytes.toString("base64") }])[0]!;
}
