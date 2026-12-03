import { Link } from "react-router";
import { UserRound } from "lucide-react";
import { Button } from "./ui.jsx";
import { ThemeToggle } from "./ThemeToggle.jsx";

// Theme switch + Log out at the right of a page's top bar, for screens without the workspace sidebar
// (collection agents, Accounts team, customer portals). Owners get both in the sidebar instead (the CSS hides these).
// `profileHref` adds a Profile link for signed-in workspace users (not customer portals).
export function TopActions({ logout, profileHref = "" }) {
  return <div className="top-actions">
    <ThemeToggle className="top-theme" />
    {profileHref ? <Link className="btn top-profile" to={profileHref}><UserRound size={16} aria-hidden="true" /> Profile</Link> : null}
    <Button onClick={logout}>Log out</Button>
  </div>;
}
