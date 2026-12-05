/**
 * The questions on the Support page. Each answer is a list of short paragraphs: at most 3
 * sentences each, every sentence 8 words or fewer (plain words, owner, November 29, 2026).
 */
export const FAQ: Array<{ q: string; a: string[] }> = [
  {
    q: "Is there a free plan?",
    a: [
      "There's a free trial instead. Try Private or Connected free for 3 days. No card needed to start.",
      "Near the end, we ask if you'll stay. We email you the day before it ends.",
      "No plan chosen? The app locks for 7 days. You can subscribe or download your data.",
      "We send a short note each day. Then the account closes. What we kept is deleted.",
      "Your device keeps its copy. It stays until you download or erase it.",
    ],
  },
  {
    q: "Do you connect to my bank?",
    a: [
      "Only if you choose Connected. Linking is read-only, through Plaid. Nothing can move money.",
      "You sign in on your bank's own page. We never see your password.",
      "On Private, upload CSV, OFX or PDF statements. Or add spending by hand. That data stays on your device.",
    ],
  },
  {
    q: "Where is my money data kept?",
    a: [
      "On your device. Statements, receipts, transactions, budgets and jars live there.",
      "Our servers hold only what the service needs. That's your account, plan and challenge percentages. Also a minimal alert schedule.",
      "With backup on, we keep an encrypted copy. We cannot read it.",
      "Connected links through Plaid, read-only and secure. Your device gets only the last 4 digits. We never keep account numbers or transactions.",
      "We keep an encrypted token. Also the bank's name.",
      "The full list is in the privacy policy.",
    ],
  },
  {
    q: "What does the encrypted backup actually encrypt?",
    a: [
      "Your accounts, entries, categories, budgets and jars. Also goals, bills, debts and settings.",
      "Some things aren't in the backup. That's statement files, receipt photos and card details. Each device works out its own figures.",
      "The key is made on your device. We store copies locked by your recovery key. Your passkey can lock one too, where supported.",
      "Lose both, and the backup can't be restored.",
    ],
  },
  {
    q: "Is there AI reading my transactions?",
    a: [
      "No AI service ever sees your data. Every number comes from plain, fixed rules. They run on your device.",
      "Your rules and a keyword list set categories. Anything that doesn't match stays uncategorized. Qash never guesses.",
      '"Read text from photo" uses an open-source reader. It runs on your device and sends nothing.',
      "There are no AI services in the app. None on our servers either.",
    ],
  },
  {
    q: "Do jars move my money?",
    a: ["No. A jar labels money you set aside. Your money stays where it is."],
  },
  {
    q: "Do friends need a plan to split?",
    a: [
      "No. Friends join your group free. An email invite is all.",
      "You start the group on Private or Connected. Qash never moves money.",
      "They pay by Venmo, Cash App or PayPal.",
    ],
  },
  {
    q: "What do others in a challenge see?",
    a: ["Your display name and your percent of target. Never your amounts. Never your email."],
  },
  {
    q: "How do I cancel my plan?",
    a: [
      "In the app: Me → Plan → Cancel plan. Then confirm.",
      "Your plan runs until your paid period ends. Then you have 7 days. Subscribe again or download your data.",
      "After that, the account closes. What we kept is deleted.",
      "Your device keeps its copy. It stays until you download or erase it.",
    ],
  },
  {
    q: "Which cards do you accept?",
    a: [
      "Credit or debit cards from a US bank. Visa, Mastercard, Amex or Discover. Or a US bank account.",
      "Type your card in. Or use Apple Pay, Google Pay or Link.",
      "Foreign cards get a full refund. Bank payments take up to 4 business days. Your plan starts once it clears.",
      "Payments go through Stripe. We never see your card or bank details.",
    ],
  },
  {
    q: "Can I switch plans?",
    a: [
      "Yes, in the app: Me → Plan.",
      "Switching up starts at once. You pay just the difference for time left.",
      "Switching down starts at once too. First wait 30 days after starting or switching. The unused part becomes credit for next bills.",
      "Private never links. So moving to Private disconnects linked banks. That includes buying Private after a Connected trial.",
    ],
  },
  {
    q: "Does my partner need a plan too?",
    a: [
      "No. One Connected plan covers you both. Your partner joins with your invite link.",
      "They need no trial or card. Each of you keeps your own sign-in. Your own data stays private too.",
      "If the plan ends, it ends for both. We email you both first. You both get the same 7 days.",
      "Either of you can cover both again.",
      "Leaving? The plan stays with whoever brought it. The other gets 7 days to choose.",
    ],
  },
  {
    q: "Do I get a refund if I delete?",
    a: [
      "Yes. Your plan ends at once. The app shows the amount before you confirm.",
      "Yearly plan? Used months cost the monthly price. This month counts as used.",
      "The rest comes back to your card. Any credit comes back too.",
      "Stripe keeps its fee. Cards: 2.9% + 30¢. Bank payments: 0.8%, at most $5.",
      "First bank payment still clearing? You get all of it back.",
    ],
  },
  {
    q: "How do I delete my account?",
    a: [
      "In the app: Me → Delete account, then confirm. Can't open the app? Use this site's Delete your account page.",
      "Deleting erases that device's copy at once. Other devices erase theirs on next open. That works for 30 days.",
      "After that, delete the app on that device. Or clear its data there.",
    ],
  },
  {
    q: "Is this financial advice?",
    a: ["No. Qash does math on your own numbers. It gives no financial, tax or legal advice."],
  },
];
