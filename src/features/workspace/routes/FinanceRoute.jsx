import { Navigate, useNavigate, useOutletContext } from "react-router";
import { ModuleLockedPanel } from "../../commercial/ModuleLockedPanel.jsx";
import { moduleLockInfo } from "../../commercial/moduleAccess.js";
import { Financier } from "../../finance/FinancierDashboard.jsx";
import { ActiveChitSchemes } from "../ActiveChitSchemes.jsx";
import { chitSchemePath, collectionsPath, financeSectionPath, workspacePaths } from "../paths.js";

// The finance dashboard: /dashboard (module "all"), and each tab of /daily-finance and /monthly-finance
// (section: overview, collections, customers, users, reports). Every one of these routes renders this same component,
// so moving between them keeps the dashboard's state.
export function FinanceRoute({ module, section = "overview" }) {
  const { access, session, chitSchemes, chitSchemesLoaded = true, moduleState } = useOutletContext();
  const navigate = useNavigate();
  if (module !== "all" && !access[module]) {
    if (access?.locked?.[module]) {
      const info = moduleLockInfo(moduleState, module);
      return (
        <ModuleLockedPanel
          title={info?.title || "Module locked"}
          body={info?.body}
          product={info?.product}
          unlockPath={`${workspacePaths.moduleStore}?product=${encodeURIComponent(info?.productKey || "")}`}
        />
      );
    }
    return <Navigate to={workspacePaths.dashboard} replace />;
  }
  const {
    loans, workspace, setLoans, createLoan, savePayment, updateLoan, removeLoan, saveCustomerPortal, getKyc, updateKyc,
    changeStatus, changePaymentNotes, correctPayment, removePayment, changeCollectionOrder, showOwnerChrome, showFinancePartnerChrome, logout, user, logReceipt,
  } = session;
  const financeChrome = showOwnerChrome || showFinancePartnerChrome;
  if (!financeChrome && workspace?.collectionScope === "accounts" && (module === "daily" || module === "monthly")) {
    return <Navigate to={workspacePaths.routeCollections} replace />;
  }
  // Finance agents start on Today's collections, so that tab is present before a customer is opened.
  if (!financeChrome && workspace?.collectionScope !== "accounts" && module === "all") {
    const hasDaily = (loans || []).some(loan => loan.kind === "daily");
    const hasMonthly = (loans || []).some(loan => loan.kind === "monthly");
    if (hasDaily && access.daily) return <Navigate to={collectionsPath("daily")} replace />;
    if (hasMonthly && access.monthly) return <Navigate to={collectionsPath("monthly")} replace />;
  }
  // Reports are for owners and view-only partners; collection agents land on Overview.
  if (section === "reports" && !access.canViewOwnerFinance) return <Navigate to={financeSectionPath(module, "overview")} replace />;

  return <>
    <Financier
      loans={loans}
      businessName={workspace?.businessName}
      setLoans={setLoans}
      onCreateLoan={createLoan}
      onRecordPayment={savePayment}
      onUpdateLoan={updateLoan}
      onDeleteLoan={removeLoan}
      onSaveCustomerPortal={saveCustomerPortal}
      onLoadKyc={getKyc}
      onSaveKyc={updateKyc}
      onStatusChange={changeStatus}
      onPaymentNoteChange={changePaymentNotes}
      onPaymentCorrect={correctPayment}
      onPaymentDelete={removePayment}
      onCollectionOrderChange={changeCollectionOrder}
      role={showOwnerChrome ? "owner" : workspace?.role === "branch_manager" ? "manager" : showFinancePartnerChrome ? "partner" : "staff"}
      logout={logout}
      authToken={user.authToken}
      orgSettings={workspace?.organizationSettings || {}}
      workspace={workspace || {}}
      onLogReceipt={logReceipt}
      activeChitSchemes={chitSchemes}
      activeChitSchemesLoaded={chitSchemesLoaded}
      module={module}
      section={module === "all" ? null : section}
    />
    {module === "all" && access.chit && <ActiveChitSchemes schemes={chitSchemes} onOpen={schemeId => navigate(chitSchemePath(schemeId))} />}
  </>;
}
