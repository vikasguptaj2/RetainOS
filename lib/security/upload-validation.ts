import { AppError } from "@/lib/utils/errors";

export const ALLOWED_EVIDENCE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedEvidenceMimeType =
  (typeof ALLOWED_EVIDENCE_MIME_TYPES)[number];

export const DEFAULT_MAX_EVIDENCE_BYTES = 10 * 1024 * 1024; // 10 MB app default (bucket ceiling 50 MB)

const EXTENSION_BY_MIME: Record<AllowedEvidenceMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function isAllowedEvidenceMime(
  mimeType: string
): mimeType is AllowedEvidenceMimeType {
  return (ALLOWED_EVIDENCE_MIME_TYPES as readonly string[]).includes(mimeType);
}

/**
 * Verifies magic bytes of uploaded image buffers so extension/Content-Type spoofing fails.
 */
export function detectImageMimeFromBytes(
  bytes: Uint8Array
): AllowedEvidenceMimeType | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export function validateEvidenceUploadMetadata(params: {
  mimeType: string;
  fileSizeBytes: number;
  maxBytes?: number;
}): { mimeType: AllowedEvidenceMimeType; extension: string } {
  const maxBytes = params.maxBytes ?? DEFAULT_MAX_EVIDENCE_BYTES;
  if (!isAllowedEvidenceMime(params.mimeType)) {
    throw new AppError(
      "UPLOAD_INVALID",
      "Only JPEG, PNG, and WebP images are permitted for return evidence."
    );
  }
  if (!Number.isFinite(params.fileSizeBytes) || params.fileSizeBytes <= 0) {
    throw new AppError("UPLOAD_INVALID", "Uploaded file cannot be empty.");
  }
  if (params.fileSizeBytes > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new AppError(
      "UPLOAD_INVALID",
      `Image exceeds the ${maxMb} MB per-file upload limit.`
    );
  }
  return {
    mimeType: params.mimeType,
    extension: EXTENSION_BY_MIME[params.mimeType],
  };
}

export function buildEvidenceStoragePath(params: {
  merchantId: string;
  customerId: string;
  returnRequestId: string;
  evidenceId: string;
  extension: string;
}): string {
  const cleanExt = params.extension.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return `${params.merchantId}/${params.customerId}/${params.returnRequestId}/${params.evidenceId}.${cleanExt}`;
}
