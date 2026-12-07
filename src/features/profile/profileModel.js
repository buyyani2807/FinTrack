// Shared helpers for the profile menu and the My profile page.
export const initialsOf = name => String(name || "").trim().split(/\s+/).slice(0, 2).map(word => word[0]?.toUpperCase() || "").join("") || "FT";

export function roleLabel(role) {
  if (role === "owner") return "Owner";
  if (role === "finance_partner") return "View-only partner";
  if (role === "branch_manager") return "Branch manager";
  if (role === "accounts") return "Accounts team";
  if (role === "staff") return "Collection agent";
  return "Member";
}

export function formatSignInTime(iso) {
  if (!iso) return "";
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  return when.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function formatMemberSince(iso) {
  if (!iso) return "";
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  return when.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}
