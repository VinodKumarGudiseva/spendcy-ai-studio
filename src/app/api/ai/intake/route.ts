import { handleIntakePost } from "@/lib/ai/intake-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleIntakePost(request);
}
