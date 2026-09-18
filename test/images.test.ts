import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { imageFromFile, MAX_IMAGE_BYTES, validateImages } from "../src/images";

const png = { mime: "image/png" as const, data: "iVBORw0KGgoAAAANSUhEUgAAAGAAAAAgCAIAAABiouoDAAAAbklEQVR4nO2QwQkAMAyEsv/S7RSJCMK9T3HezOp23w8Adv8C0QC7f4FogN2/QDTA7l8gGmD3LxANsPsXiAbY/QtEA+z+BaIBdv8C0QC7f4FogN2/QDTA7l8gGmD3LxANsPsXiAbY/QtEA+z+24APC2z0poy+bIMAAAAASUVORK5CYII=" };
const directories: string[] = [];
afterEach(async () => { for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }); });

test("accepts canonical supported image bytes and optional absent images", () => {
  expect(validateImages(undefined)).toEqual([]);
  expect(validateImages([png])).toEqual([png]);
  const jpeg = { mime: "image/jpeg" as const, data: Buffer.from([255, 216, 255, 224, 0, 0, 255, 217]).toString("base64") };
  const webp = { mime: "image/webp" as const, data: Buffer.from("RIFF0000WEBP0000").toString("base64") };
  expect(validateImages([jpeg, webp])).toEqual([jpeg, webp]);
});

test("rejects mime mismatch, unsupported content, noncanonical base64, and too many images", () => {
  for (const input of [null, [null], [{ ...png, mime: "image/jpeg" }], [{ ...png, data: png.data + "\n" }], [{ ...png, data: png.data.replace(/=$/, "") }], [{ ...png, data: "aGVsbG8=" }], [{ ...png, data: "" }], [{ mime: "image/svg+xml", data: "PHN2Zy8+" }], Array(5).fill(png)]) {
    expect(() => validateImages(input)).toThrow();
  }
});

test("accepts exactly 4 MiB and rejects oversized payloads", () => {
  const bytes = Buffer.alloc(MAX_IMAGE_BYTES);
  Buffer.from(png.data, "base64").copy(bytes);
  expect(validateImages([{ ...png, data: bytes.toString("base64") }])).toHaveLength(1);
  expect(() => validateImages([{ ...png, data: Buffer.concat([bytes, Buffer.from([0])]).toString("base64") }])).toThrow();
});

test("reads local images by magic, independent of extension and path characters", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flyflor images "));
  directories.push(directory);
  const path = join(directory, "图片.dat");
  await Bun.write(path, Buffer.from(png.data, "base64"));
  expect(await imageFromFile(path)).toEqual(png);
  await expect(imageFromFile(join(directory, "missing.png"))).rejects.toThrow();
});
