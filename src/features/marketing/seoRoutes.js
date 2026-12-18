// Per-page SEO for the public marketing pages. Plain data (no JSX) so vite.config.js can read it at build time.
// The build writes dist/<path>/index.html for each entry with its own title, description, canonical and a
// readable text snapshot inside #root (React replaces it on load). MarketingLayout uses the same data to keep
// the head tags right on client-side navigation. Keep `h1`/`text` in step with what the page itself says.
export const SITE_ORIGIN = "https://myfintracker.com";

export const SEO_ROUTES = [
  {
    path: "/",
    title: "MyFinTracker — Accounting and collections on your phone",
    description: "MyFinTracker runs daily and monthly finance, chit funds, cashbook, and GST-ready accounts together — on the web and on your phone. Counter keeps billing going offline for 48 hours.",
    h1: "MyFinTracker: collections, chits, and company books.",
    text: [
      "MyFinTracker runs daily and monthly finance, chit funds, the cashbook, and GST-ready accounts together, on the web and on your phone.",
      "Counter keeps cash and UPI billing going for 48 hours offline, then syncs the sales.",
      "Start with a 3-month free trial. No payment to start.",
    ],
  },
  {
    path: "/finance",
    title: "Finance — daily and monthly lending book | MyFinTracker",
    description: "Daily and monthly lending accounts, collections, a MyFinTracker credit score from payment history, and the profit on the lending book in one place.",
    h1: "Every loan and every collection, in one lending book.",
    text: [
      "Daily and monthly lending accounts, collections, a MyFinTracker credit score from payment history, and the profit on the lending book in one place.",
      "See who has paid today and who is still due, give agents only the accounts you assign, send receipts and WhatsApp reminders, and review daily and monthly P&L.",
    ],
  },
  {
    path: "/auction-chit",
    title: "Chit Fund software — auction and fixed schemes | MyFinTracker",
    description: "Run auction and fixed chit schemes with members, monthly bids, and live bidding. Commission and dividend follow the scheme rules.",
    h1: "Every scheme, bid, and dividend, in one chit book.",
    text: [
      "Run auction and fixed schemes with members, monthly bids, and live bidding. Commission and dividend follow the scheme rules.",
      "Keep members, tickets, and guarantors on each scheme, track each member's installment month by month, and share month statements.",
    ],
  },
  {
    path: "/accounts-overview",
    title: "Accounts — billing, books, and GST preparation | MyFinTracker",
    description: "Bill from Counter POS — including 48 hours offline — post vouchers, keep stock and payroll, attach bill proofs, and hand a GST-ready month to your CA.",
    h1: "Billing, books, and GST preparation, in one company book.",
    text: [
      "Bill from Counter POS — including 48 hours offline — post vouchers, keep stock and payroll, attach bill proofs, and hand a GST-ready month to your CA.",
      "Vouchers save only when debit equals credit. GST summaries come from posted vouchers, and bank reconciliation matches statement lines to vouchers you accept.",
    ],
  },
  {
    path: "/counter-pos",
    title: "Counter POS — billing that works offline | MyFinTracker",
    description: "Walk-in and khata sales post into the books. Cash and UPI bills keep working for 48 hours offline, then sync into Accounts and stock.",
    h1: "Counter POS for walk-in and khata sales.",
    text: [
      "Walk-in and khata sales post into the books. If the line drops, cash and UPI bills stay on this device for 48 hours.",
      "When internet is back, those sales sync into Accounts and stock. Charge posts the sale, updates stock, and can print or share the receipt.",
    ],
  },
  {
    path: "/ai",
    title: "AI that reviews the books with you | MyFinTracker",
    description: "MyFinTracker reads your own records and points out what needs a look: cash that may run short, costs that rose, GST details to fix, bank lines to match, and stock to reorder.",
    h1: "AI that reviews the books with you.",
    text: [
      "MyFinTracker reads your own records and points out what needs a look: cash that may run short, costs that rose, GST details to fix, bank lines to match, stock to reorder, and items past or near expiry.",
      "Every suggestion shows its reason. You post the voucher, approve the match, and send the message.",
    ],
  },
  {
    path: "/solutions",
    title: "Solutions for finance businesses, chit operators and shops | MyFinTracker",
    description: "One platform for finance businesses, chit operators, shops, traders, service companies, and small and medium businesses.",
    h1: "One platform, for the work you already do.",
    text: ["Finance businesses, chit operators, shops, traders, service companies, and small and medium businesses. Each link opens a module that is in MyFinTracker today."],
  },
  {
    path: "/how-it-works",
    title: "How MyFinTracker works",
    description: "MyFinTracker organises the workspace and suggests a next look. Posting, bidding results, and messages wait for a person.",
    h1: "You stay in control of every record.",
    text: ["MyFinTracker organises the workspace and suggests a next look. Posting, bidding results, and messages wait for a person."],
  },
  {
    path: "/security",
    title: "Security — access, isolation, and review | MyFinTracker",
    description: "How MyFinTracker keeps each business's data separate, limits what each role can see, and keeps a record you can review.",
    h1: "Access, isolation, and review.",
    text: ["Each business's data stays separate. Owners, agents, cashiers, and members each open their own view, and giving a collector access does not open the owner workspace."],
  },
  {
    path: "/pricing",
    title: "Pricing — 3-month free trial | MyFinTracker",
    description: "Pay for the MyFinTracker modules you need. Every module included free for 3 months, no payment to start.",
    h1: "Pay for the modules you need.",
    text: ["Every module is included for a 3-month free trial with no payment to start. After that, pay monthly or yearly for the modules your business uses."],
  },
  {
    path: "/about",
    title: "About MyFinTracker",
    description: "MyFinTracker puts accounts, collections, customers, and chit funds in one workspace that opens on a laptop and installs on iPhone and Android.",
    h1: "One login for the books, the collections, and the chit.",
    text: ["Many finance businesses, chit fund operators, and traders keep the accounts in one place, collections in a notebook, and customers in a spreadsheet or on WhatsApp. MyFinTracker puts that work in one workspace that opens on a laptop and installs on iPhone and Android."],
  },
  {
    path: "/founder",
    title: "Sudheer Kumar Buyyani, CEO and Founder — MyFinTracker",
    description: "Sudheer Kumar Buyyani founded MyFinTracker so a business can keep accounting, collections, customers, and chit funds in one workspace.",
    h1: "Sudheer Kumar Buyyani",
    text: ["Sudheer founded MyFinTracker so a business can keep accounting, collections, customers, and chit funds in one workspace."],
  },
  {
    path: "/contact",
    title: "Contact MyFinTracker — request a demo",
    description: "Tell us about your business and what you want to see in MyFinTracker. We'll call you back to set up a demo.",
    h1: "Request a demo.",
    text: ["Tell us about your business and what you want to see. We'll call you back to set up a time."],
  },
  { path: "/privacy", title: "Privacy policy — MyFinTracker", description: "How MyFinTracker collects, uses, and protects your information.", h1: "Privacy policy", text: [] },
  { path: "/terms", title: "Terms of use — MyFinTracker", description: "The terms for using MyFinTracker.", h1: "Terms of use", text: [] },
];

export function seoForPath(pathname) {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return SEO_ROUTES.find(route => route.path === clean) || null;
}
