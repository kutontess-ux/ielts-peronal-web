import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export async function POST() {
  try {
    const suffix = crypto.randomBytes(6).toString("hex");
    const email = `guest_${suffix}@guest.lonton.local`;
    const password = crypto.randomBytes(18).toString("base64url");

    const admin = supabaseAdmin();
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: "Khách dùng thử",
        is_guest: true,
      },
    });

    if (createErr || !created.user) {
      return NextResponse.json(
        { error: createErr?.message || "Không tạo được tài khoản dùng thử." },
        { status: 500 }
      );
    }

    const supabase = await createSupabaseServerClient();
    const { error: signInErr } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (signInErr) {
      return NextResponse.json({ error: signInErr.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: (e as Error).message || "Không thể đăng nhập nhanh." },
      { status: 500 }
    );
  }
}
