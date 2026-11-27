import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { requireViewerForApi } from "@/lib/auth/guards";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { uploadReturnEvidenceFile } from "@/features/evidence/service";
import { toPublicErrorResponse } from "@/lib/utils/errors";

export async function POST(request: Request) {
  try {
    const viewer = await requireViewerForApi();
    enforceRateLimit({
      key: `evidence:upload:${viewer.userId}`,
      maxRequests: 20,
      windowMs: 10 * 60 * 1000,
    });

    const formData = await request.formData();
    const returnRequestId = String(formData.get("returnRequestId") ?? "");
    const caption = formData.get("caption");
    const file = formData.get("file");

    if (!returnRequestId || !(file instanceof File)) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Return ID and image file are required." } },
        { status: 400 }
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
