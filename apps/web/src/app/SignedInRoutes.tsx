import { Navigate, Route, Routes } from "react-router";
import { AccountsCheckScreen } from "../features/accountscheck/AccountsCheckScreen.tsx";
import { ChooseTrial } from "../features/billing/ChooseTrial.tsx";
import { PlanScreen } from "../features/billing/PlanScreen.tsx";
import { BillsScreen } from "../features/bills/BillsScreen.tsx";
import { BudgetScreen } from "../features/budget/BudgetScreen.tsx";
import { CategoriesScreen } from "../features/categories/CategoriesScreen.tsx";
import { ConnectionsScreen } from "../features/connections/ConnectionsScreen.tsx";
import { CreditHabitsScreen } from "../features/credit/CreditHabits.tsx";
import { EmergencyScreen } from "../features/emergency/EmergencyScreen.tsx";
import { AddEntrySheet } from "../features/entries/AddEntrySheet.tsx";
import { ItemsScreen } from "../features/entries/ItemsScreen.tsx";
import { SplitRuleScreen } from "../features/entries/SplitRuleScreen.tsx";
import { TagDetail, TagsScreen } from "../features/entries/TagScreens.tsx";
import { FeeCheckScreen } from "../features/fees/FeeCheckScreen.tsx";
import { FirstLook } from "../features/firstlook/FirstLook.tsx";
import { FixedFlexibleScreen } from "../features/fixed/FixedFlexibleScreen.tsx";
import { ForecastScreen } from "../features/forecast/ForecastScreen.tsx";
import { CheckinScreen } from "../features/goals/CheckinScreen.tsx";
import { GoalBuilder } from "../features/goals/GoalBuilder.tsx";
import { GoalDetail } from "../features/goals/GoalDetail.tsx";
import { GoalsList } from "../features/goals/GoalsList.tsx";
import { ChallengeDetail } from "../features/groups/ChallengeDetail.tsx";
import { CreateGroup } from "../features/groups/CreateGroup.tsx";
import { JoinGroup } from "../features/groups/JoinGroup.tsx";
import { HomeScreen } from "../features/home/HomeScreen.tsx";
import { HouseholdScreen } from "../features/household/HouseholdScreen.tsx";
import { JoinHousehold } from "../features/household/JoinHousehold.tsx";
import { ImportFlow } from "../features/imports/ImportFlow.tsx";
import { InboxScreen } from "../features/inbox/InboxScreen.tsx";
import { InsightsHub } from "../features/insights/InsightsHub.tsx";
import { SpendingScreen } from "../features/insights/SpendingScreen.tsx";
import { LaterScreen } from "../features/later/LaterScreen.tsx";
import { LinkDone } from "../features/linking/LinkDone.tsx";
import { LinkedAccounts } from "../features/linking/LinkedAccounts.tsx";
import { MoneyScreen } from "../features/money/MoneyScreen.tsx";
import { MonthReviewScreen } from "../features/monthreview/MonthReviewScreen.tsx";
import { NetWorthScreen } from "../features/networth/NetWorthScreen.tsx";
import { NotificationSettings } from "../features/notifications/NotificationSettings.tsx";
import { SetupHub } from "../features/onboarding/SetupHub.tsx";
import { OrdersScreen } from "../features/orders/OrdersScreen.tsx";
import { PaycheckScreen } from "../features/paycheck/PaycheckScreen.tsx";
import { StubForm } from "../features/paycheck/StubForm.tsx";
import { WeeklyRecap } from "../features/recap/WeeklyRecap.tsx";
import { ReviewScreen } from "../features/review/ReviewScreen.tsx";
import { MatchingEntries } from "../features/search/MatchingEntries.tsx";
import { LinkDevice, LinkGate } from "../features/security/LinkDevice.tsx";
import { SecurityScreen } from "../features/security/SecurityScreen.tsx";
import { AccountSettings } from "../features/settings/AccountSettings.tsx";
import { AccountsManager } from "../features/settings/AccountsManager.tsx";
import { ChangeEmail } from "../features/settings/ChangeEmail.tsx";
import { DataSettings } from "../features/settings/DataSettings.tsx";
import { DeleteAccount } from "../features/settings/DeleteAccount.tsx";
import { GroupsSettings } from "../features/settings/GroupsSettings.tsx";
import { HelpSettings } from "../features/settings/HelpSettings.tsx";
import { LookSettings } from "../features/settings/LookSettings.tsx";
import { MeLayout } from "../features/settings/MeLayout.tsx";
import { SettingsScreen } from "../features/settings/SettingsScreen.tsx";
import { YourDocuments } from "../features/settings/YourDocuments.tsx";
import { AddSplitBill } from "../features/splits/AddSplitBill.tsx";
import { HowFriendsPayMe } from "../features/splits/HowFriendsPayMe.tsx";
import { JoinSplit } from "../features/splits/JoinSplit.tsx";
import { NewOneSplit } from "../features/splits/NewOneSplit.tsx";
import { NewSplitGroup } from "../features/splits/NewSplitGroup.tsx";
import { PaymentsConfirmed } from "../features/splits/PaymentsConfirmed.tsx";
import { SplitGroupScreen } from "../features/splits/SplitGroupScreen.tsx";
import { SplitPicker } from "../features/splits/SplitPicker.tsx";
import { SplitsHome } from "../features/splits/SplitsHome.tsx";
import { MilestonesScreen } from "../features/streaks/MilestonesScreen.tsx";
import { PathScreen } from "../features/streaks/PathScreen.tsx";
import { SubscriptionsScreen } from "../features/subscriptions/SubscriptionsScreen.tsx";
import { SubscriptionWordsScreen } from "../features/subscriptions/SubscriptionWordsScreen.tsx";
import { SwitchFlow } from "../features/switch/SwitchFlow.tsx";
import { WatchEditor } from "../features/watch/WatchEditor.tsx";
import { WatchScreen } from "../features/watch/WatchScreen.tsx";
import { BuildYourOwn } from "../features/whatif/BuildYourOwn.tsx";
import { WhatIfScreen } from "../features/whatif/WhatIfScreen.tsx";
import { WhereScreen } from "../features/where/WhereScreen.tsx";
import { YearReviewScreen } from "../features/yearreview/YearReviewScreen.tsx";
import { YourMoneyScreen } from "../features/yourmoney/YourMoneyScreen.tsx";
import { AppShell } from "./layout/AppShell.tsx";
import { NotFound } from "./NotYet.tsx";
import { RequireAuth } from "./RequireAuth.tsx";

/**
 * Everything behind sign-in, in its own bundle (December 1, 2026, Lighthouse: the welcome page
 * downloaded the whole app before showing anything). Loaded once someone is past the public
 * pages; an installed app has it cached.
 */
export function SignedInRoutes() {
  return (
    <Routes>
      {/* Link a device (B3): the approval screen signed in, how to reach it signed out. */}
      <Route path="link" element={<LinkGate />}>
        <Route element={<AppShell />}>
          <Route index element={<LinkDevice />} />
        </Route>
      </Route>
      <Route element={<RequireAuth />}>
        <Route path="start" element={<ChooseTrial />} />
        <Route element={<AppShell />}>
          <Route index element={<HomeScreen />} />
          <Route path="budget" element={<BudgetScreen />} />
          <Route path="goals" element={<GoalsList />} />
          <Route path="goals/new" element={<GoalBuilder />} />
          <Route path="goals/check-in" element={<CheckinScreen />} />
          <Route path="goals/:id" element={<GoalDetail />} />
          <Route path="groups/new" element={<CreateGroup />} />
          <Route path="groups/join" element={<JoinGroup />} />
          <Route path="groups/:id" element={<ChallengeDetail />} />
          <Route path="splits/new" element={<NewSplitGroup />} />
          <Route path="splits/one" element={<NewOneSplit />} />
          <Route path="splits/add" element={<SplitPicker />} />
          <Route path="splits/:id" element={<SplitGroupScreen />} />
          <Route path="splits/:id/bills/new" element={<AddSplitBill />} />
          <Route path="splits/:id/bills/:billId" element={<AddSplitBill />} />
          <Route path="splits" element={<SplitsHome />} />
          <Route path="splits/join" element={<JoinSplit />} />
          <Route path="insights" element={<InsightsHub />} />
          <Route path="insights/spending" element={<SpendingScreen />} />
          <Route path="insights/fixed-flexible" element={<FixedFlexibleScreen />} />
          <Route path="subscriptions" element={<SubscriptionsScreen />} />
          <Route path="credit-habits" element={<CreditHabitsScreen />} />
          <Route path="insights/later" element={<LaterScreen />} />
          <Route path="inbox" element={<InboxScreen />} />
          <Route path="watch" element={<WatchScreen />} />
          <Route path="watch/new" element={<WatchEditor />} />
          <Route path="what-if" element={<WhatIfScreen />} />
          <Route path="what-if/plan" element={<BuildYourOwn />} />
          <Route path="month-review" element={<MonthReviewScreen />} />
          <Route path="year-review" element={<YearReviewScreen />} />
          <Route path="review" element={<ReviewScreen />} />
          <Route path="net-worth" element={<NetWorthScreen />} />
          <Route path="accounts-check" element={<AccountsCheckScreen />} />
          <Route path="your-money" element={<YourMoneyScreen />} />
          <Route path="paycheck" element={<PaycheckScreen />} />
          <Route path="paycheck/stub" element={<StubForm />} />
          <Route path="fee-check" element={<FeeCheckScreen />} />
          <Route path="setup" element={<SetupHub />} />
          {/* What matters to you lives on Home since December 9, 2026. */}
          <Route path="setup/goals" element={<Navigate to="/?focus=priorities" replace />} />
          <Route path="first-look" element={<FirstLook />} />
          <Route path="tags" element={<TagsScreen />} />
          <Route path="tags/:tag" element={<TagDetail />} />
          <Route path="search/entries" element={<MatchingEntries />} />
          {/* Learn became Insights (October 18, 2026); old links land there. */}
          <Route path="learn" element={<Navigate to="/insights" replace />} />
          <Route path="learn/:slug" element={<Navigate to="/insights" replace />} />
          <Route path="me" element={<MeLayout />}>
            <Route index element={<SettingsScreen />} />
            <Route path="account" element={<AccountSettings />} />
            <Route path="data" element={<DataSettings />} />
            <Route path="connections" element={<ConnectionsScreen />} />
            <Route path="groups" element={<GroupsSettings />} />
            <Route path="look" element={<LookSettings />} />
            <Route path="help" element={<HelpSettings />} />
            <Route path="security" element={<SecurityScreen />} />
            <Route path="accounts" element={<AccountsManager />} />
            <Route path="documents" element={<YourDocuments />} />
            <Route path="orders" element={<OrdersScreen />} />
            <Route path="categories" element={<CategoriesScreen />} />
            <Route path="subscription-words" element={<SubscriptionWordsScreen />} />
            <Route path="email" element={<ChangeEmail />} />
            <Route path="delete" element={<DeleteAccount />} />
            <Route path="notifications" element={<NotificationSettings />} />
            <Route path="plan" element={<PlanScreen />} />
            <Route path="household" element={<HouseholdScreen />} />
            <Route path="split-pay" element={<HowFriendsPayMe />} />
            <Route path="split-payments" element={<PaymentsConfirmed />} />
            <Route path="linking" element={<LinkedAccounts />} />
            <Route path="linking/done" element={<LinkDone />} />
          </Route>
          <Route path="household/join" element={<JoinHousehold />} />
          <Route path="add" element={<AddEntrySheet />} />
          <Route path="entries" element={<Navigate to="/money?view=transactions" replace />} />
          <Route path="money" element={<MoneyScreen />} />
          <Route path="recap" element={<WeeklyRecap />} />
          <Route path="where" element={<WhereScreen />} />
          <Route path="forecast" element={<ForecastScreen />} />
          <Route path="bills" element={<BillsScreen />} />
          <Route path="emergency" element={<EmergencyScreen />} />
          <Route path="path" element={<PathScreen />} />
          <Route path="milestones" element={<MilestonesScreen />} />
          <Route path="import" element={<ImportFlow />} />
          <Route path="import/switch" element={<SwitchFlow />} />
          <Route path="entries/:id" element={<AddEntrySheet />} />
          <Route path="entries/:id/items" element={<ItemsScreen />} />
          <Route path="entries/:id/split-rule" element={<SplitRuleScreen />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Route>
    </Routes>
  );
}
