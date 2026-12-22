import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export interface ImagePrepResult {
  originalPath: string;
  normalizedPath: string;
  textCropPath: string;
  imageHash: string;
  width: number;
  height: number;
}

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * Normalizes and crops card image with sharp, keeping original untouched.
 * Creates both full normalized card PNG and lower text-box crop PNG to aid dual extractors.
 */
export async function prepareCardImage(
  sourceImagePath: string,
  outputDir: string,
): Promise<ImagePrepResult> {
  const rawBuffer = fs.readFileSync(sourceImagePath);
  const imageHash = sha256Hex(rawBuffer);

  fs.mkdirSync(outputDir, { recursive: true });
  const baseName = path.basename(sourceImagePath, path.extname(sourceImagePath));
  const normalizedPath = path.join(outputDir, `${baseName}.${imageHash.slice(0, 8)}.norm.png`);
  const textCropPath = path.join(outputDir, `${baseName}.${imageHash.slice(0, 8)}.text.png`);

  const meta = await sharp(rawBuffer).metadata();
  const targetWidth = 740;
  const targetHeight = Math.round(((meta.height ?? 1030) / (meta.width ?? 740)) * targetWidth);

  const normalizedBuffer = await sharp(rawBuffer)
    .rotate()
    .resize(targetWidth, targetHeight, { fit: 'fill' })
    .png()
    .toBuffer();

  fs.writeFileSync(normalizedPath, normalizedBuffer);

  // Lower half crop containing skill frame, power, shield, race, clan/nation, collection number
  const cropTop = Math.floor(targetHeight * 0.5);
  const cropHeight = Math.max(100, targetHeight - cropTop);
  await sharp(normalizedBuffer)
    .extract({ left: 0, top: cropTop, width: targetWidth, height: cropHeight })
    .png()
    .toFile(textCropPath);

  return {
    originalPath: sourceImagePath,
    normalizedPath,
    textCropPath,
    imageHash,
    width: targetWidth,
    height: targetHeight,
  };
}
