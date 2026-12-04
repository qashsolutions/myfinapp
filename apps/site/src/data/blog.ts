/**
 * The blog (owner, December 4, 2026): a short story, the pain, the ways out with pros and cons,
 * a "which one fits you?" path, next steps, one free tool and one line on Qash. Grade 8 English:
 * short sentences, everyday words. People in stories are made up and say so. Facts are general
 * and checked; example numbers come from the app's own rules (bills.payoff_plan). Education, not
 * financial advice. A new post is a new entry here; the index, its page, the sitemap and the
 * share picture follow.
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
  /** The first line a reader sees: the pain in one sentence. */
  hook: string;
  dek: string;
  /** ISO date published. */
  date: string;
  minutes: number;
  hero: "debt" | "school" | "family";
  /** A made-up person in a common spot. */
  story: string[];
  /** "Sound familiar?": three short pains. */
  pains: Array<{ icon: "clock" | "money" | "maze" | "stack" | "heart" | "car"; text: string }>;
  options: BlogOption[];
  /** Which one fits you: a situation (with age, income or credit) and the way it points to. */
  paths: Array<{ when: string; then: string }>;
  /** A drawn chart under the options, when the post has numbers. */
  chart?: {
    title: string;
    bars: Array<{ label: string; value: number; text: string; tone: "a" | "b" | "warn" }>;
    note: string;
  };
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
        then: "Build your cushion first. Then pay for one thing.",
      },
      { when: "Steady pay, no debt", then: "Give a set amount each year. Write it down." },
      { when: "The aid offer leaves a gap", then: "Fill only the gap." },
      { when: "Asked to cosign", then: "Only if you could repay all of it." },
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
      { when: "Taking 6+ credits a term", then: "Ask your lender to pause payments." },
      { when: "Entry-level pay, 1–2 classes", then: "Ask for a lower payment for a while." },
      { when: "Classes required for a grad program", then: "Ask about federal loans for them." },
      { when: "Working full time", then: "Pay as you go, with your job's tuition help." },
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
      { when: "Want to pay the least", then: "Highest rate first." },
      { when: "Need a win to stay motivated", then: "Smallest balance first." },
      { when: "Good credit, can clear it in a year or so", then: "A 0% balance transfer." },
      { when: "Starting out or thin credit", then: "Either method. Transfers are harder to get." },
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

export const postBySlug = (slug: string) => POSTS.find((p) => p.slug === slug);
