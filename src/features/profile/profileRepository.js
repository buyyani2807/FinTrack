import { supabase } from "../../lib/supabase.js";

// My profile (migration 157_my_profile.sql) plus the signed-in Auth user (email, last sign-in).

const missingRpc = error => /could not find|does not exist|schema cache|PGRST202/i.test(`${error?.code || ""} ${error?.message || ""}`);

export const PROFILE_MIGRATION_HINT = "Profile editing needs database migration 157_my_profile.sql. Apply it in Supabase, then try again.";

export async function loadMyProfile(token) {
  try {
    const row = await supabase.rpc("my_profile", {}, token);
    if (row) return { fullName: row.full_name || "", phone: row.phone || "", email: row.email || "", role: row.role || "", createdAt: row.created_at || "", editable: true };
  } catch (error) {
    if (!missingRpc(error)) throw error;
  }
  // Before 157: users can still read their own row (profiles_owner_or_self_read), but not save it.
  const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  const [row] = await supabase.query(`/rest/v1/profiles?id=eq.${payload.sub}&select=full_name,role,created_at&limit=1`, token);
  return { fullName: row?.full_name || "", phone: "", email: "", role: row?.role || "", createdAt: row?.created_at || "", editable: false };
}

export async function saveMyProfile(token, { fullName, phone }) {
  try {
    return await supabase.rpc("update_my_profile", { input_full_name: fullName, input_phone: phone || null }, token);
  } catch (error) {
    if (missingRpc(error)) throw new Error(PROFILE_MIGRATION_HINT, { cause: error });
    throw error;
  }
}

export async function loadAuthUser(token) {
  try {
    const user = await supabase.query("/auth/v1/user", token);
    return { email: user?.email || "", lastSignInAt: user?.last_sign_in_at || "", createdAt: user?.created_at || "" };
  } catch {
    return { email: "", lastSignInAt: "", createdAt: "" };
  }
}

// Check the current password with a throwaway sign-in (revoked at once), then set the new one.
export async function changeMyPassword(token, { email, currentPassword, newPassword }) {
  let check;
  try {
    check = await supabase.query("/auth/v1/token?grant_type=password", null, {
      method: "POST",
      body: JSON.stringify({ email, password: currentPassword }),
    });
  } catch (error) {
    throw new Error("Your current password is incorrect.", { cause: error });
  }
  if (check?.access_token) {
    await supabase.query("/auth/v1/logout?scope=local", check.access_token, { method: "POST" }).catch(() => {});
  }
  try {
    await supabase.auth.updatePassword(newPassword, token);
  } catch (error) {
    const message = String(error?.message || "");
    if (/different from the old|same_password/i.test(message)) throw new Error("Choose a password different from your current one.", { cause: error });
    if (/weak|at least/i.test(message)) throw new Error("That password is too weak. Use at least 8 characters with letters and numbers.", { cause: error });
    if (/reauthenticat/i.test(message)) throw new Error("For security, sign out and sign in again, then change your password.", { cause: error });
    throw new Error(message || "Couldn't change your password. Try again.", { cause: error });
  }
}

// Ends every session for this user (all phones and computers). The caller then logs out locally.
export async function signOutEverywhere(token) {
  await supabase.query("/auth/v1/logout?scope=global", token, { method: "POST" });
}
