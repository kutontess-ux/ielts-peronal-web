import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/supabase-server";

const ALLOWED_CATEGORIES = new Set(["bug", "feature", "general"]);

export async function POST(req: Request) {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;
    const { ctx } = auth;

    const body = (await req.json().catch(() => ({}))) as {
      category?: unknown;
      message?: unknown;
      pageUrl?: unknown;
    };

    const category =
      typeof body.category === "string" && ALLOWED_CATEGORIES.has(body.category)
        ? body.category
        : "general";

    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (message.length < 3) {
      return NextResponse.json(
        { error: "Nội dung góp ý cần ít nhất 3 ký tự." },
        { status: 400 }
      );
    }
    if (message.length > 2000) {
      return NextResponse.json(
        { error: "Nội dung góp ý tối đa 2000 ký tự." },
        { status: 400 }
      );
    }

    const pageUrl =
      typeof body.pageUrl === "string" ? body.pageUrl.trim().slice(0, 300) : "";

    const { error } = await ctx.db.from("feedbacks").insert({
      user_id: ctx.user.id,
      user_email: ctx.profile.email || "",
      user_name: ctx.profile.full_name || "",
      category,
      message,
      page_url: pageUrl,
    });

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: (e as Error).message || "Không thể gửi góp ý." },
      { status: 500 }
    );
  }
}
