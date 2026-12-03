import { useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router";
import { Building2, ChevronRight, CreditCard, DatabaseBackup, KeyRound, LockKeyhole, LogOut, Palette, ShieldCheck, UserRound } from "lucide-react";
import { Button, ConfirmDialog, Field, PasswordInput, Spinner } from "../../components/ui.jsx";
import { ThemeToggle } from "../../components/ThemeToggle.jsx";
import { workspacePaths } from "../workspace/paths.js";
import { changeMyPassword, loadAuthUser, loadMyProfile, PROFILE_MIGRATION_HINT, saveMyProfile, signOutEverywhere } from "./profileRepository.js";
import { formatMemberSince, formatSignInTime, initialsOf, roleLabel } from "./profileModel.js";

function Section({ icon: Icon, title, copy, children }) {
  return <section className="card settings-section">
    <header className="settings-section-head">
      <span className="ft-icon-tile" aria-hidden="true"><Icon size={20} /></span>
      <div><h2>{title}</h2>{copy && <p>{copy}</p>}</div>
    </header>
    {children}
  </section>;
}

function Status({ status }) {
  if (!status?.text) return null;
  return <p className={`small ${status.tone === "error" ? "red" : "green"}`} role={status.tone === "error" ? "alert" : "status"}>{status.text}</p>;
}

function LinkRow({ to, icon: Icon, title, copy }) {
  return <Link className="profile-link-row" to={to}>
    <span className="settings-list-icon" aria-hidden="true"><Icon size={18} /></span>
    <span className="settings-list-text"><strong>{title}</strong>{copy && <span className="small">{copy}</span>}</span>
    <ChevronRight size={18} className="profile-link-chevron" aria-hidden="true" />
  </Link>;
}

function planCopy(subscription) {
  if (!subscription || subscription.grandfathered) return "Modules, plan and billing";
  if (subscription.status === "trialing") {
    const days = subscription.daysRemaining;
    return Number.isInteger(days) ? `Free trial · ${days} day${days === 1 ? "" : "s"} left` : "Free trial";
  }
  if (subscription.status === "active") return "Active plan · modules and billing";
  return "Plan required · choose a plan";
}

// /profile: the signed-in person's own details, password, sessions and appearance. Owners also get shortcuts to the
// business profile (Settings → Company), plan, supervisor PIN and backup.
export function ProfilePage() {
  const { token, workspace = {}, access = {}, logout, onSettingsSaved } = useOutletContext();
  const role = workspace.role || "";
  const isAgent = role === "staff";
  const isOwner = role === "owner";

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [profile, setProfile] = useState(null);
  const [authUser, setAuthUser] = useState({ email: "", lastSignInAt: "", createdAt: "" });
  const [form, setForm] = useState({ fullName: "", phone: "" });
  const [saving, setSaving] = useState(false);
  const [detailsStatus, setDetailsStatus] = useState(null);

  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwBusy, setPwBusy] = useState(false);
  const [pwStatus, setPwStatus] = useState(null);

  const [confirmEverywhere, setConfirmEverywhere] = useState(false);
  const [everywhereBusy, setEverywhereBusy] = useState(false);
  const [everywhereError, setEverywhereError] = useState("");

  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    Promise.all([loadMyProfile(token), loadAuthUser(token)])
      .then(([mine, auth]) => {
        if (cancelled) return;
        setProfile(mine);
        setAuthUser(auth);
        setForm({ fullName: mine.fullName || workspace.fullName || "", phone: mine.phone || "" });
      })
      .catch(error => { if (!cancelled) setLoadError(error.message || "Couldn't load your profile."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token, workspace.fullName]);

  const email = authUser.email || profile?.email || "";
  const displayName = form.fullName || workspace.fullName || "Your profile";
  const memberSince = formatMemberSince(profile?.createdAt || authUser.createdAt);
  const canEditDetails = !isAgent && profile?.editable !== false;
  const dirty = profile && (form.fullName.trim() !== (profile.fullName || "") || form.phone.trim() !== (profile.phone || ""));

  const saveDetails = async event => {
    event.preventDefault();
    const name = form.fullName.trim();
    if (name.length < 2) { setDetailsStatus({ tone: "error", text: "Enter your name (at least 2 characters)." }); return; }
    const digits = form.phone.replace(/[\s\-()]/g, "");
    if (digits && !/^\+?[0-9]{10,13}$/.test(digits)) { setDetailsStatus({ tone: "error", text: "Enter a valid 10-digit mobile number." }); return; }
    setSaving(true);
    setDetailsStatus(null);
    try {
      const row = await saveMyProfile(token, { fullName: name, phone: digits });
      const saved = { ...profile, fullName: row?.full_name ?? name, phone: row?.phone ?? digits };
      setProfile(saved);
      setForm({ fullName: saved.fullName, phone: saved.phone || "" });
      setDetailsStatus({ tone: "success", text: "Profile saved." });
      onSettingsSaved?.();
    } catch (error) {
      setDetailsStatus({ tone: "error", text: error.message || "Couldn't save your profile." });
    } finally {
      setSaving(false);
    }
  };

  const savePassword = async event => {
    event.preventDefault();
    if (!pw.current) { setPwStatus({ tone: "error", text: "Enter your current password." }); return; }
    if (pw.next.length < 8) { setPwStatus({ tone: "error", text: "Use a new password with at least 8 characters." }); return; }
    if (pw.next !== pw.confirm) { setPwStatus({ tone: "error", text: "The new passwords do not match." }); return; }
    if (!email) { setPwStatus({ tone: "error", text: "Couldn't read your sign-in email. Sign out and sign in again." }); return; }
    setPwBusy(true);
    setPwStatus(null);
    try {
      await changeMyPassword(token, { email, currentPassword: pw.current, newPassword: pw.next });
      setPw({ current: "", next: "", confirm: "" });
      setPwStatus({ tone: "success", text: "Password changed. Use the new password next time you sign in." });
    } catch (error) {
      setPwStatus({ tone: "error", text: error.message || "Couldn't change your password." });
    } finally {
      setPwBusy(false);
    }
  };

  const logoutEverywhere = async () => {
    setEverywhereBusy(true);
    setEverywhereError("");
    try {
      await signOutEverywhere(token);
      await logout();
    } catch (error) {
      setEverywhereError(error.message || "Couldn't sign out of other devices. Try again.");
      setEverywhereBusy(false);
    }
  };

  return <main className="shell settings-page profile-page">
    <div className="toolbar"><div><h1 className="title">My profile</h1><p className="copy">Your details, password and sign-in sessions.</p></div></div>

    <section className="card profile-summary">
      <span className="profile-avatar" aria-hidden="true">{initialsOf(displayName)}</span>
      <div className="profile-summary-text">
        <strong>{displayName}</strong>
        <span>{roleLabel(role)}{workspace.businessName ? ` · ${workspace.businessName}` : ""}</span>
        {(email && !isAgent) || memberSince ? <span className="small">{[!isAgent ? email : "", memberSince ? `Member since ${memberSince}` : ""].filter(Boolean).join(" · ")}</span> : null}
      </div>
    </section>

    {loading ? <Spinner label="Loading your profile" /> : loadError ? <p className="red small" role="alert">{loadError}</p> : <div className="settings-form profile-sections">
      <Section icon={UserRound} title="Personal details" copy={isAgent ? "The owner manages collection agent details. Ask them if your name or mobile number needs to change." : "Your name appears on receipts you record and in the activity log."}>
        <form className="form settings-grid" onSubmit={saveDetails}>
          <Field label="Full name"><input value={form.fullName} disabled={!canEditDetails || saving} maxLength={80} autoComplete="name" onChange={event => setForm(current => ({ ...current, fullName: event.target.value }))} /></Field>
          <Field label="Mobile number"><input value={form.phone} disabled={!canEditDetails || saving} inputMode="tel" autoComplete="tel" placeholder="e.g. 98765 43210" onChange={event => setForm(current => ({ ...current, phone: event.target.value }))} /></Field>
          {!isAgent && <Field className="span" label="Email (sign-in ID)"><input value={email} readOnly disabled /></Field>}
          {!isAgent && <p className="small span profile-note">To change your sign-in email, write to support@myfintracker.com from your current email.</p>}
          {profile?.editable === false && !isAgent && <p className="small span red">{PROFILE_MIGRATION_HINT}</p>}
          {canEditDetails && <div className="span profile-actions"><Button className="primary" type="submit" disabled={saving || !dirty}>{saving ? "Saving…" : "Save details"}</Button><Status status={detailsStatus} /></div>}
        </form>
      </Section>

      <Section icon={KeyRound} title="Password" copy={isAgent ? "You sign in with your Agent ID and PIN." : "Use at least 8 characters. You stay signed in on this device after changing it."}>
        {isAgent
          ? <p className="small">Forgot your PIN or want a new one? Ask the owner to reset it from Collection Staff.</p>
          : <form className="form settings-grid" onSubmit={savePassword}>
            <Field className="span" label="Current password"><PasswordInput icon={LockKeyhole} autoComplete="current-password" value={pw.current} disabled={pwBusy} onChange={event => setPw(current => ({ ...current, current: event.target.value }))} /></Field>
            <Field label="New password"><PasswordInput icon={LockKeyhole} autoComplete="new-password" minLength={8} value={pw.next} disabled={pwBusy} onChange={event => setPw(current => ({ ...current, next: event.target.value }))} /></Field>
            <Field label="Confirm new password"><PasswordInput icon={LockKeyhole} autoComplete="new-password" minLength={8} value={pw.confirm} disabled={pwBusy} onChange={event => setPw(current => ({ ...current, confirm: event.target.value }))} /></Field>
            <div className="span profile-actions"><Button className="primary" type="submit" disabled={pwBusy || !pw.current || !pw.next || !pw.confirm}>{pwBusy ? "Changing…" : "Change password"}</Button><Status status={pwStatus} /></div>
          </form>}
      </Section>

      <Section icon={ShieldCheck} title="Sign-in sessions" copy="If you signed in on a shared or lost phone, sign out everywhere. You'll need to sign in again on every device, including this one.">
        {authUser.lastSignInAt && <p className="small">Last sign-in: {formatSignInTime(authUser.lastSignInAt)}</p>}
        <div className="profile-actions"><Button className="danger" onClick={() => { setEverywhereError(""); setConfirmEverywhere(true); }}><LogOut size={16} aria-hidden="true" /> Sign out of all devices</Button></div>
      </Section>

      <Section icon={Palette} title="Appearance" copy="Light or dark theme for this device.">
        <div className="profile-theme-row"><ThemeToggle /></div>
      </Section>

      {isOwner && <Section icon={Building2} title="Business" copy="Settings that apply to the whole workspace.">
        <nav className="profile-links" aria-label="Business settings">
          <LinkRow to={`${workspacePaths.settings}/company`} icon={Building2} title="Business profile" copy="Name, logo, address and receipt details" />
          <LinkRow to={workspacePaths.moduleStore} icon={CreditCard} title="Plan & modules" copy={planCopy(workspace.subscription)} />
          {access.accounts && <LinkRow to={`${workspacePaths.accounts}/setup`} icon={KeyRound} title="Counter supervisor PIN" copy="Accounts → Setup: approves cashier voids and returns" />}
          <LinkRow to={`${workspacePaths.settings}/backup`} icon={DatabaseBackup} title="Workspace backup" copy="Download or restore your data" />
        </nav>
      </Section>}
    </div>}

    {confirmEverywhere && <ConfirmDialog
      title="Sign out of all devices?"
      message="Every phone and computer signed in to your account will be signed out, including this one."
      confirmLabel="Sign out everywhere"
      danger
      busy={everywhereBusy}
      error={everywhereError}
      close={() => setConfirmEverywhere(false)}
      onConfirm={logoutEverywhere}
    />}
  </main>;
}
