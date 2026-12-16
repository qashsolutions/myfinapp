"""Name -> rule, JSON object in, JSON object out.

This is the contract the on-device engine (Pyodide or the TypeScript port, chunk 0.6)
implements, and the shape every golden test exercises. Input keys are keyword arguments.
"""

from __future__ import annotations

import functools
from collections.abc import Callable

from . import (
    alerts,
    bills,
    budget,
    cashflow,
    categorize,
    credit,
    dates,
    emergency,
    fingerprint,
    forecast,
    four,
    goals,
    goals_custom,
    groups,
    growth,
    household,
    insights,
    money,
    networth,
    next_move,
    notify,
    paycheck,
    recurring,
    splits,
    streaks,
    whatif,
)
from . import orders as orders_mod
from .errors import RuleError

Rule = Callable[..., dict]


def _money_parse_amount(text: str) -> dict:
    return {"cents": money.parse_amount(text)}


def _money_round_div(numerator: int, denominator: int) -> dict:
    return {"cents": money.round_div(money._int(numerator), denominator)}


def _money_pct_of(cents: int, bps: int) -> dict:
    return {"cents": money.pct_of(cents, bps)}


def _money_allocate(
    total_cents: int, weights_bps: list[int], remainder_to: int | None = None
) -> dict:
    return {"parts": money.allocate(total_cents, weights_bps, remainder_to)}


def _money_ratio_bps(part: int, whole: int) -> dict:
    return {"bps": money.ratio_bps(part, whole)}


def _dates_month_bounds(as_of: str) -> dict:
    d = dates.parse_date(as_of)
    start, end = dates.month_bounds(d)
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "days_in_month": dates.days_in_month(d),
    }


def _dates_add_months(date: str, months: int) -> dict:
    return {"date": dates.add_months(dates.parse_date(date), months).isoformat()}


def _dates_add_days(date: str, days: int) -> dict:
    return {"date": dates.add_days(dates.parse_date(date), days).isoformat()}


def _dates_days_until(as_of: str, date: str) -> dict:
    return {"days": dates.days_until(dates.parse_date(as_of), dates.parse_date(date))}


def _dates_next_paydays(as_of: str, schedule: dict, count: int) -> dict:
    paydays = dates.next_paydays(dates.parse_date(as_of), schedule, count)
    return {"dates": [d.isoformat() for d in paydays]}


def _dates_periods_until(
    as_of: str, deadline: str, cadence: str, schedule: dict | None = None
) -> dict:
    periods = dates.periods_until(
        dates.parse_date(as_of), dates.parse_date(deadline), cadence, schedule
    )
    return {"periods": periods}


def _fingerprint_clean_description(text: str) -> dict:
    return {"text": fingerprint.clean_description(text)}


def _fingerprint_merchant_key(text: str) -> dict:
    return {"key": fingerprint.merchant_key(text)}


def _fingerprint_row(account_id: str, date: str, amount_cents: int, description: str) -> dict:
    return {
        "fingerprint": fingerprint.fingerprint(account_id, date, amount_cents, description),
        "clean_description": fingerprint.clean_description(description),
        # A separate output (October 29, 2026): the fingerprint itself never changes.
        "merchant_key": fingerprint.merchant_key(description),
    }


def _categorize_match(description: str, direction: str, user_rules: list, keywords: dict) -> dict:
    return categorize.match(description, direction, user_rules, keywords)


def _insights_safe_to_spend(
    days: list, buffer_cents: int, as_of: str, until: str, paydays: object = None
) -> dict:
    return insights.safe_to_spend(days, buffer_cents, as_of, until, paydays)


def _insights_vs_usual(
    as_of: str, entries: list, thresholds: dict, months: int, history_from: object = None
) -> dict:
    return insights.vs_usual(as_of, entries, thresholds, months, history_from)


def _insights_lumpy_bills(as_of: str, series: list, thresholds: dict, months: int) -> dict:
    return insights.lumpy_bills(as_of, series, thresholds, months)


def _insights_top_spending(start: str, end: str, entries: list, limit: int) -> dict:
    return insights.top_spending(start, end, entries, limit)


def _insights_seasonal(
    as_of: str, entries: list, thresholds: dict, history_from: object = None
) -> dict:
    return insights.seasonal(as_of, entries, thresholds, history_from)


def _insights_one_change(candidates: list, order: list) -> dict:
    return insights.one_change(candidates, order)


def _bills_consolidation(debts: list, offer: dict, payment_cents: int, as_of: str) -> dict:
    return bills.consolidation(debts, offer, payment_cents, as_of)


def _cashflow_month_totals(as_of: str, entries: list) -> dict:
    return cashflow.month_totals(as_of, entries)


def _cashflow_period_totals(start: str, end: str, entries: list) -> dict:
    return cashflow.period_totals(start, end, entries)


def _cashflow_series(start: str, end: str, step: str, entries: list) -> dict:
    return cashflow.series(start, end, step, entries)


def _cashflow_fixed_flexible(start: str, end: str, entries: list, overrides: object = None) -> dict:
    return cashflow.fixed_flexible(start, end, entries, overrides)


def _cashflow_net_change(net_cents: int, previous_net_cents: int) -> dict:
    return {"delta_cents": cashflow.net_change(net_cents, previous_net_cents)}


def _cashflow_match_transfers(entries: list, window_days: int | None = None) -> dict:
    # null and left out both mean the default, as every other optional input (the device's
    # registry reads `window_days ?? 5`).
    if window_days is None:
        window_days = 5
    return {"pairs": cashflow.match_transfers(entries, window_days)}


def _budget_targets(take_home_cents: int) -> dict:
    return budget.targets_50_30_20(take_home_cents)


def _budget_monthly_take_home(amount_cents: int, frequency: str) -> dict:
    return {"cents": budget.monthly_take_home(amount_cents, frequency)}


def _budget_targets_split(take_home_cents: int, split_bps: dict) -> dict:
    return budget.targets_split(take_home_cents, split_bps)


def _budget_summary(
    as_of: str,
    method: str,
    take_home_cents: int,
    lines: list,
    entries: list,
    split_bps: dict | None = None,
) -> dict:
    return budget.summary(as_of, method, take_home_cents, lines, entries, split_bps)


def _budget_pace(month: str, as_of: str, lines: list, levels_bps: list) -> dict:
    return budget.pace(month, as_of, lines, levels_bps)


def _insights_age_of_money(as_of: str, entries: list, window: int) -> dict:
    return insights.age_of_money(as_of, entries, window)


def _budget_rollover(months: list) -> dict:
    return budget.rollover(months)


def _budget_suggest(
    categories: list, take_home_cents: int, config: dict, split_bps: dict | None = None
) -> dict:
    return budget.suggest(categories, take_home_cents, config, split_bps)


def _goals_progress(goal: dict, events: list, as_of: str) -> dict:
    return goals.progress(goal, events, as_of)


def _goals_pace_status(goal: dict, as_of: str, band: dict) -> dict:
    return goals.pace_status(goal, as_of, band)


def _goals_spend_less_baseline(estimate_cents: int, previous_months_cents: list) -> dict:
    return {"baseline_cents": goals.spend_less_baseline(estimate_cents, previous_months_cents)}


def _goals_custom_jar(name: str, target_cents: int, end_date: str | None, as_of: str) -> dict:
    return goals_custom.jar(name, target_cents, end_date, as_of)


def _goals_custom_plan(goal: dict, events: list, as_of: str, schedule: object = None) -> dict:
    return goals_custom.plan(goal, events, as_of, schedule)


def _goals_custom_streak(goal: dict, events: list, as_of: str, schedule: object = None) -> dict:
    return goals_custom.streak(goal, events, as_of, schedule)


def _goals_custom_milestones(target_cents: int, current_cents: int, checkpoints_bps: list) -> dict:
    return goals_custom.milestones(target_cents, current_cents, checkpoints_bps)


def _groups_rank(members: list) -> dict:
    return groups.rank(members)


def _splits_share(
    amount_cents: int, method: str, people: list, leftover_to: str, values: object = None
) -> dict:
    return splits.share(amount_cents, method, people, leftover_to, values)


def _splits_itemize(items: list, extras_cents: int, leftover_to: str) -> dict:
    return splits.itemize(items, extras_cents, leftover_to)


def _splits_balances(people: list, bills: list, settlements: list) -> dict:
    return splits.balances(people, bills, settlements)


def _splits_simplify(balances: list) -> dict:
    return splits.simplify(balances)


def _splits_repeat_dates(start: str, every: str, as_of: str) -> dict:
    return splits.repeat_dates(start, every, as_of)


def _household_split_contributions(events: list, members: list) -> dict:
    return household.split_contributions(events, members)


def _household_combine_totals(summaries: list) -> dict:
    return household.combine_totals(summaries)


def _recurring_detect(entries: list, as_of: str) -> dict:
    return recurring.detect(entries, as_of)


def _recurring_yearly_cost(series: list) -> dict:
    return recurring.yearly_cost(series)


def _recurring_subscription_check(
    as_of: str,
    subscriptions: list,
    kinds: list,
    thresholds: dict,
    own_words: object = None,
    own_kinds: object = None,
) -> dict:
    return recurring.subscription_check(
        as_of, subscriptions, kinds, thresholds, own_words, own_kinds
    )


def _next_move_pick(facts: dict, config: dict, as_of: str) -> dict:
    return next_move.pick(facts, config, as_of)


def _networth_history(dates: list, accounts: list, items: list) -> dict:
    return networth.history(dates, accounts, items)


def _networth_summary(items: list, previous_net_cents: int | None) -> dict:
    return networth.summary(items, previous_net_cents)


def _networth_projection(
    assets: list,
    debts: list,
    extra_cents: int,
    years: int,
    as_of: str,
    order: str | None = None,
) -> dict:
    return networth.projection(assets, debts, extra_cents, years, as_of, order)


def _emergency_summary(
    saved_cents: int, essentials_cents: int, target_months: int, monthly_plan_cents: int
) -> dict:
    return emergency.summary(saved_cents, essentials_cents, target_months, monthly_plan_cents)


def _credit_utilization_bps(
    statement_balance_cents: int | None, current_balance_cents: int | None, limit_cents: int | None
) -> dict:
    return credit.utilization_bps(statement_balance_cents, current_balance_cents, limit_cents)


def _orders_by_category(orders: list) -> dict:
    return orders_mod.by_category(orders)


def _orders_no_order(orders: list, charges: list, read_through: str, config: dict) -> dict:
    return orders_mod.no_order(orders, charges, read_through, config)


def _orders_refund_watch(as_of: str, orders: list, refunds: list, config: dict) -> dict:
    return orders_mod.refund_watch(as_of, orders, refunds, config)


def _orders_months(as_of: str, orders: list, months: int) -> dict:
    return orders_mod.months(as_of, orders, months)


def _orders_repeats(as_of: str, items: list, config: dict) -> dict:
    return orders_mod.repeats(as_of, items, config)


def _four_view(
    start: str,
    end: str,
    totals: dict,
    categories: list,
    targets: dict,
    entries: list | None = None,
    pay_rows: list | None = None,
    jar_cents: int | None = None,
    periods: list | None = None,
) -> dict:
    return four.view(start, end, totals, categories, targets, entries, pay_rows, jar_cents, periods)


def _four_reconcile(view: dict) -> dict:
    return {"mismatches": four.reconcile(view)}


def _paycheck_summary(as_of: str, paychecks: list, next_date: str | None, config: dict) -> dict:
    return paycheck.summary(as_of, paychecks, next_date, config)


def _paycheck_stub(gross_cents: int, lines: list) -> dict:
    return paycheck.stub(gross_cents, lines)


def _paycheck_compare(
    before_gross_cents: int,
    before_lines: list,
    after_gross_cents: int,
    after_lines: list,
    interval: str,
) -> dict:
    return paycheck.compare(
        before_gross_cents, before_lines, after_gross_cents, after_lines, interval
    )


def _paycheck_year(
    as_of: str,
    paychecks: list,
    stub: dict | None,
    interval: str,
    next_payday: str | None,
    config: dict,
) -> dict:
    return paycheck.year(as_of, paychecks, stub, interval, next_payday, config)


def _credit_carried(as_of: str, statement_date: str | None, owed_cents: int, entries: list) -> dict:
    return credit.carried(as_of, statement_date, owed_cents, entries)


def _credit_month_interest(balance_cents: int | None, apr_bps: int | None) -> dict:
    return credit.month_interest(balance_cents, apr_bps)


def _credit_pay_in_full(
    as_of: str,
    statement_balance_cents: int,
    statement_date: str | None,
    last_payment_cents: int | None,
    last_payment_date: str | None,
    due_date: str | None,
    paydays: list,
) -> dict:
    return credit.pay_in_full(
        as_of,
        statement_balance_cents,
        statement_date,
        last_payment_cents,
        last_payment_date,
        due_date,
        paydays,
    )


def _credit_old_debt(as_of: str, owed_cents: int, entries: list) -> dict:
    return credit.old_debt(as_of, owed_cents, entries)


def _credit_card_trend(entries: list, as_of: str, months: int) -> dict:
    return credit.card_trend(entries, as_of, months)


def _credit_habits(
    due_dates: list,
    payments: list,
    as_of: str,
    months: int,
    guide_bps: int,
    due_day: int | None = None,
    minimum_cents: int | None = None,
    statements: list | None = None,
    statement_balance_cents: int | None = None,
    current_balance_cents: int | None = None,
    limit_cents: int | None = None,
    since: str | None = None,
    balance_history: dict | None = None,
    until: str | None = None,
) -> dict:
    return credit.habits(
        due_dates,
        due_day,
        payments,
        minimum_cents,
        statements,
        statement_balance_cents,
        current_balance_cents,
        limit_cents,
        as_of,
        months,
        guide_bps,
        since,
        balance_history,
        until,
    )


def _bills_avalanche_order(debts: list) -> dict:
    return bills.avalanche_order(debts)


def _bills_payoff_plan(debts: list, extra_cents: int, as_of: str, order: str | None = None) -> dict:
    return bills.payoff_plan(debts, extra_cents, as_of, order)


def _growth_history(
    years: object,
    start_cents: object,
    yearly_add_cents: object,
    target_cents: object,
    returns: object,
) -> dict:
    return growth.history(years, start_cents, yearly_add_cents, target_cents, returns)


def _growth_projection(
    age_now: int,
    retire_age: int,
    start_cents: int,
    monthly_cents: int,
    rates_bps: list,
    target_cents: int,
) -> dict:
    return growth.projection(
        age_now, retire_age, start_cents, monthly_cents, rates_bps, target_cents
    )


def _growth_goal_plan(
    today_cost_cents: int,
    cost_rise_bps: int,
    return_bps: int,
    saved_cents: int,
    as_of: str,
    target_date: str,
    priced_on: str | None = None,
) -> dict:
    return growth.goal_plan(
        today_cost_cents, cost_rise_bps, return_bps, saved_cents, as_of, target_date, priced_on
    )


def _growth_goal_reach(
    today_cost_cents: int,
    cost_rise_bps: int,
    return_bps: int,
    saved_cents: int,
    monthly_cents: int,
    as_of: str,
    target_date: str,
    priced_on: str | None = None,
) -> dict:
    return growth.goal_reach(
        today_cost_cents,
        cost_rise_bps,
        return_bps,
        saved_cents,
        monthly_cents,
        as_of,
        target_date,
        priced_on,
    )


def _growth_goal_pace(
    plan_monthly_cents: int, deposited_cents: int, start_date: str, as_of: str
) -> dict:
    return growth.goal_pace(plan_monthly_cents, deposited_cents, start_date, as_of)


def _whatif_debt(
    debts: list, extra_cents: int, add_cents: int, as_of: str, order: str | None = None
) -> dict:
    return whatif.debt(debts, extra_cents, add_cents, as_of, order)


def _whatif_lump_sum(
    debts: list, extra_cents: int, lump_cents: int, as_of: str, order: str | None = None
) -> dict:
    return whatif.lump_sum(debts, extra_cents, lump_cents, as_of, order)


def _whatif_goal(remaining_cents: int, per_month_cents: int, add_cents: int, as_of: str) -> dict:
    return whatif.goal(remaining_cents, per_month_cents, add_cents, as_of)


def _whatif_plan(
    debts: list,
    extra_cents: int,
    savings_cents: int,
    save_cents: int,
    return_bps: int,
    months: int,
    changes: list,
    as_of: str,
    order: str | None = None,
    freed_to: str | None = None,
) -> dict:
    return whatif.plan(
        debts,
        extra_cents,
        savings_cents,
        save_cents,
        return_bps,
        months,
        changes,
        as_of,
        order,
        freed_to,
    )


def _notify_decide(
    candidate: dict, settings: dict, prefs: dict, sent: dict, now_local: str
) -> dict:
    return notify.decide(candidate, settings, prefs, sent, now_local)


def _alerts_schedule(inputs: dict) -> dict:
    return alerts.schedule(inputs)


def _alerts_tag(value: str, salt: str) -> dict:
    return {"tag": alerts.tag(value, salt)}


def _next_move_set_aside(
    deposits: list, as_of: str, target_cents: int | None, paydays: list
) -> dict:
    return next_move.set_aside(deposits, as_of, target_cents, paydays)


def _next_move_payday_nudge(
    paycheck_cents: int, target_cents: int | None, monthly_take_home_cents: int, share_bps: int
) -> dict:
    return {
        "cents": next_move.payday_nudge(
            paycheck_cents, target_cents, monthly_take_home_cents, share_bps
        )
    }


def _forecast_typical_daily_spending(
    entries: list, as_of: str, fallback_monthly_cents: int
) -> dict:
    return forecast.typical_daily_spending(entries, as_of, fallback_monthly_cents)


def _forecast_start_balance(anchor: dict | None, entries: list, through: str | None = None) -> dict:
    return forecast.start_balance(anchor, entries, through)


def _forecast_upcoming(series: list, entries: list, as_of: str, days: int) -> dict:
    return forecast.upcoming(series, entries, as_of, days)


def _forecast_project(
    as_of: str,
    start_balance_cents: int,
    daily_cents: int,
    upcoming: list,
    buffer_cents: int,
    days: int,
) -> dict:
    return forecast.project(as_of, start_balance_cents, daily_cents, upcoming, buffer_cents, days)


def _streaks_weekly(
    as_of: str,
    since: object,
    met: list,
    rest_quota: int,
    shown: int,
    rests: object = None,
    pauses: object = None,
    skips: object = None,
    history_months: object = None,
) -> dict:
    return streaks.weekly(
        as_of, since, met, rest_quota, shown, rests, pauses, skips, history_months
    )


def _streaks_under_plan(as_of: str, since: object, plans: list, entries: list) -> dict:
    return streaks.under_plan(as_of, since, plans, entries)


def _streaks_sorted(as_of: str, since: object, entries: list) -> dict:
    return streaks.sorted_weeks(as_of, since, entries)


def _streaks_on_time(dues: list, shown: int) -> dict:
    return streaks.on_time(dues, shown)


def _streaks_path(
    as_of: str,
    facts: dict,
    thresholds: dict,
    reached: object = None,
    order: object = None,
    skipped: object = None,
) -> dict:
    return streaks.path(as_of, facts, thresholds, reached, order, skipped)


def _streaks_milestones(as_of: str, facts: dict, thresholds: dict, reached: object = None) -> dict:
    return streaks.milestones(as_of, facts, thresholds, reached)


_BARE: dict[str, Rule] = {
    "money.parse_amount": _money_parse_amount,
    "money.round_div": _money_round_div,
    "money.pct_of": _money_pct_of,
    "money.allocate": _money_allocate,
    "money.ratio_bps": _money_ratio_bps,
    "dates.month_bounds": _dates_month_bounds,
    "dates.add_months": _dates_add_months,
    "dates.add_days": _dates_add_days,
    "dates.days_until": _dates_days_until,
    "dates.next_paydays": _dates_next_paydays,
    "dates.periods_until": _dates_periods_until,
    "fingerprint.clean_description": _fingerprint_clean_description,
    "fingerprint.row": _fingerprint_row,
    "fingerprint.merchant_key": _fingerprint_merchant_key,
    "categorize.match": _categorize_match,
    "insights.safe_to_spend": _insights_safe_to_spend,
    "insights.vs_usual": _insights_vs_usual,
    "insights.lumpy_bills": _insights_lumpy_bills,
    "insights.seasonal": _insights_seasonal,
    "insights.top_spending": _insights_top_spending,
    "insights.one_change": _insights_one_change,
    "bills.consolidation": _bills_consolidation,
    "cashflow.month_totals": _cashflow_month_totals,
    "cashflow.period_totals": _cashflow_period_totals,
    "cashflow.series": _cashflow_series,
    "cashflow.fixed_flexible": _cashflow_fixed_flexible,
    "cashflow.net_change": _cashflow_net_change,
    "cashflow.match_transfers": _cashflow_match_transfers,
    "budget.targets_50_30_20": _budget_targets,
    "budget.targets_split": _budget_targets_split,
    "budget.monthly_take_home": _budget_monthly_take_home,
    "budget.summary": _budget_summary,
    "budget.pace": _budget_pace,
    "budget.suggest": _budget_suggest,
    "budget.rollover": _budget_rollover,
    "insights.age_of_money": _insights_age_of_money,
    "goals.progress": _goals_progress,
    "goals.spend_less_baseline": _goals_spend_less_baseline,
    "goals.pace_status": _goals_pace_status,
    "goals_custom.jar": _goals_custom_jar,
    "goals_custom.plan": _goals_custom_plan,
    "goals_custom.streak": _goals_custom_streak,
    "goals_custom.milestones": _goals_custom_milestones,
    "groups.rank": _groups_rank,
    "household.split_contributions": _household_split_contributions,
    "household.combine_totals": _household_combine_totals,
    "splits.share": _splits_share,
    "splits.itemize": _splits_itemize,
    "splits.balances": _splits_balances,
    "splits.simplify": _splits_simplify,
    "splits.repeat_dates": _splits_repeat_dates,
    "recurring.detect": _recurring_detect,
    "recurring.yearly_cost": _recurring_yearly_cost,
    "recurring.subscription_check": _recurring_subscription_check,
    "next_move.pick": _next_move_pick,
    "emergency.summary": _emergency_summary,
    "networth.history": _networth_history,
    "networth.projection": _networth_projection,
    "networth.summary": _networth_summary,
    "bills.avalanche_order": _bills_avalanche_order,
    "bills.payoff_plan": _bills_payoff_plan,
    "credit.utilization_bps": _credit_utilization_bps,
    "credit.carried": _credit_carried,
    "orders.by_category": _orders_by_category,
    "orders.no_order": _orders_no_order,
    "orders.refund_watch": _orders_refund_watch,
    "orders.months": _orders_months,
    "orders.repeats": _orders_repeats,
    "four.view": _four_view,
    "four.reconcile": _four_reconcile,
    "paycheck.summary": _paycheck_summary,
    "paycheck.stub": _paycheck_stub,
    "paycheck.compare": _paycheck_compare,
    "paycheck.year": _paycheck_year,
    "credit.month_interest": _credit_month_interest,
    "credit.pay_in_full": _credit_pay_in_full,
    "credit.card_trend": _credit_card_trend,
    "credit.old_debt": _credit_old_debt,
    "credit.habits": _credit_habits,
    "growth.projection": _growth_projection,
    "growth.history": _growth_history,
    "growth.goal_plan": _growth_goal_plan,
    "growth.goal_reach": _growth_goal_reach,
    "growth.goal_pace": _growth_goal_pace,
    "whatif.debt": _whatif_debt,
    "whatif.goal": _whatif_goal,
    "whatif.lump_sum": _whatif_lump_sum,
    "whatif.plan": _whatif_plan,
    "streaks.weekly": _streaks_weekly,
    "streaks.under_plan": _streaks_under_plan,
    "streaks.sorted": _streaks_sorted,
    "streaks.on_time": _streaks_on_time,
    "streaks.path": _streaks_path,
    "streaks.milestones": _streaks_milestones,
    "notify.decide": _notify_decide,
    "alerts.schedule": _alerts_schedule,
    "alerts.tag": _alerts_tag,
    "next_move.set_aside": _next_move_set_aside,
    "next_move.payday_nudge": _next_move_payday_nudge,
    "forecast.typical_daily_spending": _forecast_typical_daily_spending,
    "forecast.start_balance": _forecast_start_balance,
    "forecast.upcoming": _forecast_upcoming,
    "forecast.project": _forecast_project,
}


def _guarded(fn: Rule) -> Rule:
    """Every rule's two boundary checks, the same in both registries: a date pushed past the
    calendar (year 1 to 9999) is `invalid_date`, never Python's OverflowError, and an output
    integer past 2^53 - 1 is `too_large`, since the device could not hold it exactly."""

    @functools.wraps(fn)
    def run(**kwargs: object) -> dict:
        try:
            out = fn(**kwargs)
        except OverflowError as exc:
            raise RuleError("invalid_date") from exc
        money.check_output(out)
        return out

    return run


RULES: dict[str, Rule] = {name: _guarded(fn) for name, fn in _BARE.items()}
