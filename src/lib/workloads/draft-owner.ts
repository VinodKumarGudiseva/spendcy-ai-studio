import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";

const DRAFT_OWNER_COOKIE = "spendcy_draft_owner";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export async function getDraftOwnerTokenHash(): Promise<string> {
  const cookieStore = await cookies();

  let token = cookieStore.get(DRAFT_OWNER_COOKIE)?.value;

  if (!token) {
    token = randomBytes(32).toString("hex");

    cookieStore.set(DRAFT_OWNER_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: COOKIE_MAX_AGE,
    });
  }

  return createHash("sha256").update(token).digest("hex");
}
