import { useEffect, useMemo, useRef, useState } from "react";
import { TabScroller } from "../../components/TabScroller.jsx";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import { Badge, Button, EmptyState, Metric, SegmentedControl } from "../../components/ui.jsx";
import { TopActions } from "../../components/TopActions.jsx";
import { claimTransactionConfirmation, loadFinanceBranches, loadPaymentReminderLog, moveCustomerBranch, loadTransactionConfirmationLog, loadUpcomingChitPayments, recordTransactionConfirmationResend, updateTransactionConfirmationStatus } from "../../lib/financeRepository";
import { formatInr as money } from "../../lib/formatMoney.js";
import { C } from "../../styles/theme.js";
import { AccountsSummaryCard } from "../cashbook/AccountsSummaryCard.jsx";
import { trackProductEvent } from "../commercial/productAnalytics.js";
import { AttentionCenterCard } from "../intelligence/AttentionCenterCard.jsx";
import { AnomalyReviewCard } from "../intelligence/AnomalyReviewCard.jsx";
import { buildAnomalyReview } from "../intelligence/anomalyReview.js";
import { buildChitAttentionItems, buildTodaysActionList } from "../intelligence/attentionCenter.js";
import { ReceiptSuccessModal } from "../receipts/components/ReceiptActions.jsx";
import { RouteCollectionsEntryCard } from "../routeCollections/RouteCollectionsPage.jsx";
import { UpcomingPaymentsSection } from "../receipts/components/UpcomingPaymentsSection.jsx";
import { buildFinanceReceipt, formatReceiptDate, nextMonthlyPayment } from "../receipts/model/receiptModel.js";
import { buildDailyAccountOpenedVariables, buildMonthlyAccountOpenedVariables, CONFIRMATION_EVENTS, eventTypeForFinanceLoan, financeConfirmationToast, sendTransactionConfirmation } from "../receipts/io/transactionConfirmations.js";
import { accountOpeningLinkFor } from "../receipts/io/accountOpeningShare.js";
import { buildChitUpcomingRows } from "../receipts/model/upcomingPayments.js";
import { CustomerStatementPage } from "../statements/CustomerStatementPage.jsx";
import { EditAccount, NewFinance, Payment } from "./components/AccountForms.jsx";
import { CustomerPortalSetup, KycEditor, NewAccountPortalNotice } from "./components/CustomerPortalKyc.jsx";
import { DashboardFinanceSection } from "./components/DashboardFinanceSection.jsx";
import { CustomerSwitcher } from "./components/CustomerSwitcher.jsx";
import { FinanceInsightsBrief } from "./components/FinanceInsightsBrief.jsx";
import { OperationsDetail } from "./components/OperationsDetail.jsx";
import { PortfolioReport } from "./PortfolioReport.jsx";
import { Toasts } from "../../components/Toasts.jsx";
import { edgeScrollStep, markDropTarget } from "./model/routeDrag.js";
import { TodayCollections } from "./components/TodayCollections.jsx";
import { BranchComparisonCard, BranchSwitcher, MoveBranchDialog } from "./components/BranchSwitcher.jsx";
import { ALL_BRANCHES, branchName, filterLoansByBranch, hasBranches, readSelectedBranch, receiptBranch, saveSelectedBranch } from "./model/branches.js";
import { byCollectionOrderThenName, mergeAccountOrder, reorderIds } from "./model/collectionOrder";
import { accountOutcome, annualRate, collectedOn, dailyProgress, isDailyCollectionDueOn, loanBalance, loanPaid, loanStatus, monthlyInterestPending, today } from "./model/loanState.js";
import { realizedLoss, realizedProfit } from "./model/pnl.js";
import { accountsPath } from "../accounts/accountsNavigation.js";
import { AccPager } from "../accounts/components/AccUi.jsx";
import { usePagedList } from "../accounts/model/usePagedList.js";
import { accountPath, collectionsPath, financeSectionPath, modulePath, workspacePaths } from "../workspace/paths.js";

// A shared default keeps the chit-attention effect's dependency stable; a fresh `[]` per render re-runs it forever.
const NO_CHIT_SCHEMES = [];

export function Financier({
  loans: allLoans,
  businessName,
  logout,
  setLoans,
  onCreateLoan,
  onRecordPayment,
  onUpdateLoan,
  onDeleteLoan,
  onSaveCustomerPortal,
  onLoadKyc,
  onSaveKyc, activeChitSchemes = NO_CHIT_SCHEMES, activeChitSchemesLoaded = true
  , role = "staff", onStatusChange, onPaymentNoteChange, onPaymentCorrect, onPaymentDelete, onCollectionOrderChange,
  authToken, orgSettings = {}, workspace = {}, onLogReceipt, module = "all", section = null,
}) {
  const [modal, setModal] = useState(null),
    [editLoan, setEditLoan] = useState(null),
    [portalLoan, setPortalLoan] = useState(null),
    [editKycLoan, setEditKycLoan] = useState(null),
    [kyc, setKyc] = useState(null),
    [filter, setFilter] = useState("all"),
    [statusFilter, setStatusFilter] = useState("all"),
    [search, setSearch] = useState(""),
    [reportDate, setReportDate] = useState(today()),
    [newAccountPortal, setNewAccountPortal] = useState(null);
  // Each Daily / Monthly Finance tab is a route (see app/AppRoutes.jsx); `section` says which one is open. The Users tab
  // keeps the chosen account in the URL (?account=…).
  const [searchParams] = useSearchParams();
  const moduleSection = section || "overview";
  const collectionMode = moduleSection === "collections", customerMode = moduleSection === "customers", usersMode = moduleSection === "users";
  const accountId = usersMode ? searchParams.get("account") || null : null;
  const detail = accountId ? { id: accountId } : null;
  const [receiptSuccess, setReceiptSuccess] = useState(null);
  const [reminderLogState, setReminderLogState] = useState([]);
  const [confirmationLogState, setConfirmationLogState] = useState([]);
  const [statementLoan, setStatementLoan] = useState(null);
  const [chitAttention, setChitAttention] = useState([]);
  const [dashboardExtrasReady, setDashboardExtrasReady] = useState(false);
  // Partners see the same Daily/Monthly views as the owner; only owners can write.
  // Branch managers (migration 160) work like the owner inside their branch; only the owner deletes.
  const canWrite = role === "owner" || role === "manager";
  const canDelete = role === "owner";
  // Collection agents record collections on the customers assigned to them; everything else is owner-only.
  const canCollect = role === "owner" || role === "staff" || role === "manager";
  const isOwner = role === "owner" || role === "partner" || role === "manager";
  const isPartner = role === "partner";
  // One branch only (manager, or a partner the owner limited): no business-wide cashbook or chits.
  const branchLimited = role === "manager" || (role === "partner" && Boolean(workspace?.financeBranchId));
  // Branches (migration 160). The owner (and an unlimited partner) picks a branch or All branches;
  // a branch-limited login only ever receives its own branch's records from the database.
  const [branches, setBranches] = useState([]);
  useEffect(() => {
    if (!authToken) return undefined;
    let cancelled = false;
    loadFinanceBranches(authToken)
      .then(rows => { if (!cancelled) setBranches(rows || []); })
      .catch(() => { if (!cancelled) setBranches([]); });
    return () => { cancelled = true; };
  }, [authToken, role]);
  // Agents get branch names on receipts but no switcher: they see only their assigned customers.
  const showBranches = hasBranches(branches) && role !== "staff";
  const lockedBranchId = branchLimited ? (workspace?.financeBranchId || "") : "";
  const branchKey = workspace?.id || businessName || "";
  const [pickedBranch, setPickedBranch] = useState(null);
  const savedBranch = useMemo(() => readSelectedBranch(branchKey, branches), [branchKey, branches]);
  const selectedBranch = lockedBranchId ? lockedBranchId : showBranches ? (pickedBranch ?? savedBranch) : ALL_BRANCHES;
  const chooseBranch = id => {
    setPickedBranch(id);
    saveSelectedBranch(branchKey, id);
  };
  const loans = useMemo(() => {
    const shown = lockedBranchId ? allLoans : filterLoansByBranch(allLoans, selectedBranch);
    // Receipts print the branch's name, address and phone once the business has branches.
    if (!hasBranches(branches)) return shown;
    return shown.map(loan => ({ ...loan, branchInfo: receiptBranch(branches, loan.branchId) }));
  }, [allLoans, lockedBranchId, selectedBranch, branches]);
  const [moveLoan, setMoveLoan] = useState(null);
  const saveMove = async (branchId, note) => {
    await moveCustomerBranch(authToken, moveLoan.customerId, branchId, note);
    setLoans?.(current => current.map(item => (item.customerId === moveLoan.customerId ? { ...item, branchId } : item)));
  };
  const branchSwitcher = showBranches || lockedBranchId
    ? <BranchSwitcher branches={branches} value={selectedBranch} locked={Boolean(lockedBranchId)} onChange={chooseBranch} />
    : null;
  const detailId = detail?.id || null;
  useEffect(() => {
    if (!authToken) {
      setDashboardExtrasReady(false);
      return undefined;
    }
    let cancelled = false;
    const arm = () => { if (!cancelled) setDashboardExtrasReady(true); };
    // Let the dashboard paint first; reminder/cashbook/chit work can wait a tick.
    const idleId = typeof window !== "undefined" && typeof window.requestIdleCallback === "function"
      ? window.requestIdleCallback(arm, { timeout: 1500 })
      : window.setTimeout(arm, 0);
    return () => {
      cancelled = true;
      if (typeof window !== "undefined" && typeof window.cancelIdleCallback === "function" && typeof idleId === "number") {
        window.cancelIdleCallback(idleId);
      } else {
        window.clearTimeout(idleId);
      }
    };
  }, [authToken]);
  useEffect(() => {
    if (!authToken || !dashboardExtrasReady) return;
    loadPaymentReminderLog(authToken).then(setReminderLogState).catch(() => setReminderLogState([]));
    loadTransactionConfirmationLog(authToken).then(setConfirmationLogState).catch(() => setConfirmationLogState([]));
  }, [authToken, detailId, dashboardExtrasReady]);
  useEffect(() => {
    if (role !== "owner" || !authToken || !dashboardExtrasReady) {
      setChitAttention(current => (current.length ? [] : current));
      return undefined;
    }
    // Wait for the workspace's active-scheme list; it re-runs this effect when it lands, and loading
    // before it only repeated every chit query on the dashboard.
    if (!activeChitSchemesLoaded) return undefined;
    let cancelled = false;
    loadUpcomingChitPayments(authToken)
      .then(rows => {
        if (!cancelled) setChitAttention(buildChitAttentionItems(buildChitUpcomingRows(rows || [])));
      })
      .catch(() => {
        if (!cancelled) setChitAttention([]);
      });
    return () => { cancelled = true; };
  }, [role, authToken, activeChitSchemes, activeChitSchemesLoaded, dashboardExtrasReady]);
  const runFinanceConfirmation = async (account, { resend = false } = {}) => {
    // Branch name / phone for the message and PDF; a branch manager's new account is in their branch.
    const branchId = account.branchId || lockedBranchId || "";
    const loanLike = account.branchInfo ? account : { ...account, branchId, branchInfo: receiptBranch(branches, branchId) };
    const eventType = eventTypeForFinanceLoan(loanLike);
    const variables = eventType === CONFIRMATION_EVENTS.monthly
      ? buildMonthlyAccountOpenedVariables(loanLike, orgSettings, workspace)
      : buildDailyAccountOpenedVariables(loanLike, orgSettings, workspace);
    const result = await sendTransactionConfirmation({
      token: authToken,
      eventType,
      sourceId: loanLike.id,
      phone: loanLike.phone,
      variables,
      settings: orgSettings,
      claimConfirmation: claimTransactionConfirmation,
      updateConfirmationStatus: updateTransactionConfirmationStatus,
      recordResend: recordTransactionConfirmationResend,
      resend,
      linkFor: () => accountOpeningLinkFor({ token: authToken, loan: loanLike, variables, settings: orgSettings }),
    });
    loadTransactionConfirmationLog(authToken).then(setConfirmationLogState).catch(() => {});
    return financeConfirmationToast(result);
  };
  const createAccount = async loan => {
    const result = await onCreateLoan(loan);
    setModal(null);
    const savedLoan = { ...loan, id: result?.accountId || loan.id, portalId: result?.portalId || "" };
    let whatsAppNotice = "";
    try {
      whatsAppNotice = await runFinanceConfirmation(savedLoan);
    } catch {
      whatsAppNotice = "WhatsApp confirmation could not be sent.";
    }
    if (result?.portalId && result?.pin) {
      setNewAccountPortal({ customerName: loan.customerName, portalId: result.portalId, pin: result.pin, whatsAppNotice });
    }
  };
  const portalNotice = newAccountPortal && <NewAccountPortalNotice customerName={newAccountPortal.customerName} portalId={newAccountPortal.portalId} pin={newAccountPortal.pin} whatsAppNotice={newAccountPortal.whatsAppNotice || ""} close={() => setNewAccountPortal(null)} />;
  const [draggedId, setDraggedId] = useState(null);
  const [dashboardCustomersOpen, setDashboardCustomersOpen] = useState({ daily: false, monthly: false });
  const touchTargetId = useRef(null);
  const touchPoint = useRef(null);
  const touchFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(touchFrame.current), []);
  const [orderError, setOrderError] = useState("");
  const saveOrder = async ids => {
    setOrderError("");
    try {
      await onCollectionOrderChange(ids);
    } catch (error) {
      setOrderError(`The new order was not saved. ${error?.message || "Check the connection and try again."}`);
    }
  };
  const orderToast = <Toasts items={[{ id: "collection-order", tone: "error", message: orderError, onClose: () => setOrderError("") }]} />;
  const activeLoans = loans.filter(loan => ["active", "overdue"].includes(loanStatus(loan)));
  const location = useLocation();
  const navigateTo = useNavigate();
  const openAccount = loan => navigateTo(accountPath(loan));
  // After an account is deleted the Users tab goes back to "choose a customer".
  const closeAccount = () => navigateTo(financeSectionPath(module, "users"), { replace: true });
  const chooseAccount = id => navigateTo(id ? accountPath({ kind: module, id }) : financeSectionPath(module, "users"));
  const goModuleSection = next => {
    if (next !== "customers") setStatusFilter("all");
    navigateTo(financeSectionPath(module, next));
  };
  // The tab, search and filters start afresh when the module changes or a sidebar link asks for it, and switching
  // accounts closes an open statement.
  const [appliedView, setAppliedView] = useState({ module: null, resetKey: null, accountId });
  const resetRequested = Boolean(location.state?.resetView) && appliedView.resetKey !== location.key;
  if (appliedView.module !== module || resetRequested || appliedView.accountId !== accountId) {
    setAppliedView({ module, resetKey: resetRequested ? location.key : appliedView.resetKey, accountId });
    if (appliedView.module !== module || resetRequested) {
      setFilter(module);
      setStatusFilter("all");
      setSearch("");
    }
    if (appliedView.accountId !== accountId) setStatementLoan(null);
  }
  useEffect(() => {
    if (module !== "all") window.scrollTo(0, 0);
  }, [module, appliedView.resetKey]);
  // On narrow screens the tab row scrolls sideways; keep the open tab in view.
  useEffect(() => {
    const tab = document.querySelector(".module-section-nav .module-section-tab.active");
    const nav = tab?.parentElement;
    if (nav && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
  }, [moduleSection, detailId]);
  const dedicatedModule = !customerMode && (module === "daily" || module === "monthly");
  // Daily / Monthly Finance keep one page frame (header, title, actions, tabs) for Overview, Customers and Reports;
  // only the content below the tabs changes.
  const inModule = module === "daily" || module === "monthly";
  const moduleName = module === "monthly" ? "Monthly" : "Daily";
  const moduleHeader = <header className="top"><div><div className="brand">{businessName || "My Finance Business"}</div><div className="sub">{isPartner ? "View-only partner" : isOwner ? "Financier dashboard" : "Collection agent dashboard"} · {moduleName} collections</div></div><TopActions logout={logout} profileHref="/profile" /></header>;
  const companyName = <p className="page-company-name">{businessName || "My Finance Business"}</p>;
  const agentHasBothBooks = !isOwner && loans.some(loan => loan.kind === "daily") && loans.some(loan => loan.kind === "monthly");
  const moduleToolbar = <div className="toolbar"><div>{companyName}{branchSwitcher}<h1 className="title">{moduleName} Finance</h1><p className="copy">{isPartner ? "View-only access to the same Daily and Monthly Finance records as the owner." : module === "monthly" ? "Monthly interest accounts and payment reminders." : "Daily 100-day collection accounts."}</p></div>{(isOwner || agentHasBothBooks) && <div className="tabs">{agentHasBothBooks && <><Button className={module === "daily" ? "primary" : ""} onClick={() => navigateTo(financeSectionPath("daily", moduleSection))}>Daily</Button><Button className={module === "monthly" ? "primary" : ""} onClick={() => navigateTo(financeSectionPath("monthly", moduleSection))}>Monthly</Button></>}{canWrite && <Button className="primary" onClick={() => setModal("new")}>+ New finance account</Button>}</div>}</div>;
  const moduleTabs = [["collections", "Today’s collections"], ["overview", "Overview"], ["customers", "Customers"], ["users", "Users"], ...(isOwner ? [["reports", "Reports"]] : [])];
  const moduleNav = <TabScroller><nav className="module-section-nav" aria-label="Module sections">{moduleTabs.map(([id, label]) => <button key={id} type="button" className={`module-section-tab ${moduleSection === id ? "active" : ""}`} aria-current={moduleSection === id ? "page" : undefined} onClick={() => goModuleSection(id)}>{label}</button>)}</nav></TabScroller>;
  const customerPool = customerMode
    ? loans.filter(loan => (statusFilter === "all" || loanStatus(loan) === statusFilter) && (module === "all" || loan.kind === module))
    : activeLoans.filter(loan => module === "all" || loan.kind === module);
  const shown = ((filter === "all" || module !== "all") ? customerPool : customerPool.filter(l => l.kind === filter)).filter(loan => `${loan.customerName} ${loan.phone} ${loan.address || ""}`.toLowerCase().includes(search.trim().toLowerCase())).filter(loan => !dedicatedModule || loanStatus(loan) === "active").sort((a, b) => a.collectionOrder - b.collectionOrder);
  const pagedCustomers = usePagedList(shown, `${module}|${moduleSection}|${filter}|${statusFilter}|${search}|${customerMode}`);
  const reorder = async targetId => {
    if (!canWrite || !draggedId || draggedId === targetId) return;
    const ordered = [...loans].sort((a, b) => a.collectionOrder - b.collectionOrder);
    const from = ordered.findIndex(l => l.id === draggedId), to = ordered.findIndex(l => l.id === targetId);
    const [moved] = ordered.splice(from, 1); ordered.splice(to, 0, moved);
    setDraggedId(null); await saveOrder(ordered.map(l => l.id));
  };
  const startTouchDrag = (event, accountId) => {
    if (!canWrite) return;
    touchTargetId.current = accountId;
    setDraggedId(accountId);
  };
  const moveTouchDrag = event => {
    const touch = event.touches?.[0];
    if (!touchTargetId.current || !touch) return;
    touchPoint.current = { x: touch.clientX, y: touch.clientY };
    trackTouchTarget();
    if (!touchFrame.current) touchFrame.current = requestAnimationFrame(scrollAtEdge);
  };
  const trackTouchTarget = () => {
    const { x, y } = touchPoint.current;
    const target = document.elementFromPoint(x, y)?.closest("[data-account-id]");
    if (!target) return;
    touchTargetId.current = target.dataset.accountId;
    markDropTarget(target);
  };
  // A long route does not fit on a phone: keep scrolling while the finger is held near the top or bottom.
  const scrollAtEdge = () => {
    touchFrame.current = 0;
    if (!touchTargetId.current || !touchPoint.current) return;
    const step = edgeScrollStep(touchPoint.current.y, window.innerHeight);
    if (!step) return;
    window.scrollBy(0, step);
    trackTouchTarget();
    touchFrame.current = requestAnimationFrame(scrollAtEdge);
  };
  const stopTouchDrag = () => {
    cancelAnimationFrame(touchFrame.current);
    touchFrame.current = 0;
    touchPoint.current = null;
    touchTargetId.current = null;
    markDropTarget(null);
  };
  const finishTouchDrag = async () => {
    const targetId = touchTargetId.current;
    stopTouchDrag();
    if (!targetId) { setDraggedId(null); return; }
    if (!customerMode && (module === "all" || collectionMode)) {
      const kind = module === "all" ? loans.find(loan => loan.id === targetId)?.kind : module;
      if (kind) await reorderDashboard(kind, targetId);
      else setDraggedId(null);
      return;
    }
    await reorder(targetId);
  };
  const reorderDashboard = async (kind, targetId) => {
    if (!canWrite || !draggedId || draggedId === targetId) { setDraggedId(null); return; }
    const source = loans.find(loan => loan.id === draggedId);
    const target = loans.find(loan => loan.id === targetId);
    if (!source || !target || source.kind !== kind || target.kind !== kind) { setDraggedId(null); return; }
    // Every account of this kind, whatever its status: the list also shows overdue accounts and ones finished today.
    const moving = loans.filter(loan => loan.kind === kind).sort(byCollectionOrderThenName);
    const nextMoving = reorderIds(moving.map(loan => loan.id), draggedId, targetId);
    setDraggedId(null);
    await saveOrder(mergeAccountOrder(loans, nextMoving, nextMoving));
  };
  const moduleLoans = module === "all" ? loans : loans.filter(loan => loan.kind === module);
  const total = moduleLoans.reduce((s, l) => s + (l.kind === "daily" ? l.collectionAmount : l.principal), 0);
  const addPayment = async t => {
    const loan = modal;
    const result = await onRecordPayment(loan, t);
    setModal(null);
    const transaction = result?.transaction;
    if (transaction?.receiptNumber) {
      const loanForReceipt = { ...loan, transactions: [...loan.transactions.filter(item => item.id !== transaction.id), transaction] };
      setReceiptSuccess(buildFinanceReceipt({ loan: loanForReceipt, transaction, settings: orgSettings, workspace }));
    }
  };
  useEffect(() => {
    if (!detail) { setKyc(null); return; }
    onLoadKyc(detail).then(setKyc).catch(() => setKyc(null));
  }, [detail?.id]);
  const newAccountModals = <>{canWrite && modal === "new" && <NewFinance branches={lockedBranchId ? [] : branches} defaultBranchId={selectedBranch} kind={module} close={() => setModal(null)} save={createAccount} />}{portalNotice}</>;
  if (inModule && collectionMode) return <main className={`shell finance-module-shell ${module}`}>{moduleHeader}{moduleToolbar}{moduleNav}<TodayCollections embedded loans={loans.filter(loan => loan.kind === module)} kind={module} isOwner={isOwner} businessName={businessName} collect={canCollect ? setModal : null} view={openAccount} canReorder={canWrite} canCollect={canCollect} draggedId={draggedId} setDraggedId={setDraggedId} onReorder={targetId => reorderDashboard(module, targetId)} startTouchDrag={startTouchDrag} moveTouchDrag={moveTouchDrag} finishTouchDrag={finishTouchDrag} cancelTouchDrag={() => { stopTouchDrag(); setDraggedId(null); }} />{canCollect && modal && modal !== "new" && <Payment loan={modal} close={() => setModal(null)} save={addPayment} />}{receiptSuccess && <ReceiptSuccessModal receipt={receiptSuccess} settings={orgSettings} token={authToken} onLogAction={onLogReceipt} close={() => setReceiptSuccess(null)} />}{newAccountModals}{orderToast}</main>;
  if (inModule && usersMode) {
    // Users tab: pick one customer account from the dropdown to see its full details below.
    const accounts = loans.filter(loan => loan.kind === module).sort((a, b) => a.customerName.localeCompare(b.customerName));
    const loan = detail ? loans.find(l => l.id === detail.id) : null;
    if (loan && statementLoan && isOwner) {
      return <CustomerStatementPage mode="finance" loans={loans} focusLoan={statementLoan} settings={orgSettings} back={() => setStatementLoan(null)} />;
    }
    // With nobody chosen yet, open the first customer in the list.
    if (!detail && accounts.length) return <Navigate to={accountPath(accounts[0])} replace />;
    const picker = accounts.length ? <CustomerSwitcher accounts={accounts} selectedId={loan?.id || ""} onChange={chooseAccount} kindLabel={moduleName.toLowerCase()} /> : null;
    const body = loan
      ? <><OperationsDetail embedded branchLabel={showBranches ? branchName(branches, loan.branchId) : ""} moveBranch={role === "owner" && showBranches ? setMoveLoan : null} loan={loan} relatedLoans={loans.filter(item => item.customerId && item.customerId === loan.customerId)} collect={canCollect ? setModal : null} edit={canWrite ? setEditLoan : null} remove={canDelete ? async account => { await onDeleteLoan(account); closeAccount(); } : null} portal={canWrite ? setPortalLoan : null} kyc={kyc} editKyc={canWrite ? setEditKycLoan : null} isOwner={isOwner} canWrite={canWrite} changeStatus={onStatusChange} editPaymentNote={onPaymentNoteChange} correctPayment={onPaymentCorrect} deletePayment={canDelete ? onPaymentDelete : null} orgSettings={orgSettings} authToken={authToken} workspace={workspace} onLogReceipt={onLogReceipt} reminderLog={reminderLogState} confirmationLog={confirmationLogState} onStatement={setStatementLoan} onResendConfirmation={account => runFinanceConfirmation(account, { resend: true })} />{moveLoan && <MoveBranchDialog loan={moveLoan} branches={branches} close={() => setMoveLoan(null)} save={saveMove} />}{canWrite && editLoan && <EditAccount loan={loan} close={() => setEditLoan(null)} save={onUpdateLoan} />}{canWrite && portalLoan && <CustomerPortalSetup loan={loan} close={() => setPortalLoan(null)} save={onSaveCustomerPortal} />}{canWrite && editKycLoan && <KycEditor loan={loan} current={kyc} close={() => setEditKycLoan(null)} save={async (account, aadhaar, pan) => { await onSaveKyc(account, aadhaar, pan); setKyc(await onLoadKyc(account)); }} />}</>
      : <EmptyState title={detail && accounts.length ? "This customer could not be found" : `No ${moduleName.toLowerCase()} customers yet`} copy={detail && accounts.length ? "The account may have been deleted. Pick another customer from the list." : "Customers appear here once you add a finance account."} />;
    return <main className={`shell finance-module-shell ${module}`}>{moduleHeader}{moduleToolbar}{moduleNav}{picker}{body}{canCollect && modal && modal !== "new" && <Payment loan={modal} close={() => setModal(null)} save={addPayment} />}{receiptSuccess && <ReceiptSuccessModal receipt={receiptSuccess} settings={orgSettings} token={authToken} onLogAction={onLogReceipt} close={() => setReceiptSuccess(null)} />}{newAccountModals}</main>;
  }
  if (!customerMode && module === "all") {
    const dailyCustomers = loans.filter(loan => loan.kind === "daily" && loanStatus(loan) === "active").sort(byCollectionOrderThenName);
    const monthlyCustomers = loans.filter(loan => loan.kind === "monthly" && loanStatus(loan) === "active").sort(byCollectionOrderThenName);
    // Agents only see the finance modules they hold assigned accounts in (e.g. a route-only agent sees neither).
    const accountsCollector = !isOwner && workspace?.collectionScope === "accounts";
    const showDaily = isOwner || (!accountsCollector && loans.some(loan => loan.kind === "daily"));
    const showMonthly = isOwner || (!accountsCollector && loans.some(loan => loan.kind === "monthly"));
    const attention = buildTodaysActionList({
      canCollect,
      dailyLoans: dailyCustomers,
      monthlyLoans: monthlyCustomers.map(loan => ({ ...loan, attentionDueAmount: monthlyInterestPending(loan) })),
      chitAttention,
      today: today(),
    });
    return <main className="shell dashboard-home">{orderToast}<header className="top"><div><div className="brand">{businessName || "My Finance Business"}</div><div className="sub">{isPartner ? "View-only partner" : isOwner ? "Financier dashboard" : "Collection agent dashboard"}</div></div><TopActions logout={logout} profileHref="/profile" /></header><div className="toolbar"><div>{companyName}{branchSwitcher}<h1 className="title">Dashboard</h1><p className="copy">{isPartner ? "View-only overview of Daily and Monthly Finance." : isOwner ? "Overview of your active finance customers and Chit Fund schemes." : accountsCollector ? `Collect ${businessName || "your company"} customers on your routes.` : "Your assigned finance and chit customers."}</p></div></div>{isOwner && <AttentionCenterCard attention={attention} kicker="Today's actions" onNavigate={href => {
      trackProductEvent("attention_navigate", { module: href?.panel || "", section: href?.section || "" });
      if (href?.panel === "chit") {
        navigateTo(workspacePaths.chit);
        return;
      }
      if (href?.panel === "accounts") {
        navigateTo(accountsPath({ section: href.reportTab ? "reports" : href.section || "overview", reportTab: href.reportTab || "daybook" }));
        return;
      }
      if (href?.panel === "daily" || href?.panel === "monthly") {
        if (href.section === "collections") {
          navigateTo(collectionsPath(href.panel));
          return;
        }
        if (href.detailId) { const target = loans.find(loan => loan.id === href.detailId); if (target) openAccount(target); }
        else navigateTo(modulePath(href.panel));
      }
    }} />}{isOwner && <AnomalyReviewCard review={buildAnomalyReview({ today: today(), loans: [...dailyCustomers, ...monthlyCustomers] })} onNavigate={href => { if (href?.panel === "daily" || href?.panel === "monthly") navigateTo(collectionsPath(href.panel)); }} />}{showBranches && !lockedBranchId && selectedBranch === ALL_BRANCHES && <BranchComparisonCard loans={allLoans} branches={branches} title="Branches today" compact />}{isOwner && !branchLimited && authToken && dashboardExtrasReady && <AccountsSummaryCard token={authToken} moneyFmt={money} onOpen={() => navigateTo(workspacePaths.cashbook)} />}{authToken && dashboardExtrasReady && workspace?.collectionScope !== "finance" && !isPartner && <RouteCollectionsEntryCard token={authToken} onOpen={() => navigateTo(workspacePaths.routeCollections)} />}{(isOwner || !accountsCollector) && !showDaily && !showMonthly && <section className="card"><p className="copy">No Daily or Monthly Finance customers are assigned to you yet.</p></section>}{showDaily && <DashboardFinanceSection title="Daily Finance" customerLabel="Active Daily Customers" kind="daily" loans={dailyCustomers} customersOpen={dashboardCustomersOpen.daily} onToggleCustomers={() => setDashboardCustomersOpen(current => ({ ...current, daily: !current.daily }))} onView={openAccount} canReorder={canWrite} showPnl={isOwner} draggedId={draggedId} setDraggedId={setDraggedId} onReorder={id => reorderDashboard("daily", id)} startTouchDrag={startTouchDrag} moveTouchDrag={moveTouchDrag} finishTouchDrag={finishTouchDrag} cancelTouchDrag={() => { stopTouchDrag(); setDraggedId(null); }} />}{showMonthly && <DashboardFinanceSection title="Monthly Finance" customerLabel="Active Monthly Customers" kind="monthly" loans={monthlyCustomers} customersOpen={dashboardCustomersOpen.monthly} onToggleCustomers={() => setDashboardCustomersOpen(current => ({ ...current, monthly: !current.monthly }))} onView={openAccount} canReorder={canWrite} showPnl={isOwner} draggedId={draggedId} setDraggedId={setDraggedId} onReorder={id => reorderDashboard("monthly", id)} startTouchDrag={startTouchDrag} moveTouchDrag={moveTouchDrag} finishTouchDrag={finishTouchDrag} cancelTouchDrag={() => { stopTouchDrag(); setDraggedId(null); }} />}{portalNotice}{receiptSuccess && <ReceiptSuccessModal receipt={receiptSuccess} settings={orgSettings} token={authToken} onLogAction={onLogReceipt} close={() => setReceiptSuccess(null)} />}</main>;
  }
  if (dedicatedModule && isOwner && moduleSection === "reports") {
    return <main className={`shell finance-module-shell ${module}`}>{moduleHeader}{moduleToolbar}{moduleNav}{showBranches && !lockedBranchId && selectedBranch === ALL_BRANCHES && <BranchComparisonCard loans={allLoans.filter(loan => loan.kind === module)} branches={branches} title={`${module === "monthly" ? "Monthly" : "Daily"} Finance by branch`} />}<PortfolioReport loans={loans.filter(loan => loan.kind === module)} token={authToken} lockedKind={module} showChit={false} embedded title={`${module === "monthly" ? "Monthly" : "Daily"} Reports`} />{canWrite && modal === "new" && <NewFinance branches={lockedBranchId ? [] : branches} defaultBranchId={selectedBranch} kind={module} close={() => setModal(null)} save={createAccount} />}{portalNotice}</main>;
  }
  {
    const loans = moduleLoans;
    const totalProfit = loans.reduce((sum, loan) => sum + realizedProfit(loan), 0), totalLoss = loans.reduce((sum, loan) => sum + realizedLoss(loan), 0);
  return <main className={`shell finance-module-shell ${module}`}>{inModule ? <>{moduleHeader}{moduleToolbar}{moduleNav}</> : <><header className="top"><div><div className="brand">{businessName || "My Finance Business"}</div><div className="sub">{isOwner ? "Financier dashboard" : "Collection agent dashboard"}{dedicatedModule ? ` · ${module === "monthly" ? "Monthly" : "Daily"} collections` : " · Daily & monthly collections"}</div></div><TopActions logout={logout} profileHref="/profile" /></header><div className="toolbar"><div>{companyName}{branchSwitcher}<h1 className="title">{customerMode ? "Customers" : module === "monthly" ? "Monthly Finance" : module === "daily" ? "Daily Finance" : "Finance portfolio"}</h1>{customerMode ? <p className="copy">Manage active and historical customer accounts.</p> : dedicatedModule ? <p className="copy">{module === "monthly" ? "Monthly interest accounts and payment reminders." : "Daily 100-day collection accounts."}</p> : !isOwner && <p className="copy">View assigned accounts and record only collections you receive.</p>}</div><div className="tabs">{customerMode ? <Button onClick={() => goModuleSection("overview")}>← Dashboard</Button> : <><Button onClick={() => goModuleSection("collections")}>Today’s collections</Button>{canWrite && <Button className="primary" onClick={() => setModal("new")}>+ New finance account</Button>}</>}</div></div></>}<div className="finance-module-body">{module === "monthly" && !customerMode && <UpcomingPaymentsSection moduleType="monthly" loans={loans} token={authToken} settings={orgSettings} workspace={workspace} isOwner={isOwner} />}<div className="grid metrics"><Metric label={dedicatedModule ? "Active customers" : "Customers"} value={dedicatedModule ? loans.filter(loan => loanStatus(loan) === "active").length : loans.length} color="blue" onClick={dedicatedModule ? () => goModuleSection("customers") : undefined} /><Metric label="Amount financed" value={money(total)} color="gold" /><Metric label="Amounts received" value={money(loans.reduce((s, l) => s + loanPaid(l), 0))} color="green" /><Metric label="Outstanding" value={money(loans.reduce((s, l) => s + loanBalance(l), 0))} color="red" />{isOwner && <Metric label="Profit / loss" value={`${money(totalProfit)} / ${money(totalLoss)}`} color={totalLoss ? "red" : "green"} />}</div>{dedicatedModule && !customerMode && <FinanceInsightsBrief kind={module} loans={loans} isOwner={isOwner} onViewCustomers={() => goModuleSection("customers")} />}</div><div className="card"><div className="toolbar"><strong>{customerMode ? "All customer accounts" : dedicatedModule ? "Active customers" : "Open collection accounts"}</strong>{!dedicatedModule && <div className="table-filters">{customerMode && <SegmentedControl label="Account status" options={[{ id: "all", label: "All" }, { id: "active", label: "Active" }, { id: "completed", label: "Completed" }, { id: "closed", label: "Closed" }, { id: "bankrupt", label: "Defaulters" }]} value={statusFilter} onChange={setStatusFilter} />}{module === "all" && <SegmentedControl label="Finance type" options={[...(customerMode ? [] : [{ id: "all", label: "All" }]), { id: "daily", label: "Daily" }, { id: "monthly", label: "Monthly" }]} value={filter} onChange={setFilter} />}</div>}</div><div className="customer-search"><input aria-label="Search customer" placeholder="Search name, phone, or address" value={search} onChange={event => setSearch(event.target.value)} />{search && <Button onClick={() => setSearch("")}>Clear</Button>}</div><div className="table"><table><thead><tr>{canWrite && <th>Route</th>}<th>Customer</th><th>Finance</th><th>Amount financed</th><th>Paid</th><th>Balance</th>{dedicatedModule && module === "monthly" && <th>Next due</th>}<th>Status</th><th></th></tr></thead><tbody>{pagedCustomers.items.map((l, index) => <tr key={l.id} data-account-id={l.id} className={draggedId === l.id ? "route-row-dragging" : ""} draggable={canWrite} onDragStart={() => setDraggedId(l.id)} onDragEnd={() => setDraggedId(null)} onDragOver={e => canWrite && e.preventDefault()} onDrop={() => reorder(l.id)}><td className={canWrite ? "small route-handle" : "small"} onTouchStart={event => startTouchDrag(event, l.id)} onTouchMove={moveTouchDrag} onTouchEnd={finishTouchDrag} onTouchCancel={() => { stopTouchDrag(); setDraggedId(null); }}>{canWrite && `↕ ${pagedCustomers.from + index}`}</td><td><div style={{ display:"flex", alignItems:"center", gap:10 }}><span style={{ width:34, height:34, borderRadius:"50%", display:"grid", placeItems:"center", background:"rgba(114,170,255,.16)", color:C.blue, fontWeight:700 }}>{l.customerName.charAt(0).toUpperCase()}</span><div><strong>{l.customerName}</strong><br /><a className="small phone-link" href={`tel:${l.phone}`}>{l.phone}</a></div></div></td><td>{l.kind === "daily" ? "Daily · 100 days" : "Monthly interest"}<br /><span className="small">{l.kind === "monthly" ? `${annualRate(l, today())}% per month` : `${money(l.dailyCollection)}/day`}</span>{l.kind === "daily" && loanStatus(l) === "active" && <><br /><span className="small">{`Day ${dailyProgress(l).completed} / 100 · ${dailyProgress(l).completed} completed · ${dailyProgress(l).remaining} remaining`}</span></>}{accountOutcome(l) && <><br /><span className="small">{`${accountOutcome(l).label} date: ${accountOutcome(l).date || "Not recorded"}${accountOutcome(l).days ? ` · ${accountOutcome(l).label} in ${accountOutcome(l).days} days` : ""}`}</span></>}</td><td>{money(l.kind === "daily" ? l.collectionAmount : l.principal)}</td><td className="green">{money(loanPaid(l))}</td><td className="red">{money(loanBalance(l))}</td>{dedicatedModule && module === "monthly" && <td>{formatReceiptDate(nextMonthlyPayment(l, today())?.dueDate) || "—"}</td>}<td><Badge status={loanStatus(l)} /></td><td><Button onClick={() => openAccount(l)}>View</Button>{canCollect && ["active", "overdue"].includes(loanStatus(l)) && (() => { const dueEligible = l.kind !== "daily" || isDailyCollectionDueOn(l); const paid = collectedOn(l); return <Button className="primary" disabled={!dueEligible || paid} onClick={() => dueEligible && !paid && setModal(l)}>{!dueEligible ? "Starts tomorrow" : paid ? "Collected today" : "Collect"}</Button>; })()}</td></tr>)}</tbody></table></div><AccPager page={pagedCustomers.page} pages={pagedCustomers.pages} total={pagedCustomers.total} from={pagedCustomers.from} to={pagedCustomers.to} onPage={pagedCustomers.setPage} noun="customers" />{shown.length === 0 && <p className="small spacer">No customers match your search.</p>}</div>{canWrite && modal === "new" && <NewFinance branches={lockedBranchId ? [] : branches} defaultBranchId={selectedBranch} kind={module === "monthly" || module === "daily" ? module : (filter === "monthly" || filter === "daily" ? filter : "daily")} close={() => setModal(null)} save={createAccount} />}{canCollect && modal && modal !== "new" && <Payment loan={modal} close={() => setModal(null)} save={addPayment} />}{portalNotice}{receiptSuccess && <ReceiptSuccessModal receipt={receiptSuccess} settings={orgSettings} token={authToken} onLogAction={onLogReceipt} close={() => setReceiptSuccess(null)} />}</main>;
  }
}
