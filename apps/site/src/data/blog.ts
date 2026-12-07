/**
 * The blog (owner, December 4, 2026): a short story, the pain, the ways out with pros and cons,
 * a "which one fits you?" path, next steps, one free tool and one line on Qash. Grade 8 English:
 * short sentences, everyday words. People in stories are made up and say so. Facts are general
 * and checked; example numbers come from the app's own rules (bills.payoff_plan). Education, not
 * financial advice. A new post is a new entry here; the index, its page, the sitemap and the
 * share picture follow.
 */
import { dollars, PLANS } from "./plans.ts";

const PRIVATE = PLANS.find((p) => p.key === "private");
const CONNECTED = PLANS.find((p) => p.key === "connected");

export interface BlogOption {
  name: string;
  pros: string;
  cons: string;
  fits: string;
}
export interface BlogFlow {
  title: string;
  sources: Array<{ label: string; value: number }>;
  deductions: Array<{ label: string; value: number }>;
  spending: Array<{ label: string; value: number }>;
  surplusLabel: string;
  note: string;
}
export interface BlogPost {
  slug: string;
  /** Topics: shown as chips, used by blog search and written into the page as article tags. */
  tags: string[];
  title: string;
  /** The words people type into search. */
  searchTitle: string;
  /** The first line a reader sees: the pain in one sentence. */
  hook: string;
  dek: string;
  /** ISO date published. */
  date: string;
  minutes: number;
  hero: "debt" | "school" | "family" | "house" | "budget" | "spend" | "busy" | "sheet";
  /** A made-up person in a common spot. */
  story: string[];
  /** "Sound familiar?": three short pains. */
  pains: Array<{
    icon: "clock" | "money" | "maze" | "stack" | "heart" | "car" | "phone" | "lock";
    text: string;
  }>;
  options: BlogOption[];
  /** Which one fits you: a situation (with age, income or credit) and the way it points to. */
  paths: Array<{ when: string; way: string }>;
  /** A drawn chart under the options, when the post has numbers. */
  chart?: {
    title: string;
    bars: Array<{ label: string; value: number; text: string; tone: "a" | "b" | "warn" }>;
    note: string;
  };
  /** A money-flow (Sankey) diagram: made-up dollars a month that add up. */
  flow?: BlogFlow;
  steps: string[];
  tool: { href: string; label: string; line: string };
  kicker: string;
  /** Where the kicker points: How it works unless a post says otherwise. */
  kickerLink?: { href: string; label: string };
}

export const POSTS: BlogPost[] = [
  {
    slug: "spreadsheet-or-budgeting-app",
    tags: ["Budgeting", "Apps"],
    title: "Spreadsheet or budgeting app? When each one wins",
    searchTitle: "Google Sheets vs budgeting apps: which is better for your budget?",
    hook: "You tried three budgeting apps. A plain spreadsheet still works better.",
    dek: "Why people quit apps, and how to pick the setup you'll keep.",
    date: "2026-12-05",
    minutes: 2,
    hero: "sheet",
    story: [
      "Casey tried three apps. One kept pushing a paid service. One wanted every purchase sorted by hand. One couldn't connect to Casey's bank.",
      "So Casey went back to a spreadsheet. It's slower, but Casey trusts it.",
    ],
    pains: [
      { icon: "money", text: "Apps that keep selling you extras." },
      { icon: "stack", text: "Sorting every single purchase by hand." },
      { icon: "lock", text: "Your bank won't connect." },
    ],
    options: [
      {
        name: "A spreadsheet",
        pros: "Free and fully yours. Any layout, any formula.",
        cons: "You type or paste everything. No reminders.",
        fits: "You like control and enjoy numbers.",
      },
      {
        name: "Spreadsheet plus your bank's download",
        pros: "Most banks let you download a CSV file. Paste it in, no typing.",
        cons: "Still sorted by hand. Needs a monthly habit.",
        fits: "Spreadsheet fans who hate typing.",
      },
      {
        name: "An app that links your bank",
        pros: "Updates on its own. Bills and paydays found for you.",
        cons: "Some banks won't connect. Watch for upsells and ads.",
        fits: "You want it automatic and your bank is supported.",
      },
      {
        name: "An app that reads statements",
        pros: "Works with almost any bank that gives you a statement file. Nothing to link.",
        cons: "You upload a file each month.",
        fits: "Your bank won't connect, or you'd rather not link.",
      },
    ],
    paths: [
      { when: "You love formulas", way: "A spreadsheet. Keep it." },
      { when: "You hate typing", way: "Paste your bank's CSV into the sheet." },
      { when: "Your bank won't connect", way: "An app that reads statement files." },
      { when: "Tired of sorting", way: "An app that remembers how you sort each store." },
    ],
    steps: [
      "Write down why you quit the last app.",
      "Before you pay for an app, check its pricing for add-ons and upsells.",
      "Check that it works with every bank you use, or reads their statements.",
      "Make sure you can export your data. Then you're never stuck.",
    ],
    tool: {
      href: "/how-it-works",
      label: "See how statement upload works",
      line: "Pick your bank's CSV, OFX or PDF file. It's read on your device, never uploaded.",
    },
    kicker:
      "Qash has no add-ons to sell, remembers how you sort each store, works with almost any bank through statements, and exports to CSV any time.",
    kickerLink: { href: "/compare", label: "Compare Qash" },
  },
  {
    slug: "are-money-apps-worth-it-for-busy-families",
    tags: ["Budgeting", "Family", "Apps"],
    title: "Are money apps worth it for a busy family?",
    searchTitle: "Are money management apps worth it? Budgeting for busy couples with kids",
    hook: "Two jobs, two kids, three bank accounts. Every money plan falls apart by Wednesday.",
    dek: "Four ways for busy couples to see their money, from free to automatic.",
    date: "2026-12-05",
    minutes: 2,
    hero: "busy",
    story: [
      "Mike and Dana both work shifts. They have a baby, a 10-year-old, and a calendar full of doctor visits.",
      "They have his account, hers, and a joint one for bills. They sat down to budget twice. It never stuck.",
    ],
    pains: [
      { icon: "clock", text: "No time to sit down and track." },
      { icon: "stack", text: "Three accounts, no clear picture." },
      { icon: "maze", text: "Plans fall apart by midweek." },
    ],
    options: [
      {
        name: "Yours, mine, ours on autopilot",
        pros: "Each payday, a set amount moves to the bills account on its own. No tracking needed.",
        cons: "You still don't see where the rest goes.",
        fits: "Steady paychecks and bills that don't change much.",
      },
      {
        name: "A 15-minute weekly check-in",
        pros: "Free. Short enough to keep doing. You both stay on the same page.",
        cons: "Easy to skip in a busy week.",
        fits: "Couples who can protect one short slot a week.",
      },
      {
        name: "A shared spreadsheet",
        pros: "Free. You both see the same numbers.",
        cons: "Someone has to type it all in. It falls behind fast.",
        fits: "One partner who likes numbers and has time.",
      },
      {
        name: "An app that links all your accounts",
        pros: "Every account in one view, updated on its own. Bills and paydays spotted for you.",
        cons: "A monthly cost. Check how each app makes money and handles your data.",
        fits: "Busy couples with several accounts.",
      },
    ],
    paths: [
      { when: "Little time, steady pay", way: "Automatic transfers to the bills account." },
      { when: "You both want to see everything", way: "An app that links every account." },
      { when: "Money is tight right now", way: "Free first: transfers plus a weekly check-in." },
      { when: "One of you loves numbers", way: "A shared spreadsheet." },
    ],
    steps: [
      "Add up the bills that come out of the joint account each month.",
      "Set an automatic transfer from each paycheck to cover them.",
      "Pick 15 minutes a week to look together. Same time every week.",
      "Try one app or method for a month before you judge it.",
    ],
    tool: {
      href: "/what-if",
      label: "Try the free What if calculator",
      line: "See what your subscriptions really cost, and how long your savings would last. It runs on the page. Nothing is sent.",
    },
    kicker: `Qash Connected links up to 5 banks or cards, read-only, and one plan covers you both: ${dollars(CONNECTED?.monthlyCents ?? 0)} a month. No ads, and it can't move your money. Try it ${CONNECTED?.trialDays ?? 3} days free, no card.`,
    kickerLink: { href: "/pricing#connected", label: "See Connected" },
  },
  {
    slug: "am-i-spending-too-much",
    tags: ["Budgeting", "Student loans"],
    title: "Am I spending too much, or not earning enough?",
    searchTitle:
      "Am I spending too much? How to check your spending before student loan payments start",
    hook: "Your loan bill starts soon. You can't tell if the problem is your spending or your pay.",
    dek: "A simple yardstick, then four ways to make room.",
    date: "2026-12-05",
    minutes: 2,
    hero: "spend",
    story: [
      "Riley is 22, just graduated, and works full time while looking for a job in their field. Pay covers rent, food and fun, with a little left over.",
      "In January, a $580 loan bill starts. Riley wonders: am I spending too much?",
    ],
    pains: [
      { icon: "maze", text: "You don't know what normal spending looks like." },
      { icon: "clock", text: "Loan bills start before the career pay does." },
      { icon: "heart", text: "Cutting back feels like giving up everything." },
    ],
    options: [
      {
        name: "Check against 50/30/20",
        pros: "A quick yardstick: 50% needs, 30% wants, 20% savings and debt, of take-home pay.",
        cons: "Rough. In high-rent cities, needs often run over 50%.",
        fits: "Anyone who wants a reference point.",
      },
      {
        name: "Trim your top two wants",
        pros: "Small cuts to your biggest spends free the most money.",
        cons: "You need a month of tracking to see them.",
        fits: "A big card bill with lots of mixed spending.",
      },
      {
        name: "Lower the loan bill",
        pros: "Federal loans offer plans based on your income. Private lenders may offer help too.",
        cons: "A lower payment can cost more over time.",
        fits: "Entry-level pay and federal loans.",
      },
      {
        name: "Earn a little more",
        pros: "Extra shifts or a side gig cover the gap without cuts.",
        cons: "Takes time and energy while you job hunt.",
        fits: "A job with extra hours available.",
      },
    ],
    paths: [
      { when: "Wants over 30% of take-home", way: "Trim your top two wants." },
      {
        when: "Rent over a third of take-home",
        way: "It's not just spending. Look at pay or rent.",
      },
      { when: "Federal loans, entry-level pay", way: "Ask about an income-based plan." },
      { when: "Extra shifts available", way: "Earn a little more while you look." },
    ],
    chart: {
      title: "50/30/20 on $3,600 take-home a month (made-up)",
      bars: [
        { label: "Needs: rent, bills, transport", value: 1800, text: "$1,800 a month", tone: "b" },
        {
          label: "Wants: food out, fun, shopping",
          value: 1080,
          text: "$1,080 a month",
          tone: "warn",
        },
        { label: "Savings and debt, loans included", value: 720, text: "$720 a month", tone: "a" },
      ],
      note: "Over in one bucket? That's where to look first.",
    },
    flow: {
      title: "Follow one made-up month: where $6,000 goes",
      sources: [
        { label: "Salary", value: 5000 },
        { label: "Room rented out", value: 700 },
        { label: "Side gig", value: 300 },
      ],
      deductions: [
        { label: "Taxes", value: 1100 },
        { label: "Health insurance", value: 250 },
      ],
      spending: [
        { label: "Mortgage", value: 1800 },
        { label: "Loan payment", value: 580 },
        { label: "Groceries", value: 500 },
        { label: "Eating out and fun", value: 450 },
        { label: "Transport", value: 300 },
        { label: "Travel", value: 250 },
        { label: "Home and car insurance", value: 200 },
        { label: "Health costs", value: 150 },
      ],
      surplusLabel: "Left to save",
      note: "Draw your own month like this. The widest bands are where to look first.",
    },
    steps: [
      "Add up last month: needs, wants, and savings and debt.",
      "Compare each with 50/30/20 of your take-home pay.",
      "Pick your two biggest wants. Set a monthly limit for each.",
      "Before the first loan bill, ask your loan servicer about payment plans.",
    ],
    tool: {
      href: "/what-if",
      label: "Try the free What if calculator",
      line: "See what your subscriptions really cost in a year, and what a small cut adds up to. It runs on the page. Nothing is sent.",
    },
    kicker:
      "Qash sorts your spending into needs and wants and shows your 50/30/20, privately. No AI, no ads.",
  },
  {
    slug: "pay-off-student-loans-or-save-for-a-house",
    tags: ["Student loans", "Saving", "Housing"],
    title: "Pay off student loans or save for a house?",
    searchTitle: "Should I pay off student loans or save for a house down payment?",
    hook: "You have extra money each month. The loan wants it. So does the house.",
    dek: "Compare two rates, then pick the plan that fits your next five years.",
    date: "2026-12-04",
    minutes: 2,
    hero: "house",
    story: [
      "Priya is 33, lives with family to save, and has a big student loan at a low rate. She also has savings for a home.",
      "Every month she asks the same thing: where should the extra money go?",
    ],
    pains: [
      { icon: "money", text: "The loan feels heavy, even at a low rate." },
      { icon: "clock", text: "Home prices keep moving while you save." },
      { icon: "maze", text: "Every choice seems to cost you something." },
    ],
    options: [
      {
        name: "Put it all on the loan",
        pros: "Debt-free sooner. One less bill.",
        cons: "Your house fund grows slower. Cash paid on a loan is hard to get back.",
        fits: "Loan rate higher than what your savings earn.",
      },
      {
        name: "Put it all into the house fund",
        pros: "Your down payment grows faster. Cash stays yours if plans change.",
        cons: "The loan lasts longer. Interest you earn is taxed.",
        fits: "Loan rate lower than your savings rate, and a buy within a few years.",
      },
      {
        name: "Split it",
        pros: "Progress on both. Easier to stick with.",
        cons: "Neither goal moves as fast.",
        fits: "Rates close together, or you're not sure when you'll buy.",
      },
      {
        name: "Emergency fund first",
        pros: "A surprise bill doesn't send you back to a credit card.",
        cons: "Both big goals wait a little.",
        fits: "Less than 3 months of costs saved.",
      },
    ],
    paths: [
      { when: "Loan rate above your savings rate", way: "Pay the loan first." },
      { when: "Loan rate below your savings rate", way: "Save for the house first." },
      { when: "Buying in 1–3 years", way: "Save first. Keep cash ready." },
      { when: "Unsure, or rates are close", way: "Split it, after an emergency fund." },
    ],
    chart: {
      title: "Where $10,000 does more, in a year (before tax)",
      bars: [
        { label: "Paid off a 7% loan", value: 700, text: "saves about $700", tone: "a" },
        { label: "Saved at 4.5%", value: 450, text: "earns about $450", tone: "b" },
        { label: "Paid off a 3% loan", value: 300, text: "saves about $300", tone: "warn" },
      ],
      note: "Higher rate wins. Then think about when you'll need the cash.",
    },
    steps: [
      "Find your loan's interest rate and your savings rate.",
      "Pick a target date for buying a home.",
      "Keep 3 months of costs saved, whatever you choose.",
      "Set the plan as an automatic transfer each payday.",
    ],
    tool: {
      href: "/what-if",
      label: "Try the free What if calculator",
      line: "See your savings in any number of years, or your debt-free date. It runs on the page. Nothing is sent.",
    },
    kicker:
      "Qash shows your loans, savings and net worth in one private place, and What if lets you test a plan before you commit.",
  },
  {
    slug: "how-to-budget-without-paying-for-an-app",
    tags: ["Budgeting", "Apps"],
    title: "How to track a budget when you're on the go",
    searchTitle: "Free ways to budget on your phone: paper, spreadsheet or a budgeting app?",
    hook: "Your budget lives in a binder at home. You're at the store, and you need it now.",
    dek: "Five ways to keep your budget with you, free and paid, with the trade-offs.",
    date: "2026-12-04",
    minutes: 2,
    hero: "budget",
    story: [
      "Taylor tracks every dollar in a binder. It works, until Taylor is out and needs to check if there's room for a purchase.",
      "Most apps cost money. Taylor is trying to spend less, not more.",
    ],
    pains: [
      { icon: "phone", text: "Your budget isn't with you when you need it." },
      { icon: "money", text: "Paying for an app feels like the wrong move." },
      { icon: "lock", text: "Linking your bank to an app feels risky." },
    ],
    options: [
      {
        name: "Keep the binder, snap a photo",
        pros: "Free. Nothing changes. A photo of this month's page goes with you.",
        cons: "The photo goes out of date. No totals done for you.",
        fits: "You like paper and only check now and then.",
      },
      {
        name: "A free spreadsheet",
        pros: "Free, on your phone and computer. Totals add up on their own.",
        cons: "You type everything in. Easy to fall behind.",
        fits: "You like numbers and don't mind typing.",
      },
      {
        name: "Your bank's own tools",
        pros: "Free and already there. Spending sorted for you.",
        cons: "One bank only. Few planning tools.",
        fits: "Most of your money is at one bank.",
      },
      {
        name: "A free budgeting app",
        pros: "No cost. Often links your bank.",
        cons: "Many free apps make money from ads or from your data.",
        fits: "Cost matters most, and you're fine with ads.",
      },
      {
        name: "A low-cost private app",
        pros: "No ads. Totals, bills and goals done for you.",
        cons: "A small monthly fee.",
        fits: "You want it automatic and want your data kept private.",
      },
    ],
    paths: [
      { when: "Love paper", way: "Keep the binder. Photo each month's page." },
      { when: "Like numbers, have time", way: "A free spreadsheet." },
      { when: "One bank, simple needs", way: "Your bank's own tools." },
      { when: "Want it automatic and private", way: "A low-cost app with no ads." },
    ],
    steps: [
      "Pick one way. Use it every day for two weeks.",
      "Check your budget before any purchase over $50.",
      "Before you link a bank to any app, read how it makes money.",
      "Keep whatever works. Drop what doesn't.",
    ],
    tool: {
      href: "/privacy-first",
      label: "What to look for in a private budget app",
      line: "No ads, no tracking, your data on your device. See what that looks like.",
    },
    kicker: `Qash Private is ${dollars(PRIVATE?.monthlyCents ?? 0)} a month, reads your bank statements on your device and never links a bank. Try it ${PRIVATE?.trialDays ?? 3} days free, no card.`,
    kickerLink: { href: "/pricing", label: "See plans" },
  },
  {
    slug: "help-pay-for-sibling-college",
    tags: ["Family", "College", "Saving"],
    title: "Should you help pay for a sibling's college?",
    searchTitle:
      "Should I help pay for my sibling's college? How to help without hurting your finances",
    hook: "Your sister got in. Your family says you can't afford it. You want to help.",
    dek: "How to help without putting your own plans at risk.",
    date: "2026-12-04",
    minutes: 2,
    hero: "family",
    story: [
      "Alex is 21 and just got a first full-time job. Alex's younger sister got into her dream school. The family says no. It costs too much.",
      "Alex wants to help. But Alex's savings are almost gone, and the old car won't last much longer.",
    ],
    pains: [
      { icon: "heart", text: "Saying no to family feels awful." },
      { icon: "money", text: "Your own savings are thin." },
      { icon: "car", text: "Big costs are coming: a car, rent, moving out." },
    ],
    options: [
      {
        name: "Give a set amount each year",
        pros: "Easy to plan. Everyone knows what to expect.",
        cons: "It may not cover everything.",
        fits: "Steady pay and some savings already.",
      },
      {
        name: "Fill only the gap after aid",
        pros: "Your money goes further after grants and scholarships.",
        cons: "Your sibling still borrows a little.",
        fits: "When the school's aid offer leaves a clear gap.",
      },
      {
        name: "Pay for one thing",
        pros: "One-time and simple: books, a deposit or one semester.",
        cons: "Covers only part of the cost.",
        fits: "Tight budgets or changing hours.",
      },
      {
        name: "Cosign a loan",
        pros: "Can help them get a loan or a lower rate.",
        cons: "If they can't pay, you must. It can make your own car loan harder to get.",
        fits: "Rarely. Only if you could pay it all yourself.",
      },
    ],
    paths: [
      {
        when: "Early 20s, little savings",
        way: "Build your cushion first. Then pay for one thing.",
      },
      { when: "Steady pay, no debt", way: "Give a set amount each year. Write it down." },
      { when: "The aid offer leaves a gap", way: "Fill only the gap." },
      { when: "Asked to cosign", way: "Only if you could repay all of it." },
    ],
    steps: [
      "Have your sibling file the FAFSA, even if your parents earn too much for grants. It opens up federal loans and many scholarships.",
      "Ask the school for the price after aid.",
      "Apply for local and school scholarships.",
      "Pick a yearly amount after your own savings goal. Tell your family.",
    ],
    tool: {
      href: "/what-if",
      label: "Try the free What if calculator",
      line: "See what setting a little aside each payday adds up to. It runs on the page. Nothing is sent.",
    },
    kicker:
      "Qash shows what's left after bills each payday, so you know what you can give without guessing.",
  },
  {
    slug: "student-loans-and-going-back-to-school",
    tags: ["Student loans", "College"],
    title: "Paying private student loans while going back to school",
    searchTitle: "How to pay private student loans while going back to school",
    hook: "Your loan bill just started. And you need a few more classes for the career you want.",
    dek: "Four ways to pay for classes without falling behind.",
    date: "2026-12-04",
    minutes: 2,
    hero: "school",
    story: [
      "Sam is 22 and finished college in May with private loans. Sam wants a health career that needs a few more classes first.",
      "The first loan bill comes soon. The classes cost money too. Sam's pay is entry-level.",
    ],
    pains: [
      { icon: "clock", text: "Loan bills start before the new career does." },
      { icon: "maze", text: "Private loans don't have income-based plans." },
      { icon: "money", text: "Most grants stop once you have a bachelor's degree." },
    ],
    options: [
      {
        name: "Pause payments while in school",
        pros: "No bill while you're enrolled.",
        cons: "Usually needs half-time classes. Interest keeps growing.",
        fits: "Taking about 6 or more credits a term.",
      },
      {
        name: "Ask for a lower payment",
        pros: "A smaller bill, and your loan stays in good standing.",
        cons: "Up to your lender. Short-term. Costs more overall.",
        fits: "Entry-level or part-time pay.",
      },
      {
        name: "Federal loans for required classes",
        pros: "Some students can get federal loans for up to 12 months of classes a graduate program requires.",
        cons: "No Pell Grant once you have a bachelor's. It's still debt.",
        fits: "Classes a specific graduate program asks for.",
      },
      {
        name: "Pay as you go",
        pros: "No new debt. Use payment plans, job tuition help and the Lifetime Learning Credit.",
        cons: "Slower, maybe one class a term. The tax credit has income limits.",
        fits: "Steady full-time work.",
      },
    ],
    paths: [
      { when: "Taking 6+ credits a term", way: "Ask your lender to pause payments." },
      { when: "Entry-level pay, 1–2 classes", way: "Ask for a lower payment for a while." },
      { when: "Classes required for a grad program", way: "Ask about federal loans for them." },
      { when: "Working full time", way: "Pay as you go, with your job's tuition help." },
    ],
    steps: [
      "Call your lender. Ask about pausing for school and about hardship plans.",
      "Ask the college's aid office about loans for required classes and payment plans.",
      "Ask your boss or HR about tuition help.",
      "Put every loan due date on one calendar.",
    ],
    tool: {
      href: "/what-if",
      label: "Try the free What if calculator",
      line: "See your debt-free date, and what a little extra each month changes. It runs on the page. Nothing is sent.",
    },
    kicker:
      "Qash keeps your loan payments, bills and paydays in one private view, so you see a tight month coming.",
  },
  {
    slug: "pay-off-credit-card-debt",
    tags: ["Debt", "Credit cards"],
    title: "How to pay off credit card debt faster",
    searchTitle: "How to pay off credit card debt: avalanche vs snowball and more",
    hook: "You pay every month. The balance barely moves.",
    dek: "Four ways out. Pick the one you'll stick with.",
    date: "2026-12-04",
    minutes: 2,
    hero: "debt",
    story: [
      "Jordan owes $5,000 on two cards and pays the minimum: $150 a month.",
      "After a year, Jordan has paid $1,800 but still owes $4,238. More than half went to interest.",
    ],
    pains: [
      { icon: "money", text: "Most of your payment goes to interest." },
      { icon: "stack", text: "Too many cards, too many due dates." },
      { icon: "maze", text: "Not sure which card to pay first." },
    ],
    options: [
      {
        name: "Highest rate first (avalanche)",
        pros: "You pay the least interest.",
        cons: "Your first win can take a long time.",
        fits: "Steady pay and a big gap between card rates.",
      },
      {
        name: "Smallest balance first (snowball)",
        pros: "A quick first win keeps you going.",
        cons: "Usually costs a bit more interest.",
        fits: "Tight budgets, many small cards, or you quit before.",
      },
      {
        name: "0% balance transfer card",
        pros: "Months with no interest.",
        cons: "A fee of about 3–5%. The rate jumps when the deal ends. Needs good credit.",
        fits: "Good credit and a plan to pay it off before the deal ends.",
      },
      {
        name: "One consolidation loan",
        pros: "One payment, one end date.",
        cons: "Your rate depends on your credit. Some charge a fee. Cards can fill up again.",
        fits: "Several cards, steady pay, and the cards put away.",
      },
    ],
    paths: [
      { when: "Want to pay the least", way: "Highest rate first." },
      { when: "Need a win to stay motivated", way: "Smallest balance first." },
      { when: "Good credit, can clear it in a year or so", way: "A 0% balance transfer." },
      { when: "Starting out or thin credit", way: "Either method. Transfers are harder to get." },
    ],
    chart: {
      title: "Jordan's $5,000, three ways",
      bars: [
        {
          label: "Minimum only, $150 a month",
          value: 2923,
          text: "$2,923 interest · 53 months",
          tone: "warn",
        },
        {
          label: "$250 a month, smallest first",
          value: 1395,
          text: "$1,395 interest · 26 months",
          tone: "b",
        },
        {
          label: "$250 a month, highest rate first",
          value: 1258,
          text: "$1,258 interest · 26 months",
          tone: "a",
        },
      ],
      note: "Adding $100 a month saves 27 months and up to $1,665 in interest.",
    },
    steps: [
      "List every card: balance, rate and minimum.",
      "Pick a way from the list above.",
      "Set every minimum to autopay.",
      "Stop adding new charges.",
    ],
    tool: {
      href: "/debt-calculator",
      label: "Try the free debt payoff calculator",
      line: "Compare both ways with your own numbers. It runs on the page. Nothing is sent.",
    },
    kicker:
      "Qash builds your payoff plan from your own accounts and tracks it as you pay. Privately. No AI, no ads.",
  },
];

/** Newest first. */
export const SORTED = [...POSTS].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

/** Every topic in use, in a fixed reading order. */
export const TOPICS = [...new Set(SORTED.flatMap((p) => p.tags))].sort((a, b) =>
  a < b ? -1 : a > b ? 1 : 0,
);

export const postBySlug = (slug: string) => POSTS.find((p) => p.slug === slug);
