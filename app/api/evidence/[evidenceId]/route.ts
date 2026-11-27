import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { requireViewerForApi } from "@/lib/auth/guards";
import {
  getAuthorizedEvidenceSignedUrl,
  removeReturnEvidenceFile,
} from "@/features/evidence/service";
import { toPublicErrorResponse } from "@/lib/utils/errors";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ evidenceId: string }> }
) {
  try {
    const viewer = await requireViewerForApi();
    const { evidenceId } = await context.params;
    const result = await getAuthorizedEvidenceSignedUrl({
      viewer,
      evidenceId,
    });

    if (request.nextUrl.searchParams.get("mode") === "json") {
      return NextResponse.json(result);
    }

    return NextResponse.redirect(result.signedUrl);
  } catch (error) {
    const res = toPublicErrorResponse(error);
    return NextResponse.json(res.body, { status: res.status });
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ evidenceId: string }> }
) {
  try {
    const viewer = await requireViewerForApi();
    const { evidenceId } = await context.params;
    await removeReturnEvidenceFile({ viewer, evidenceId });
    revalidatePath("/returns");
    revalidatePath("/merchant");
    return NextResponse.json({ deleted: true });
  } catch (error) {
    const res = toPublicErrorResponse(error);
    return NextResponse.json(res.body, { status: res.status });
  }
}
