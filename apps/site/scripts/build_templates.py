"""
Free Excel budget templates for qash.solutions/templates (owner, December 5, 2026).

Run:  uv run --with openpyxl python apps/site/scripts/build_templates.py
Writes apps/site/public/templates/*.xlsx. Every formula works in Excel and Google Sheets.

Branding (owner asked for a watermark that can't be removed; no spreadsheet can promise that,
so it is made hard to remove by accident): a locked row 1 on every sheet ("Built by Qash
Solutions · qash.solutions", linked), the print header and footer, and the file's properties.
Each sheet is protected with a random password made at build time and never kept.

Customization (owner, December 5, 2026): only row 1 is locked. Every other cell, formulas
included, is editable; rows and columns can be added, removed, moved, sorted and filtered; charts
can be edited. Excel won't grow a Table on a protected sheet, so lists are plain ranges with
filter buttons and spare rows that already hold their formulas: a new category is a new row typed
in. Charts read totals or whole lists, so they follow whatever people add.
Example rows use made-up numbers.
"""

import secrets
from pathlib import Path

from openpyxl import Workbook
from openpyxl.chart import BarChart, DoughnutChart, Reference
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.text import RichText
from openpyxl.drawing.text import CharacterProperties, Paragraph, ParagraphProperties
from openpyxl.formatting.rule import CellIsRule, DataBarRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Protection, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

OUT = Path(__file__).resolve().parents[1] / "public" / "templates"
BRAND = "Built by Qash Solutions · qash.solutions"
URL = "https://qash.solutions/templates"
INDIGO = "4338FF"
INK = "0F1222"
SOFT = "EEF0FF"
LINE = "D9DCE8"
MONEY = '"$"#,##0.00'
PCT = "0%"

thin = Side(style="thin", color=LINE)
BOX = Border(left=thin, right=thin, top=thin, bottom=thin)
UNLOCKED = Protection(locked=False)


def brand(ws, title: str, how: str, cols: int) -> None:
    last = get_column_letter(cols)
    ws.merge_cells(f"A1:{last}1")
    c = ws["A1"]
    c.value = BRAND
    c.hyperlink = URL
    c.font = Font(bold=True, color="FFFFFF", size=11)
    c.fill = PatternFill("solid", fgColor=INDIGO)
    c.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 24
    ws.merge_cells(f"A2:{last}2")
    ws["A2"].value = title
    ws["A2"].font = Font(bold=True, size=18, color=INK)
    ws.row_dimensions[2].height = 30
    ws.merge_cells(f"A3:{last}3")
    ws["A3"].value = how
    ws["A3"].font = Font(italic=True, size=10, color="5A5F75")
    ws["A3"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.row_dimensions[3].height = 30
    ws.oddHeader.center.text = BRAND
    ws.oddFooter.left.text = BRAND
    ws.oddFooter.right.text = "Page &P of &N"
    ws.sheet_view.showGridLines = False
    ws.freeze_panes = "A5"


def header(ws, row: int, labels: list[str], col: int = 1) -> None:
    for i, label in enumerate(labels):
        c = ws.cell(row=row, column=col + i, value=label)
        c.font = Font(bold=True, color=INK)
        c.fill = PatternFill("solid", fgColor=SOFT)
        c.border = BOX
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)


def cell(ws, row: int, col: int, value=None, fmt: str | None = None, edit: bool = True, bold: bool = False):
    c = ws.cell(row=row, column=col, value=value)
    c.border = BOX
    if fmt:
        c.number_format = fmt
    if edit:
        c.protection = UNLOCKED
    if bold:
        c.font = Font(bold=True)
    return c


def protect(ws) -> None:
    """Lock row 1 (the branding) only: every other cell people can use is unlocked."""
    for row in ws.iter_rows(min_row=2, max_row=max(ws.max_row, 80) + 40, max_col=max(ws.max_column, 12) + 6):
        for c in row:
            c.protection = UNLOCKED
    p = ws.protection
    p.sheet = True
    p.password = secrets.token_urlsafe(12)
    # False means "allowed" here: people can still shape the sheet to fit them.
    p.insertRows = False
    p.deleteRows = False
    p.insertColumns = False
    p.deleteColumns = False
    p.insertHyperlinks = False
    p.objects = False
    p.formatCells = False
    p.formatColumns = False
    p.formatRows = False
    p.sort = False
    p.autoFilter = False
    p.selectLockedCells = False
    p.selectUnlockedCells = False


def small_text(size: int = 900) -> RichText:
    """Axis and legend text at a readable size (hundredths of a point)."""
    return RichText(p=[Paragraph(pPr=ParagraphProperties(defRPr=CharacterProperties(sz=size)), endParaRPr=CharacterProperties(sz=size))])


def chart_style(chart, title: str, width: float = 16, height: float = 8) -> None:
    chart.title = title
    chart.width = width
    chart.height = height
    chart.legend.position = "r"
    chart.legend.txPr = small_text()
    if hasattr(chart, "x_axis"):
        chart.x_axis.delete = False
        chart.y_axis.delete = False
        chart.x_axis.txPr = small_text(800)
        chart.x_axis.tickLblPos = "low"
        chart.y_axis.txPr = small_text(800)
        chart.y_axis.numFmt = '"$"#,##0'
        chart.y_axis.majorGridlines = None


def widths(ws, values: list[int]) -> None:
    for i, w in enumerate(values, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w


def book(title: str, subject: str) -> Workbook:
    wb = Workbook()
    wb.properties.creator = "Qash Solutions Inc."
    wb.properties.lastModifiedBy = "Qash Solutions Inc."
    wb.properties.title = title
    wb.properties.subject = subject
    wb.properties.keywords = "budget, template, Qash, qash.solutions"
    wb.properties.description = f"{BRAND}. Free template. Your numbers stay in this file."
    return wb


def monthly_budget() -> None:
    wb = book("Monthly budget", "A monthly budget with a 50/30/20 check")
    ws = wb.active
    ws.title = "Budget"
    widths(ws, [26, 12, 14, 14, 14, 3, 18, 14, 14, 14])
    brand(ws, "Monthly budget", "Type your plan and what you spent. Add your own categories in the blank rows, rename any, add columns. Charts update as you type.", 10)
    header(ws, 5, ["Income", "", "Planned"])
    incomes = [("Paycheck", 3600), ("Side income", 0), ("Other", 0)]
    for i, (name, amt) in enumerate(incomes):
        r = 6 + i
        cell(ws, r, 1, name)
        cell(ws, r, 2, "")
        cell(ws, r, 3, amt, MONEY)
    cell(ws, 9, 1, "Total income", edit=False, bold=True)
    cell(ws, 9, 3, "=SUM(C6:C8)", MONEY, edit=False, bold=True)

    header(ws, 11, ["Category", "Type", "Planned", "Actual", "Left"])
    rows = [
        ("Rent or mortgage", "Need", 1200), ("Utilities", "Need", 150), ("Groceries", "Need", 400),
        ("Transport", "Need", 200), ("Insurance", "Need", 120), ("Health", "Need", 80),
        ("Phone and internet", "Need", 90), ("Loan payments", "Need", 0), ("Childcare", "Need", 0),
        ("Eating out", "Want", 200), ("Shopping", "Want", 150), ("Fun and hobbies", "Want", 100),
        ("Subscriptions", "Want", 40), ("Travel", "Want", 100), ("Gifts", "Want", 50),
        ("Emergency fund", "Save", 300), ("Retirement", "Save", 200), ("Savings goals", "Save", 100),
        ("Extra debt payment", "Save", 0), ("Other", "Want", 0),
    ] + [(None, None, None)] * 10  # your own categories: type a name, pick a type
    first, last = 12, 12 + len(rows) - 1
    dv = DataValidation(type="list", formula1='"Need,Want,Save"', allow_blank=True)
    ws.add_data_validation(dv)
    for i, (name, kind, plan) in enumerate(rows):
        r = first + i
        cell(ws, r, 1, name)
        dv.add(cell(ws, r, 2, kind))
        cell(ws, r, 3, plan, MONEY)
        cell(ws, r, 4, None, MONEY)
        cell(ws, r, 5, f'=IF(C{r}="","",C{r}-D{r})', MONEY, edit=False)
    t = last + 1
    cell(ws, t, 1, "Total", edit=False, bold=True)
    cell(ws, t, 3, f"=SUM(C{first}:C{last})", MONEY, edit=False, bold=True)
    cell(ws, t, 4, f"=SUM(D{first}:D{last})", MONEY, edit=False, bold=True)
    cell(ws, t, 5, f"=C{t}-D{t}", MONEY, edit=False, bold=True)
    cell(ws, t + 1, 1, "Left to plan", edit=False, bold=True)
    cell(ws, t + 1, 3, f"=C9-C{t}", MONEY, edit=False, bold=True)
    red = PatternFill("solid", fgColor="FDE2E4")
    ws.conditional_formatting.add(f"E{first}:E{t}", CellIsRule(operator="lessThan", formula=["0"], fill=red, font=Font(color="C0152F")))
    ws.conditional_formatting.add(f"C{t + 1}", CellIsRule(operator="lessThan", formula=["0"], fill=red, font=Font(color="C0152F")))

    header(ws, 11, ["50/30/20 check", "Target", "Planned", "Actual"], col=7)
    for i, (label, kind, share) in enumerate([("Needs (50%)", "Need", 0.5), ("Wants (30%)", "Want", 0.3), ("Save and debt (20%)", "Save", 0.2)]):
        r = 12 + i
        cell(ws, r, 7, label, edit=False, bold=True)
        cell(ws, r, 8, f"=$C$9*{share}", MONEY, edit=False)
        cell(ws, r, 9, f'=SUMIF($B${first}:$B${last},"{kind}",$C${first}:$C${last})', MONEY, edit=False)
        cell(ws, r, 10, f'=SUMIF($B${first}:$B${last},"{kind}",$D${first}:$D${last})', MONEY, edit=False)
    over = PatternFill("solid", fgColor="FFF1D6")
    ws.conditional_formatting.add("I12:J13", CellIsRule(operator="greaterThan", formula=["$H12"], fill=over))
    ws["G16"].value = "Over in Needs or Wants? That's where to look first."
    ws["G16"].font = Font(italic=True, size=10, color="5A5F75")
    ws.auto_filter.ref = f"A11:E{last}"
    cats = Reference(ws, min_col=7, min_row=12, max_row=14)
    donut = DoughnutChart()
    donut.add_data(Reference(ws, min_col=9, min_row=11, max_row=14), titles_from_data=True)
    donut.set_categories(cats)
    donut.dataLabels = DataLabelList()
    donut.dataLabels.showPercent = True
    donut.holeSize = 55
    chart_style(donut, "Your plan by bucket", 12, 8)
    ws.add_chart(donut, "G18")
    bars = BarChart()
    bars.type = "col"
    bars.add_data(Reference(ws, min_col=8, max_col=10, min_row=11, max_row=14), titles_from_data=True)
    bars.set_categories(cats)
    chart_style(bars, "Target, planned and actual", 16, 8)
    ws.add_chart(bars, "G35")
    protect(ws)
    wb.save(OUT / "monthly-budget.xlsx")


def debt_payoff() -> None:
    wb = book("Debt payoff", "List debts and see which to pay first")
    ws = wb.active
    ws.title = "Debts"
    widths(ws, [24, 14, 10, 14, 16, 16, 16, 16])
    brand(ws, "Debt payoff", "List each debt. Pay every minimum, then put extra on rank 1: highest rate first saves the most; smallest balance first wins fastest.", 8)
    header(ws, 5, ["Debt", "Balance", "Rate (APR %)", "Minimum a month", "Interest a month", "Months at minimum", "Highest rate first", "Smallest balance first"])
    sample = [("Credit card A", 4000, 24, 120), ("Credit card B", 1000, 15, 30), ("Car loan", 8000, 7, 250)]
    first, last = 6, 13
    for r in range(first, last + 1):
        name, bal, apr, mn = sample[r - first] if r - first < len(sample) else (None, None, None, None)
        cell(ws, r, 1, name)
        cell(ws, r, 2, bal, MONEY)
        cell(ws, r, 3, apr, "0.00")
        cell(ws, r, 4, mn, MONEY)
        cell(ws, r, 5, f'=IF(B{r}="","",B{r}*C{r}/100/12)', MONEY, edit=False)
        cell(ws, r, 6, f'=IF(B{r}="","",IF(D{r}<=E{r},"Never at this payment",ROUNDUP(NPER(C{r}/100/12,-D{r},B{r}),0)))', "0", edit=False)
        cell(ws, r, 7, f'=IF(B{r}="","",COUNTIF($C${first}:$C${last},">"&C{r})+1)', "0", edit=False)
        cell(ws, r, 8, f'=IF(B{r}="","",COUNTIF($B${first}:$B${last},"<"&B{r})+1)', "0", edit=False)
    s = last + 2
    cell(ws, s, 1, "Total owed", edit=False, bold=True)
    cell(ws, s, 2, f"=SUM(B{first}:B{last})", MONEY, edit=False, bold=True)
    cell(ws, s + 1, 1, "Total minimums", edit=False, bold=True)
    cell(ws, s + 1, 2, f"=SUM(D{first}:D{last})", MONEY, edit=False, bold=True)
    cell(ws, s + 2, 1, "Extra each month", bold=True)
    cell(ws, s + 2, 2, 100, MONEY)
    cell(ws, s + 3, 1, "Monthly debt budget", edit=False, bold=True)
    cell(ws, s + 3, 2, f"=B{s + 1}+B{s + 2}", MONEY, edit=False, bold=True)
    ws.cell(row=s + 5, column=1, value="Rank 1 gets the extra. When it's paid off, its minimum and the extra move to rank 2.").font = Font(italic=True, size=10, color="5A5F75")
    ws.auto_filter.ref = f"A5:H{last}"
    chart = BarChart()
    chart.type = "col"
    chart.add_data(Reference(ws, min_col=2, min_row=5, max_row=last), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=first, max_row=last))
    chart_style(chart, "What you owe on each debt", 22, 9)
    chart.legend = None
    ws.add_chart(chart, "J5")
    protect(ws)
    wb.save(OUT / "debt-payoff.xlsx")


def bills_calendar() -> None:
    wb = book("Bills calendar", "Every bill, its due day, and a paid mark each month")
    ws = wb.active
    ws.title = "Bills"
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    widths(ws, [24, 12, 9, 10] + [6] * 12)
    brand(ws, "Bills calendar", "List each bill and its due day. Mark it Paid each month. Autopay bills still need money in the account.", 16)
    header(ws, 5, ["Bill", "Amount", "Due day", "Autopay"] + months)
    paid = DataValidation(type="list", formula1='"Paid"', allow_blank=True)
    yn = DataValidation(type="list", formula1='"Yes,No"', allow_blank=True)
    day = DataValidation(type="whole", operator="between", formula1="1", formula2="31", allow_blank=True)
    for dvx in (paid, yn, day):
        ws.add_data_validation(dvx)
    sample = [("Rent", 1200, 1, "No"), ("Electric", 90, 15, "Yes"), ("Phone", 60, 20, "Yes"), ("Car insurance", 110, 25, "Yes"), ("Internet", 55, 28, "Yes")]
    first, last = 6, 25
    for r in range(first, last + 1):
        name, amt, d, ap = sample[r - first] if r - first < len(sample) else (None, None, None, None)
        cell(ws, r, 1, name)
        cell(ws, r, 2, amt, MONEY)
        day.add(cell(ws, r, 3, d, "0"))
        yn.add(cell(ws, r, 4, ap))
        for m in range(12):
            paid.add(cell(ws, r, 5 + m, None))
    t = last + 2
    cell(ws, t, 1, "Bills a month", edit=False, bold=True)
    cell(ws, t, 2, f"=SUM(B{first}:B{last})", MONEY, edit=False, bold=True)
    cell(ws, t + 1, 1, "On autopay", edit=False, bold=True)
    cell(ws, t + 1, 2, f'=SUMIF(D{first}:D{last},"Yes",B{first}:B{last})', MONEY, edit=False, bold=True)
    green = PatternFill("solid", fgColor="DDF5E5")
    ws.conditional_formatting.add(f"E{first}:P{last}", CellIsRule(operator="equal", formula=['"Paid"'], fill=green))
    ws.auto_filter.ref = f"A5:P{last}"
    chart = BarChart()
    chart.type = "col"
    chart.add_data(Reference(ws, min_col=2, min_row=5, max_row=last), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=first, max_row=last))
    chart_style(chart, "What each bill costs a month", 30, 9)
    chart.legend = None
    ws.add_chart(chart, f"A{t + 3}")
    protect(ws)
    wb.save(OUT / "bills-calendar.xlsx")


def savings_goals() -> None:
    wb = book("Savings goals", "Goals, dates, and what to set aside each month")
    ws = wb.active
    ws.title = "Goals"
    widths(ws, [24, 14, 14, 14, 12, 18, 14])
    brand(ws, "Savings goals", "Add each goal, its cost and date. The sheet works out what to set aside each month to get there.", 7)
    header(ws, 5, ["Goal", "Target", "Saved so far", "Target date", "Months left", "Set aside a month", "Progress"])
    from datetime import date

    year = date.today().year
    sample = [("Emergency fund", 3000, 800, date(year + 1, 6, 1)), ("Holiday", 1500, 300, date(year + 1, 8, 1)), ("New laptop", 1200, 200, date(year + 1, 3, 1))]
    first, last = 6, 15
    for r in range(first, last + 1):
        name, tgt, saved, when = sample[r - first] if r - first < len(sample) else (None, None, None, None)
        cell(ws, r, 1, name)
        cell(ws, r, 2, tgt, MONEY)
        cell(ws, r, 3, saved, MONEY)
        cell(ws, r, 4, when, "mmm d, yyyy")
        cell(ws, r, 5, f'=IF(D{r}="","",MAX(1,DATEDIF(TODAY(),D{r},"m")))', "0", edit=False)
        cell(ws, r, 6, f'=IF(OR(B{r}="",D{r}=""),"",MAX(0,(B{r}-C{r})/E{r}))', MONEY, edit=False)
        cell(ws, r, 7, f'=IF(B{r}="","",MIN(1,C{r}/B{r}))', PCT, edit=False)
    ws.conditional_formatting.add(f"G{first}:G{last}", DataBarRule(start_type="num", start_value=0, end_type="num", end_value=1, color=INDIGO))
    t = last + 2
    cell(ws, t, 1, "Set aside each month, all goals", edit=False, bold=True)
    cell(ws, t, 6, f"=SUM(F{first}:F{last})", MONEY, edit=False, bold=True)
    ws.auto_filter.ref = f"A5:G{last}"
    chart = BarChart()
    chart.type = "col"
    chart.add_data(Reference(ws, min_col=2, max_col=3, min_row=5, max_row=last), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=first, max_row=last))
    chart_style(chart, "Target and saved so far", 22, 9)
    ws.add_chart(chart, "I5")
    protect(ws)
    wb.save(OUT / "savings-goals.xlsx")


def split_bills() -> None:
    wb = book("Split bills", "Shared costs with roommates and who owes whom")
    ws = wb.active
    ws.title = "Split"
    widths(ws, [14, 26, 14, 16, 3, 18, 14, 14, 16])
    brand(ws, "Split bills with roommates", "Add everyone's name, then each shared cost and who paid. Costs split evenly. Plus means you're owed; minus means you owe.", 9)
    header(ws, 5, ["Person"], col=6)
    header(ws, 5, ["Paid", "Fair share", "Balance"], col=7)
    people = ["Sam", "Alex", "Jordan", "", ""]
    pf, pl = 6, 10
    for i, name in enumerate(people):
        r = pf + i
        cell(ws, r, 6, name or None)
        cell(ws, r, 7, f'=IF(F{r}="","",SUMIF($D$6:$D$60,F{r},$C$6:$C$60))', MONEY, edit=False)
        cell(ws, r, 8, f'=IF(F{r}="","",SUM($C$6:$C$60)/COUNTA($F${pf}:$F${pl}))', MONEY, edit=False)
        cell(ws, r, 9, f'=IF(F{r}="","",G{r}-H{r})', MONEY, edit=False)
    ws.conditional_formatting.add(f"I{pf}:I{pl}", CellIsRule(operator="lessThan", formula=["0"], font=Font(color="C0152F", bold=True)))
    ws.conditional_formatting.add(f"I{pf}:I{pl}", CellIsRule(operator="greaterThan", formula=["0"], font=Font(color="1E7B4B", bold=True)))
    header(ws, 5, ["Date", "What", "Amount", "Paid by"])
    who = DataValidation(type="list", formula1=f"=$F${pf}:$F${pl}", allow_blank=True)
    ws.add_data_validation(who)
    from datetime import date

    today = date.today()
    sample = [(today.replace(day=1), "Rent", 2400, "Sam"), (today.replace(day=3), "Groceries", 186, "Alex"), (today.replace(day=5), "Internet", 60, "Jordan")]
    for r in range(6, 61):
        d, what, amt, payer = sample[r - 6] if r - 6 < len(sample) else (None, None, None, None)
        cell(ws, r, 1, d, "mmm d")
        cell(ws, r, 2, what)
        cell(ws, r, 3, amt, MONEY)
        who.add(cell(ws, r, 4, payer))
    ws["F12"].value = "Settle up: people with a minus pay people with a plus."
    ws["F12"].font = Font(italic=True, size=10, color="5A5F75")
    ws.auto_filter.ref = "A5:D60"
    chart = BarChart()
    chart.type = "col"
    chart.add_data(Reference(ws, min_col=9, min_row=5, max_row=pl), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=6, min_row=pf, max_row=pl))
    chart_style(chart, "Who's owed (above 0) and who owes (below)", 14, 8)
    chart.legend = None
    ws.add_chart(chart, "F14")
    protect(ws)
    wb.save(OUT / "split-bills.xlsx")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for build in (monthly_budget, debt_payoff, bills_calendar, savings_goals, split_bills):
        build()
    print("\n".join(sorted(p.name for p in OUT.glob("*.xlsx"))))
