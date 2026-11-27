import { describe, expect, it } from "vitest";
import {
  buildEvidenceStoragePath,
  detectImageMimeFromBytes,
  validateEvidenceUploadMetadata,
} from "@/lib/security/upload-validation";

describe("upload validation", () => {
  it("detects valid JPEG, PNG, and WEBP magic bytes", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const fake = new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x20, 0, 0, 0, 0, 0, 0, 0]);

    expect(detectImageMimeFromBytes(jpeg)).toBe("image/jpeg");
    expect(detectImageMimeFromBytes(png)).toBe("image/png");
    expect(detectImageMimeFromBytes(webp)).toBe("image/webp");
    expect(detectImageMimeFromBytes(fake)).toBeNull();
  });

  it("rejects disallowed MIME types and oversized files", () => {
    expect(() =>
      validateEvidenceUploadMetadata({
        mimeType: "image/svg+xml",
        fileSizeBytes: 1024,
      })
    ).toThrow(/JPEG, PNG, and WebP/);

    expect(() =>
      validateEvidenceUploadMetadata({
        mimeType: "image/png",
        fileSizeBytes: 11 * 1024 * 1024,
      })
    ).toThrow(/10 MB/);
  });

  it("formats structured tenant-scoped storage paths", () => {
    const path = buildEvidenceStoragePath({
      merchantId: "m-1",
      customerId: "c-2",
      returnRequestId: "r-3",
      evidenceId: "e-4",
      extension: "webp",
    });
    expect(path).toBe("m-1/c-2/r-3/e-4.webp");
  });
});
