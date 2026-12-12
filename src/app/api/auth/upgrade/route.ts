import { NextResponse } from "next/server";
import { createSupabaseServerClient, requireAuth, type UserProfile } from "@/lib/supabase-server";
import { isGuestEmail, normalizeLoginIdentifier } from "@/lib/auth-identifier";

export async function POST(req: Request) {
  try {
    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;

    const { ctx } = auth;
    if (!isGuestEmail(ctx.profile.email)) {
      return NextResponse.json(
        { error: "Tài khoản này đã là tài khoản chính thức rồi." },
        { status: 400 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      identifier?: unknown;
      password?: unknown;
      full_name?: unknown;
    };

    const rawIdentifier = typeof body.identifier === "string" ? body.identifier : "";
    const parsed = normalizeLoginIdentifier(rawIdentifier);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const password = typeof body.password === "string" ? body.password : "";
    if (password.length < 6 || password.length > 128) {
      return NextResponse.json(
        { error: "Mật khẩu phải có từ 6 đến 128 ký tự." },
        { status: 400 }
      );
    }

    let nextFullName = ctx.profile.full_name;
    if (typeof body.full_name === "string") {
      const cleaned = body.full_name.trim().replace(/\s+/g, " ");
      if (cleaned.length >= 1 && cleaned.length <= 80) {
        nextFullName = cleaned;
      }
    } else if (!nextFullName || nextFullName === "Khách dùng thử") {
      nextFullName = parsed.display;
    }

    const { data: dup } = await ctx.db
      .from("profiles")
      .select("id")
      .eq("email", parsed.email)
      .neq("id", ctx.user.id)
      .maybeSingle();

    if (dup) {
      return NextResponse.json(
        { error: "Tên đăng nhập / SĐT / Email này đã có người sử dụng." },
        { status: 409 }
      );
    }

    const { error: authErr } = await ctx.db.auth.admin.updateUserById(ctx.user.id, {
      email: parsed.email,
      password,
      email_confirm: true,
      user_metadata: {
        ...(ctx.user.user_metadata ?? {}),
        is_guest: false,
        full_name: nextFullName,
        login_identifier: parsed.display,
      },
    });

    if (authErr) {
      const msg = authErr.message || "";
      if (/already|registered|exists|duplicate/i.test(msg)) {
        return NextResponse.json(
          { error: "Tên đăng nhập / SĐT / Email này đã có người sử dụng." },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: msg || "Không thể nâng cấp tài khoản." }, { status: 500 });
    }

    const { data: updated, error: profErr } = await ctx.db
      .from("profiles")
      .update({
        email: parsed.email,
        full_name: nextFullName,
        updated_at: new Date().toISOString(),
      })
      .eq("id", ctx.user.id)
      .select("id,email,full_name,avatar_url,role,is_active,daily_ai_limit,created_at")
      .single();

    if (profErr || !updated) {
      return NextResponse.json(
        { error: profErr?.message || "Đã cập nhật Auth nhưng lỗi lưu hồ sơ." },
        { status: 500 }
      );
    }

    // Làm mới cookie phiên đăng nhập với thông tin tài khoản mới
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signInWithPassword({
      email: parsed.email,
      password,
    });

    return NextResponse.json({
      ok: true,
      profile: updated as UserProfile,
    });
  } catch (e) {
    return NextResponse.json(
      { error: (e as Error).message || "Không thể lưu tài khoản." },
      { status: 500 }
    );
  }
}
