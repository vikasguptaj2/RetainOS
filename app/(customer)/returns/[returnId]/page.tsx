import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireViewerForPage } from "@/lib/auth/guards";
import { getCustomerReturnWorkspace } from "@/features/returns/service";
import { ReturnWorkspaceClient } from "@/components/customer/return-workspace-client";

async function ReturnWorkspaceContent({
  params,
}: {
  params: Promise<{ returnId: string }>;
}) {
  const [{ returnId }, viewer] = await Promise.all([
    params,
    requireViewerForPage("/returns"),
  ]);

  const workspace = await getCustomerReturnWorkspace(viewer, returnId);
  if (!workspace) {
    notFound();
  }

  return (
    <div className="space-y-5">
      <Link
        href="/returns"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to returns
      </Link>
      <ReturnWorkspaceClient workspace={workspace} />
    </div>
  );
}

export default function ReturnDetailPage({
  params,
}: {
  params: Promise<{ returnId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="h-96 rounded-lg border border-border bg-surface animate-pulse" />
      }
    >
      <ReturnWorkspaceContent params={params} />
    </Suspense>
  );
}
