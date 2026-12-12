export const GUEST_EMAIL_SUFFIX = "@guest.lonton.local";
export const USER_EMAIL_SUFFIX = "@user.lonton.local";

export function isGuestEmail(email?: string | null): boolean {
  return Boolean(email && email.trim().toLowerCase().endsWith(GUEST_EMAIL_SUFFIX));
}

export function formatDisplayIdentifier(email?: string | null): string {
  if (!email) return "";
  const lower = email.trim().toLowerCase();
  if (lower.endsWith(USER_EMAIL_SUFFIX)) {
    return lower.slice(0, -USER_EMAIL_SUFFIX.length);
  }
  return email;
}

export function normalizeLoginIdentifier(
  raw: string
): { ok: true; email: string; display: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Vui lòng nhập tên đăng nhập, số điện thoại hoặc email." };
  }

  if (trimmed.includes("@")) {
    const lower = trimmed.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) {
      return { ok: false, error: "Địa chỉ email không hợp lệ." };
    }
    if (lower.endsWith(GUEST_EMAIL_SUFFIX)) {
      return { ok: false, error: "Không thể dùng tên miền tài khoản khách." };
    }
    return { ok: true, email: lower, display: lower };
  }

  const cleaned = trimmed.replace(/\s+/g, "").toLowerCase();
  if (!/^[a-z0-9._-]{3,50}$/.test(cleaned)) {
    return {
      ok: false,
      error:
        "Tên đăng nhập / SĐT chỉ gồm chữ không dấu, số, dấu chấm (.), gạch dưới (_) hoặc gạch ngang (-), từ 3 đến 50 ký tự.",
    };
  }

  return {
    ok: true,
    email: `${cleaned}${USER_EMAIL_SUFFIX}`,
    display: cleaned,
  };
}
