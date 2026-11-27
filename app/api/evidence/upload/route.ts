import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { requireViewerForApi } from "@/lib/auth/guards";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { uploadReturnEvidenceFile } from "@/features/evidence/service";
import { toPublicErrorResponse } from "@/lib/utils/errors";

// Keep server upload under Vercel Serverless 4.5 MB request body ceiling
const SERVERLESS_MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const viewer = await requireViewerForApi();
    enforceRateLimit({
      key: `evidence:upload:${viewer.userId}`,
      maxRequests: 20,
      windowMs: 10 * 60 * 1000,
    });

    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const parsedLength = Number(contentLengthHeader);
      if (
        Number.isFinite(parsedLength) &&
        parsedLength > SERVERLESS_MAX_UPLOAD_BYTES + 100_000
      ) {
        return NextResponse.json(
          {
            error: {
              code: "UPLOAD_INVALID",
              message:
                "Compressed evidence payload exceeds the 4 MB API upload limit. Please use a smaller JPEG/PNG/WebP photo.",
            },
          },
          { status: 413 }
        );
      }
    }

    const formData = await request.formData();
    const returnRequestId = String(formData.get("returnRequestId") ?? "");
    const caption = formData.get("caption");
    const file = formData.get("file");

    if (!returnRequestId || !(file instanceof File)) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Return ID and image file are required.",
          },
        },
        { status: 400 }
      );
    }

    if (file.size > SERVERLESS_MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          error: {
            code: "UPLOAD_INVALID",
            message:
              "Image exceeds the 4 MB serverless request ceiling after compression.",
          },
        },
        { status: 413 }
      );
    }

    const buffer = new Uint8Array(await file.arrayBuffer());
    const created = await uploadReturnEvidenceFile({
      viewer,
      returnRequestId,
      fileName: file.name || "evidence.webp",
      mimeType: file.type,
      bytes: buffer,
      caption: typeof caption === "string" ? caption : undefined,
    });

    revalidatePath(`/returns/${returnRequestId}`);
    revalidatePath("/merchant");
    return NextResponse.json({ evidence: created }, { status: 201 });
  } catch (error) {
    const res = toPublicErrorResponse(error);
    return NextResponse.json(res.body, { status: res.status });
  }
}
