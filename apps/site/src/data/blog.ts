/**
 * The blog (owner, December 4, 2026): how to go about a money problem, never a pitch. Each post
 * is about 250 words: the problem, two to four ways with pros, cons and who each fits (age,
 * income, credit), next steps, then one free tool and one line on Qash. Facts are general and
 * checked; example numbers come from the app's own rules (bills.payoff_plan) with made-up
 * debts. Education, not financial advice. A new post is a new entry here; the index, its page,
 * the sitemap and the share picture follow.
 */
export interface BlogOption {
  name: string;
  pros: string;
  cons: string;
  fits: string;
}
export interface BlogPost {
  slug: string;
  title: string;
  /** The words people type into search. */
  searchTitle: string;
  dek: string;
  /** ISO date published. */
  date: string;
  minutes: number;
  hero: "debt" | "school" | "family";
  problem: string[];
  options: BlogOption[];
  stages: Array<{ who: string; what: string }>;
  example?: { title: string; lines: string[]; note: string };
  steps: string[];
  tool: { href: string; label: string; line: string };
  kicker: string;
}

export const POSTS: BlogPost[] = [
  {
    slug: "help-pay-for-sibling-college",
    title: "Should you help pay for a sibling's college?",
    searchTitle:
      "Should I help pay for my sibling's college? How to help without hurting your finances",
    dek: "How to help without putting your own plans at risk.",
    date: "2026-12-04",
    minutes: 2,
    hero: "family",
    problem: [
      "You want to help. But money you give can't come back for a car, rent or an emergency.",
      "So set your own floor first: a cushion of savings, a plan for your next big cost, no high-interest debt.",
    ],
    options: [
      {
        name: "Give a set amount each year",
        pros: "Predictable for both of you. You can plan around it.",
        cons: "It may not cover the whole gap.",
        fits: "Steady pay and savings already in place.",
      },
      {
        name: "Fill only the gap after aid",
        pros: "Your money goes further after grants, scholarships and federal loans.",
        cons: "Your sibling still borrows some.",
        fits: "When the school's aid offer leaves a clear gap.",
      },
      {
        name: "Pay one clear cost",
        pros: "One-time and easy to plan: books, a deposit or one semester.",
        cons: "A smaller share of the total.",
        fits: "Tight budgets or uneven hours.",
      },
      {
        name: "Cosign a private loan",
        pros: "Can unlock a loan or a lower rate.",
        cons: "You owe it if they can't pay. It can make your own car loan or lease harder to get.",
        fits: "Rarely. Only if you could repay it all yourself.",
      },
    ],
    stages: [
      {
        who: "Just started working, early 20s",
        what: "Build your cushion first. Then give a capped amount.",
      },
      { who: "Steady income, no debt", what: "A set yearly amount, agreed in writing." },
      {
        who: "A big cost coming, like a car",
        what: "Help with one clear cost now. Revisit next year.",
      },
    ],
    steps: [
      "Have your sibling file the FAFSA. It unlocks federal loans and many school scholarships, even when parents earn too much for grants.",
      "Ask the school for the net price after aid.",
      "Apply for department and local scholarships.",
      "Decide your yearly cap after your own savings goal. Tell your family.",
    ],
    tool: {
      href: "/what-if",
      label: "Try the free What if calculator",
      line: "See what setting money aside each payday adds up to. It runs on the page. Nothing is sent.",
    },
    kicker:
      "Qash shows what's left after bills each payday, so you know what you can spare without guessing.",
  },
  {
    slug: "student-loans-and-going-back-to-school",
    title: "Paying private student loans while going back to school",
    searchTitle: "How to pay private student loans while going back to school",
    dek: "Four ways to fund prerequisite classes without falling behind.",
    date: "2026-12-04",
    minutes: 2,
    hero: "school",
    problem: [
      "Private loan payments start soon after you graduate. Going back for prerequisites puts tuition on top.",
      "Private loans don't have the income-driven plans federal loans do. So the plan is up to you and your lender.",
    ],
    options: [
      {
        name: "Ask your lender for in-school deferment",
        pros: "Payments pause while you're enrolled.",
        cons: "Usually needs half-time enrollment. Interest keeps growing.",
        fits: "Taking about 6 or more credits a term.",
      },
      {
        name: "Ask for a lower payment for a while",
        pros: "Keeps your loan in good standing with a smaller bill.",
        cons: "Up to the lender. Temporary. Costs more in total.",
        fits: "Entry-level or part-time pay.",
      },
      {
        name: "Federal aid for prerequisites",
        pros: "Some students can get federal loans for up to 12 months of coursework a graduate program requires.",
        cons: "No Pell Grant once you hold a bachelor's. It's still debt.",
        fits: "Prerequisites for a specific graduate program.",
      },
      {
        name: "Pay as you go",
        pros: "No new debt. Try college payment plans, employer tuition help and the Lifetime Learning Credit.",
        cons: "Slower: maybe one class a term. The tax credit has income limits.",
        fits: "Steady full-time work.",
      },
    ],
    stages: [
      {
        who: "Just graduated, early 20s",
        what: "Call your lender first. Take one or two classes a term.",
      },
      { who: "Working full time", what: "Ask HR about tuition help. Pay as you go." },
      {
        who: "Strong credit or a cosigner",
        what: "Refinancing may lower the rate. You may lose the lender's hardship options.",
      },
    ],
    steps: [
      "Call your lender. Ask about in-school deferment and hardship plans.",
      "Ask the college's financial aid office about preparatory coursework loans and payment plans.",
      "Ask your employer about tuition help.",
      "Put every loan due date on one calendar.",
    ],
    tool: {
      href: "/what-if",
      label: "Try the free What if calculator",
      line: "See your debt-free date, and what a little extra each month changes. It runs on the page. Nothing is sent.",
    },
    kicker:
      "Qash keeps your loan payments, bills and paydays in one private view, so you see a tight month before it comes.",
  },
  {
    slug: "pay-off-credit-card-debt",
    title: "How to pay off credit card debt faster",
    searchTitle: "How to pay off credit card debt: avalanche vs snowball and more",
    dek: "Four ways to clear it. Pick the one you'll stick with.",
    date: "2026-12-04",
    minutes: 2,
    hero: "debt",
    problem: [
      "Card interest often runs 20% or more. Pay only the minimum and most of it goes to interest.",
      "Every way below starts the same: pay every minimum on time, then put any extra on one card.",
    ],
    options: [
      {
        name: "Highest rate first (avalanche)",
        pros: "You pay the least interest.",
        cons: "The first card can take a long time to clear.",
        fits: "Steady income and a big gap between rates.",
      },
      {
        name: "Smallest balance first (snowball)",
        pros: "A quick first win keeps you going.",
        cons: "Usually costs more interest.",
        fits: "Tight budgets, several small cards, anyone who quit before.",
      },
      {
        name: "0% balance transfer card",
        pros: "Months with no interest.",
        cons: "A fee of about 3–5%. The rate jumps when the offer ends. Needs good credit.",
        fits: "Good credit and a plan to clear it before the offer ends.",
      },
      {
        name: "Debt consolidation loan",
        pros: "One fixed payment and an end date.",
        cons: "The rate depends on your credit. Some charge a fee. Cards can fill up again.",
        fits: "Several cards, steady pay, cards put away.",
      },
    ],
    stages: [
      {
        who: "Starting out, thin credit",
        what: "Avalanche or snowball. Transfer offers are harder to get.",
      },
      { who: "Mid-career, steady income", what: "Avalanche, or a transfer you can clear in time." },
      { who: "Tight or uneven income", what: "Snowball, with a small cash cushion first." },
    ],
    example: {
      title: "Made-up example",
      lines: [
        "$4,000 at 24% and $1,000 at 15%, paying $250 a month.",
        "Highest rate first: debt-free in 26 months, $1,258 in interest.",
        "Smallest balance first: also 26 months, $1,395 in interest. The first card is gone in month 9.",
      ],
      note: "That's $137 for an early win. Choose knowingly.",
    },
    steps: [
      "List every card: balance, rate and minimum.",
      "Pick a way.",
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

export const postBySlug = (slug: string) => POSTS.find((p) => p.slug === slug);
