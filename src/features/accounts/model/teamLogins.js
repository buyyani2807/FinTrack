/**
 * Setup › Accounts logins lists the logins of the company that is open, not every company in
 * the workspace: logins that can open this company, plus logins with no company assigned yet
 * (so a login is never hidden everywhere).
 */
export function membersForCompany(members = [], companyId = "") {
  if (!companyId) return members || [];
  return (members || []).filter(row => !(row.companyIds || []).length || row.companyIds.includes(companyId));
}
