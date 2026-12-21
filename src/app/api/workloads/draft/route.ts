
import { NextRequest, NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { getDraftOwnerTokenHash } from "@/lib/workloads/draft-owner";
import { WorkloadDraftInputSchema } from "@/lib/validation/workloads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1024 * 1024;

export async function GET() {
  try {
    const ownerTokenHash = await getDraftOwnerTokenHash();

    const { data, error } = await supabaseAdmin
      .from("workload_drafts")
      .select("workloads, updated_at")
      .eq("owner_token_hash", ownerTokenHash)
      .maybeSingle();

    if (error) {
      console.error("Draft retrieval failed:", error.message);
      return NextResponse.json(
        { error: "Unable to load workload draft." },
        { status: 500 },
      );
    }

    if (!data) {
      return NextResponse.json({ workloads: null, updatedAt: null });
    }

    const parsed = WorkloadDraftInputSchema.safeParse({
      workloads: data.workloads,
    });

    if (!parsed.success) {
      console.error("Stored workload draft failed validation.");
      return NextResponse.json(
        { error: "Stored draft is invalid. Please create a new draft." },
        { status: 500 },
      );
    }

    return NextResponse.json({
      workloads: parsed.data.workloads,
      updatedAt: data.updated_at,
    });
  } catch (error) {
    console.error("Draft retrieval error:", error);
    return NextResponse.json(
      { error: "Unable to load workload draft." },
      { status: 500 },
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const contentLength = Number(request.headers.get("content-length") ?? 0);

    if (contentLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "Draft payload exceeds the 1 MB limit." },
        { status: 413 },
      );
    }

    if (!request.body) {
      return NextResponse.json(
        { error: "Request body is required." },
        { status: 400 },
      );
    }

    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return NextResponse.json(
          { error: "Draft payload exceeds the 1 MB limit." },
          { status: 413 },
        );
      }

      chunks.push(value);
    }

    const bodyBytes = new Uint8Array(totalBytes);
    let offset = 0;

    for (const chunk of chunks) {
      bodyBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    let body: unknown;

    try {
      body = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes),
      );
    } catch {
      return NextResponse.json(
        { error: "Request body must contain valid JSON." },
        { status: 400 },
      );
    }

    const parsed = WorkloadDraftInputSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid workload draft.",
          details: parsed.error.flatten(),
        },
        { status: 400 },
      );
    }

    const ownerTokenHash = await getDraftOwnerTokenHash();

    const { data, error } = await supabaseAdmin
      .from("workload_drafts")
      .upsert(
        {
          owner_token_hash: ownerTokenHash,
          workloads: parsed.data.workloads,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "owner_token_hash" },
      )
      .select("id, updated_at")
      .single();

    if (error) {
      console.error("Draft save failed:", error.message);
      return NextResponse.json(
        { error: "Unable to save workload draft." },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
      draftId: data.id,
      updatedAt: data.updated_at,
    });
  } catch (error) {
    console.error("Draft save error:", error);
    return NextResponse.json(
      { error: "Unable to save workload draft." },
      { status: 500 },
    );
  }
}

export async function DELETE() {
  try {
    const ownerTokenHash = await getDraftOwnerTokenHash();

    const { error } = await supabaseAdmin
      .from("workload_drafts")
      .delete()
      .eq("owner_token_hash", ownerTokenHash);

    if (error) {
      console.error("Draft deletion failed:", error.message);
      return NextResponse.json(
        { error: "Unable to delete workload draft." },
        { status: 500 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Draft deletion error:", error);
    return NextResponse.json(
      { error: "Unable to delete workload draft." },
      { status: 500 },
    );
  }
}
