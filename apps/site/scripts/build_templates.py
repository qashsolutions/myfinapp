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
from openpyxl.chart import BarChart, DoughnutChart, LineChart, Reference, Series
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

NOTE = "An illustration, not advice. Returns are not guaranteed. The rates are examples: type your own."
# Numbers reads any formula holding NA() or TEXT() as 0, so neither is used: an empty month is
# "" (a zero-height column), and the growth tables step through the years to retirement.


def note(ws, row: int, text: str, col: int = 1) -> None:
    c = ws.cell(row=row, column=col, value=text)
    c.font = Font(italic=True, size=10, color="5A5F75")


def net_worth() -> None:
    wb = book("Net worth tracker", "What you own minus what you owe, month by month")
    ws = wb.active
    ws.title = "Net worth"
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    widths(ws, [24, 13] + [12] * 12)
    brand(ws, "Net worth tracker", "List what you own and what you owe. Type each balance once a month; type what you owe as a plain amount and pick Debt. Add your own rows.", 14)
    header(ws, 5, ["What", "Type"] + months)
    kinds = DataValidation(type="list", formula1='"Cash,Investments,Retirement,Home,Car,Other,Debt"', allow_blank=True)
    ws.add_data_validation(kinds)
    sample = [
        ("Checking", "Cash", [2500, 2700, 2600]), ("Savings", "Cash", [6000, 6300, 6600]),
        ("401(k)", "Retirement", [25000, 25600, 26100]), ("Brokerage", "Investments", [8000, 8150, 8400]),
        ("Home", "Home", [300000, 300000, 300000]), ("Car", "Car", [12000, 11800, 11600]),
        ("Mortgage", "Debt", [240000, 239400, 238800]), ("Car loan", "Debt", [7000, 6750, 6500]),
        ("Credit card", "Debt", [1200, 900, 700]),
    ]
    first, last = 6, 35
    for r in range(first, last + 1):
        name, kind, vals = sample[r - first] if r - first < len(sample) else (None, None, [])
        cell(ws, r, 1, name)
        kinds.add(cell(ws, r, 2, kind))
        for m in range(12):
            cell(ws, r, 3 + m, vals[m] if m < len(vals) else None, '"$"#,##0')
    t = last + 2
    labels = [("You own", '<>Debt'), ("You owe", "Debt")]
    for i, (label, crit) in enumerate(labels):
        r = t + i
        cell(ws, r, 1, label, edit=False, bold=True)
        for m in range(12):
            col = get_column_letter(3 + m)
            cell(ws, r, 3 + m, f'=IF(COUNT({col}{first}:{col}{last})=0,"",SUMIFS({col}{first}:{col}{last},$B${first}:$B${last},"{crit}"))', '"$"#,##0', edit=False, bold=True)
    nw = t + 2
    cell(ws, nw, 1, "Net worth", edit=False, bold=True)
    for m in range(12):
        col = get_column_letter(3 + m)
        cell(ws, nw, 3 + m, f'=IF({col}{t}="","",{col}{t}-{col}{t + 1})', '"$"#,##0', edit=False, bold=True)
    ws.cell(row=nw, column=1).fill = PatternFill("solid", fgColor=SOFT)
    ch = nw + 1
    cell(ws, ch, 1, "Change since Jan", edit=False, bold=True)
    for m in range(1, 12):
        col = get_column_letter(3 + m)
        cell(ws, ch, 3 + m, f'=IF(OR({col}{nw}="",$C${nw}=""),"",{col}{nw}-$C${nw})', '"$"#,##0;[Red]-"$"#,##0;"$"0', edit=False)
    note(ws, ch + 2, "Months you haven't filled in stay empty on the charts. Rename the months to start anywhere.")
    ws.auto_filter.ref = f"A5:N{last}"
    line = BarChart()
    line.type = "col"
    line.series.append(Series(Reference(ws, min_col=3, max_col=14, min_row=nw), title="Net worth"))
    line.set_categories(Reference(ws, min_col=3, max_col=14, min_row=5))
    chart_style(line, "Your net worth each month", 22, 9)
    line.y_axis.scaling.min = 0
    line.legend = None
    ws.add_chart(line, f"A{ch + 4}")
    bars = BarChart()
    bars.type = "col"
    for i, (label, _) in enumerate(labels):
        bars.series.append(Series(Reference(ws, min_col=3, max_col=14, min_row=t + i), title=label))
    bars.set_categories(Reference(ws, min_col=3, max_col=14, min_row=5))
    chart_style(bars, "What you own and what you owe", 22, 9)
    ws.add_chart(bars, f"H{ch + 4}")
    protect(ws)
    wb.save(OUT / "net-worth.xlsx")


def retirement() -> None:
    wb = book("Retirement and 401(k) growth", "Savings by age at three rates, and what to add for a goal")
    ws = wb.active
    ws.title = "Retirement"
    widths(ws, [34, 16, 16, 8, 16, 16, 16, 16])
    brand(ws, "Retirement and 401(k) growth", "Type your numbers in the left column. The table shows your savings by age at a low, middle and high rate. " + NOTE, 8)
    header(ws, 5, ["Your numbers", ""])
    inputs = [
        ("Your age today", 30, "0"), ("Age you'd like to retire", 67, "0"), ("Saved for retirement today", 25000, MONEY),
        ("You add each month", 400, MONEY), ("Employer match (% of what you add)", 0.5, PCT),
        ("Employer match limit a month (blank = none)", 250, MONEY),
        ("Low rate a year (example)", 0.03, "0.0%"), ("Middle rate a year (example)", 0.05, "0.0%"),
        ("High rate a year (example)", 0.07, "0.0%"), ("Goal at retirement (optional)", 1000000, MONEY),
    ]
    for i, (label, val, fmt) in enumerate(inputs):
        r = 6 + i
        cell(ws, r, 1, label, edit=False)
        c = cell(ws, r, 2, val, fmt)
        c.fill = PatternFill("solid", fgColor="FFF8E1")
    # B6 age, B7 retire, B8 saved, B9 add, B10 match %, B11 cap, B12-14 rates, B15 goal
    cell(ws, 17, 1, "Employer adds each month", edit=False, bold=True)
    cell(ws, 17, 2, '=IF(B11="",B9*B10,MIN(B9*B10,B11))', MONEY, edit=False, bold=True)
    cell(ws, 18, 1, "Total going in each month", edit=False, bold=True)
    cell(ws, 18, 2, "=B9+B17", MONEY, edit=False, bold=True)
    cell(ws, 19, 1, "Years to go", edit=False, bold=True)
    cell(ws, 19, 2, "=MAX(0,B7-B6)", "0", edit=False, bold=True)
    cell(ws, 21, 1, "At retirement, middle rate", edit=False, bold=True)
    cell(ws, 21, 2, "=FV(B13/12,12*B19,-B18,-B8)", MONEY, edit=False, bold=True)
    cell(ws, 22, 1, "At retirement, low and high rates", edit=False)
    cell(ws, 22, 2, "=FV(B12/12,12*B19,-B18,-B8)", MONEY, edit=False)
    cell(ws, 22, 3, "=FV(B14/12,12*B19,-B18,-B8)", MONEY, edit=False)
    cell(ws, 23, 1, "To reach your goal, add a month (with match)", edit=False, bold=True)
    cell(ws, 23, 2, '=IF(OR(B15="",B19=0),"",MAX(0,PMT(B13/12,12*B19,B8,-B15)))', MONEY, edit=False, bold=True)
    cell(ws, 24, 1, "Goal reached at the middle rate?", edit=False, bold=True)
    cell(ws, 24, 2, '=IF(B15="","",IF(B21>=B15,"Yes","Not yet"))', None, edit=False, bold=True)
    note(ws, 26, NOTE)
    note(ws, 27, "Rates are after fees and before inflation. Money is added monthly and grows monthly.")
    header(ws, 5, ["Age", "Put in", "Low", "Middle", "High"], col=4)
    first, last = 6, 26  # 20 even steps from today to retirement, whatever the years
    for i, r in enumerate(range(first, last + 1)):
        n = f"($B$19*{i}/20)"
        cell(ws, r, 4, f"=$B$6+{n}", "0", edit=False)
        cell(ws, r, 5, f"=$B$8+$B$18*12*{n}", '"$"#,##0', edit=False)
        for j, rate in enumerate(["$B$12", "$B$13", "$B$14"]):
            cell(ws, r, 6 + j, f"=FV({rate}/12,12*{n},-$B$18,-$B$8)", '"$"#,##0', edit=False)
    note(ws, last + 2, "The table steps from today to your retirement age.", col=4)
    line = LineChart()
    line.add_data(Reference(ws, min_col=5, max_col=8, min_row=5, max_row=last), titles_from_data=True)
    line.set_categories(Reference(ws, min_col=4, min_row=first, max_row=last))
    chart_style(line, "Your savings by age", 18, 10)
    line.x_axis.title = "Age"
    ws.add_chart(line, "J5")
    protect(ws)

    grow_sheet(wb.create_sheet("Grow my money"))
    wb.save(OUT / "retirement-401k.xlsx")


def grow_sheet(g) -> None:
    """What will my money grow to: a tab in the retirement file and a file of its own."""
    widths(g, [30, 16, 3, 8, 16, 16, 16])
    brand(g, "What will my money grow to?", "Type a starting amount, what you add each month, and a rate. See how much you put in and how much it grew. " + NOTE, 7)
    header(g, 5, ["Your numbers", ""])
    for i, (label, val, fmt) in enumerate([("Starting amount", 5000, MONEY), ("Add each month", 200, MONEY), ("Rate a year (example)", 0.05, "0.0%"), ("Years", 20, "0")]):
        r = 6 + i
        cell(g, r, 1, label, edit=False)
        c = cell(g, r, 2, val, fmt)
        c.fill = PatternFill("solid", fgColor="FFF8E1")
    cell(g, 11, 1, "After those years", edit=False, bold=True)
    cell(g, 11, 2, "=FV(B8/12,12*B9,-B7,-B6)", MONEY, edit=False, bold=True)
    cell(g, 12, 1, "You put in", edit=False, bold=True)
    cell(g, 12, 2, "=B6+B7*12*B9", MONEY, edit=False, bold=True)
    cell(g, 13, 1, "It grew by", edit=False, bold=True)
    cell(g, 13, 2, "=B11-B12", MONEY, edit=False, bold=True)
    note(g, 15, NOTE)
    header(g, 5, ["Year", "Put in", "Growth", "Balance"], col=4)
    first, last = 6, 26  # 20 even steps over the years chosen
    for i, r in enumerate(range(first, last + 1)):
        n = f"($B$9*{i}/20)"
        cell(g, r, 4, f"={n}", "0.#", edit=False)
        cell(g, r, 5, f"=$B$6+$B$7*12*{n}", '"$"#,##0', edit=False)
        cell(g, r, 7, f"=FV($B$8/12,12*{n},-$B$7,-$B$6)", '"$"#,##0', edit=False)
        cell(g, r, 6, f"=G{r}-E{r}", '"$"#,##0', edit=False)
    bars = BarChart()
    bars.type = "col"
    bars.grouping = "stacked"
    bars.overlap = 100
    bars.add_data(Reference(g, min_col=5, max_col=6, min_row=5, max_row=last), titles_from_data=True)
    bars.set_categories(Reference(g, min_col=4, min_row=first, max_row=last))
    chart_style(bars, "What you put in and what it grew", 18, 10)
    g.add_chart(bars, "I5")
    protect(g)


def emergency_fund() -> None:
    wb = book("Emergency fund", "How many months you're covered, and when you'll reach each mark")
    ws = wb.active
    ws.title = "Emergency fund"
    widths(ws, [26, 14, 3, 22, 14, 14, 16, 10])
    brand(ws, "Emergency fund", "List what you must pay each month, what you've saved and what you save each month. See how long you're covered and when you'll reach each mark.", 8)
    header(ws, 5, ["Must-pay each month", "Amount"])
    sample = [("Rent or mortgage", 1200), ("Utilities", 150), ("Groceries", 400), ("Insurance", 120), ("Transport", 200), ("Phone", 60), ("Minimum debt payments", 150)]
    first, last = 6, 20
    for r in range(first, last + 1):
        name, amt = sample[r - first] if r - first < len(sample) else (None, None)
        cell(ws, r, 1, name)
        cell(ws, r, 2, amt, MONEY)
    cell(ws, 22, 1, "Essentials a month", edit=False, bold=True)
    cell(ws, 22, 2, f"=SUM(B{first}:B{last})", MONEY, edit=False, bold=True)
    cell(ws, 23, 1, "Saved so far", bold=True)
    c = cell(ws, 23, 2, 2500, MONEY)
    c.fill = PatternFill("solid", fgColor="FFF8E1")
    cell(ws, 24, 1, "You save each month", bold=True)
    c = cell(ws, 24, 2, 300, MONEY)
    c.fill = PatternFill("solid", fgColor="FFF8E1")
    cell(ws, 26, 1, "Months covered", edit=False, bold=True)
    cell(ws, 26, 2, '=IF(B22=0,"",B23/B22)', "0.0", edit=False, bold=True)
    header(ws, 5, ["Mark", "Target", "Still to save", "Months to go", "Reached by", "Done", "Saved toward it"], col=4)
    marks = [("Starter fund", "=1000"), ("1 month", "=$B$22"), ("3 months", "=$B$22*3"), ("6 months", "=$B$22*6")]
    for i, (label, target) in enumerate(marks):
        r = 6 + i
        cell(ws, r, 4, label)
        cell(ws, r, 5, target, MONEY)
        cell(ws, r, 6, f"=MAX(0,E{r}-$B$23)", MONEY, edit=False)
        cell(ws, r, 7, f'=IF(F{r}=0,0,IF($B$24<=0,"Add a monthly amount",ROUNDUP(F{r}/$B$24,0)))', "0", edit=False)
        cell(ws, r, 8, f'=IF(F{r}=0,"Done",IF(ISNUMBER(G{r}),EDATE(TODAY(),G{r}),""))', "mmm yyyy", edit=False)
        cell(ws, r, 9, f'=IF(E{r}=0,"",MIN(1,$B$23/E{r}))', PCT, edit=False)
        cell(ws, r, 10, f"=MIN($B$23,E{r})", MONEY, edit=False)
    ws.column_dimensions["I"].width = 10
    ws.column_dimensions["J"].width = 16
    ws.conditional_formatting.add("I6:I9", DataBarRule(start_type="num", start_value=0, end_type="num", end_value=1, color="1E9E5A"))
    note(ws, 11, "Most people start with $1,000, then build to 3 to 6 months of essentials.", col=4)
    note(ws, 12, "Keep it somewhere easy to reach, like a savings account.", col=4)
    chart = BarChart()
    chart.type = "col"
    chart.series.append(Series(Reference(ws, min_col=5, min_row=6, max_row=9), title="Target"))
    chart.series.append(Series(Reference(ws, min_col=10, min_row=6, max_row=9), title="Saved"))
    chart.set_categories(Reference(ws, min_col=4, min_row=6, max_row=9))
    chart_style(chart, "Each mark, and what you've saved", 16, 8)
    ws.add_chart(chart, "D14")
    protect(ws)
    wb.save(OUT / "emergency-fund.xlsx")


def wealth_growth() -> None:
    wb = book("What will my money grow to?", "What you put in and how much it could grow")
    ws = wb.active
    ws.title = "Grow my money"
    grow_sheet(ws)
    wb.save(OUT / "wealth-growth.xlsx")


FREQ = {"Weekly": 52, "Monthly": 12, "Quarterly": 4, "Yearly": 1}


def per_year(price: str, how: str) -> str:
    """A price times how many times a year it is paid, from the How often list."""
    return f'IF({how}="Weekly",52,IF({how}="Monthly",12,IF({how}="Quarterly",4,IF({how}="Yearly",1,0))))*{price}'


def subscriptions() -> None:
    wb = book("Subscriptions tracker", "Every subscription, its yearly cost and when it renews")
    ws = wb.active
    ws.title = "Subscriptions"
    widths(ws, [30, 12, 13, 14, 11, 14, 14, 12])
    brand(ws, "Subscriptions tracker", "List each subscription, its price, how often it's paid and when it renews next. Pick Cancel on the ones you don't need to see what you'd save.", 8)
    header(ws, 5, ["Subscription", "Price", "How often", "Next renewal", "Keep?", "A month", "A year", "Days left"])
    how = DataValidation(type="list", formula1='"' + ",".join(FREQ) + '"', allow_blank=True)
    keep = DataValidation(type="list", formula1='"Keep,Cancel"', allow_blank=True)
    ws.add_data_validation(how)
    ws.add_data_validation(keep)
    from datetime import date

    sample = [
        ("Streaming video", 15.49, "Monthly", date(2027, 1, 12), "Keep"), ("Music", 10.99, "Monthly", date(2027, 1, 3), "Keep"),
        ("Second streaming", 9.99, "Monthly", date(2027, 1, 20), "Cancel"), ("Cloud storage", 2.99, "Monthly", date(2027, 1, 8), "Keep"),
        ("Gym", 40, "Monthly", date(2027, 1, 1), "Keep"), ("News", 79, "Yearly", date(2027, 3, 15), "Cancel"),
        ("Delivery pass", 9.99, "Monthly", date(2027, 1, 6), "Cancel"),
    ]
    first, last = 6, 35
    for r in range(first, last + 1):
        name, price, often, renews, k = sample[r - first] if r - first < len(sample) else (None, None, None, None, None)
        cell(ws, r, 1, name)
        cell(ws, r, 2, price, MONEY)
        how.add(cell(ws, r, 3, often))
        cell(ws, r, 4, renews, "mmm d, yyyy")
        keep.add(cell(ws, r, 5, k))
        cell(ws, r, 7, f'=IF(B{r}="","",{per_year(f"B{r}", f"C{r}")})', MONEY, edit=False)
        cell(ws, r, 6, f'=IF(G{r}="","",G{r}/12)', MONEY, edit=False)
        cell(ws, r, 8, f'=IF(D{r}="","",IF(D{r}<=TODAY(),0,DATEDIF(TODAY(),D{r},"D")))', "0", edit=False)
    ws.conditional_formatting.add(f"H{first}:H{last}", CellIsRule(operator="between", formula=["0", "7"], fill=PatternFill("solid", fgColor="FFE9C7"), font=Font(bold=True)))
    t = last + 2
    rows = [
        ("All subscriptions a year", f"=SUM(G{first}:G{last})"),
        ("All subscriptions a month", f"=B{t}/12"),
        ("You'd save a year by cancelling", f'=SUMIFS(G{first}:G{last},E{first}:E{last},"Cancel")'),
        ("Left a year after cancelling", f"=B{t}-B{t + 2}"),
    ]
    for i, (label, f) in enumerate(rows):
        cell(ws, t + i, 1, label, edit=False, bold=True)
        cell(ws, t + i, 2, f, MONEY, edit=False, bold=True)
    ws.cell(row=t + 2, column=1).fill = PatternFill("solid", fgColor=SOFT)
    note(ws, t + 5, "Renewals within 7 days are marked. Change the date after each renewal. The chart shows the first 12.")
    ws.auto_filter.ref = f"A5:H{last}"
    chart = BarChart()
    chart.type = "col"
    shown = first + 11  # the chart reads the first 12 rows, so a short list fills it
    chart.series.append(Series(Reference(ws, min_col=7, min_row=first, max_row=shown), title="A year"))
    chart.set_categories(Reference(ws, min_col=1, min_row=first, max_row=shown))
    chart_style(chart, "What each costs a year", 20, 10)
    chart.legend = None
    ws.add_chart(chart, "J5")
    protect(ws)
    wb.save(OUT / "subscriptions-tracker.xlsx")


def sinking_funds() -> None:
    wb = book("Sinking funds", "What to set aside each month for bills that don't come every month")
    ws = wb.active
    ws.title = "Sinking funds"
    widths(ws, [30, 13, 14, 13, 13, 12, 16, 10])
    brand(ws, "Sinking funds", "List bills that come once or twice a year, like insurance, car repairs or holidays. See what to set aside each month so they're never a surprise.", 8)
    header(ws, 5, ["What", "Amount", "Due", "Saved so far", "Still needed", "Months left", "Set aside a month", "Done"])
    from datetime import date

    sample = [
        ("Car insurance", 900, date(2027, 6, 1), 300), ("Holidays", 1200, date(2027, 12, 1), 200),
        ("Car repairs", 600, date(2027, 9, 1), 100), ("Home insurance", 1100, date(2027, 4, 1), 450),
        ("Gifts and birthdays", 500, date(2027, 11, 1), 0), ("Annual subscriptions", 250, date(2027, 3, 1), 80),
    ]
    first, last = 6, 25
    for r in range(first, last + 1):
        name, amt, due, saved = sample[r - first] if r - first < len(sample) else (None, None, None, None)
        cell(ws, r, 1, name)
        cell(ws, r, 2, amt, MONEY)
        cell(ws, r, 3, due, "mmm yyyy")
        cell(ws, r, 4, saved, MONEY)
        cell(ws, r, 5, f'=IF(B{r}="","",MAX(0,B{r}-D{r}))', MONEY, edit=False)
        cell(ws, r, 6, f'=IF(C{r}="","",MAX(1,(YEAR(C{r})-YEAR(TODAY()))*12+MONTH(C{r})-MONTH(TODAY())))', "0", edit=False)
        cell(ws, r, 7, f'=IF(OR(E{r}="",F{r}=""),"",E{r}/F{r})', MONEY, edit=False)
        cell(ws, r, 8, f'=IF(OR(B{r}="",B{r}=0),"",MIN(1,D{r}/B{r}))', PCT, edit=False)
    ws.conditional_formatting.add(f"H{first}:H{last}", DataBarRule(start_type="num", start_value=0, end_type="num", end_value=1, color="1E9E5A"))
    t = last + 2
    for i, (label, f) in enumerate([
        ("Set aside each month, all funds", f"=SUM(G{first}:G{last})"),
        ("Still needed, all funds", f"=SUM(E{first}:E{last})"),
        ("Saved so far, all funds", f"=SUM(D{first}:D{last})"),
    ]):
        cell(ws, t + i, 1, label, edit=False, bold=True)
        cell(ws, t + i, 2, f, MONEY, edit=False, bold=True)
    ws.cell(row=t, column=1).fill = PatternFill("solid", fgColor=SOFT)
    note(ws, t + 4, "Months left counts to the due month. When a bill is paid, set its next due date and start again. The chart shows the first 12.")
    ws.auto_filter.ref = f"A5:H{last}"
    chart = BarChart()
    chart.type = "col"
    chart.grouping = "stacked"
    chart.overlap = 100
    shown = first + 11  # the chart reads the first 12 rows, so a short list fills it
    chart.series.append(Series(Reference(ws, min_col=4, min_row=first, max_row=shown), title="Saved"))
    chart.series.append(Series(Reference(ws, min_col=5, min_row=first, max_row=shown), title="Still needed"))
    chart.set_categories(Reference(ws, min_col=1, min_row=first, max_row=shown))
    chart_style(chart, "Each fund: saved and still needed", 20, 10)
    ws.add_chart(chart, "J5")
    protect(ws)
    wb.save(OUT / "sinking-funds.xlsx")


def spend_less() -> None:
    wb = book("What if I spend less?", "What spending a little less adds up to over 1, 5 and 10 years")
    ws = wb.active
    ws.title = "Spend less"
    widths(ws, [36, 14, 14, 14, 14, 14, 14])
    brand(ws, "What if I spend less?", "Type what you spend now and what you'd like to spend instead. See what it adds up to if you save the difference. " + NOTE, 7)
    header(ws, 5, ["Category", "Now a month", "Instead", "Saved a month", "In 1 year", "In 5 years", "In 10 years"])
    sample = [("Eating out", 400, 250), ("Coffee", 80, 40), ("Subscriptions", 90, 50), ("Shopping", 300, 200), ("Groceries", 650, 600)]
    first, last = 6, 20
    rate = "$B$25"
    for r in range(first, last + 1):
        name, now, instead = sample[r - first] if r - first < len(sample) else (None, None, None)
        cell(ws, r, 1, name)
        cell(ws, r, 2, now, MONEY)
        cell(ws, r, 3, instead, MONEY)
        cell(ws, r, 4, f'=IF(B{r}="","",MAX(0,B{r}-C{r}))', MONEY, edit=False)
        for j, years in enumerate((1, 5, 10)):
            cell(ws, r, 5 + j, f'=IF(D{r}="","",FV({rate}/12,{12 * years},-D{r}))', '"$"#,##0', edit=False)
    t = last + 2
    cell(ws, t, 1, "All categories", edit=False, bold=True)
    for col in range(4, 8):
        L = get_column_letter(col)
        cell(ws, t, col, f"=SUM({L}{first}:{L}{last})", MONEY if col == 4 else '"$"#,##0', edit=False, bold=True)
    ws.cell(row=t, column=1).fill = PatternFill("solid", fgColor=SOFT)
    cell(ws, 25, 1, "Savings rate a year (example; 0% = cash)", edit=False, bold=True)
    c = cell(ws, 25, 2, 0.04, "0.0%")
    c.fill = PatternFill("solid", fgColor="FFF8E1")
    note(ws, 27, NOTE)
    note(ws, 28, "Saved money is added monthly and grows monthly at the rate you type.")
    chart = BarChart()
    chart.type = "col"
    chart.series.append(Series(Reference(ws, min_col=5, max_col=7, min_row=t), title="Saved"))
    chart.set_categories(Reference(ws, min_col=5, max_col=7, min_row=5))
    chart_style(chart, "What spending less adds up to", 14, 8)
    chart.legend = None
    ws.add_chart(chart, "I5")
    protect(ws)
    wb.save(OUT / "spend-less.xlsx")


def savings_on_debt() -> None:
    wb = book("Pay off debt with savings?", "Interest saved and the new debt-free date if you use savings on debt")
    ws = wb.active
    ws.title = "Savings on debt"
    widths(ws, [36, 13, 11, 13, 8, 13, 13, 13, 13, 13])
    brand(ws, "What if I pay off debt with savings?", "List your debts and how much savings you'd use. The savings go to the highest rate first. Compare paying minimums with and without it. Keep an emergency fund first.", 11)
    header(ws, 5, ["Debt", "Balance", "Rate (APR %)", "Minimum a month", "Order", "Savings used", "New balance", "Interest before", "Interest after", "Months after"])
    sample = [("Credit card A", 4000, 24, 120), ("Credit card B", 1500, 18, 45), ("Car loan", 8000, 7, 250)]
    first, last = 6, 13
    lump = "$B$17"
    for r in range(first, last + 1):
        name, bal, apr, mn = sample[r - first] if r - first < len(sample) else (None, None, None, None)
        cell(ws, r, 1, name)
        cell(ws, r, 2, bal, MONEY)
        cell(ws, r, 3, apr, "0.00")
        cell(ws, r, 4, mn, MONEY)
        # Highest rate first; equal rates keep the list's order.
        cell(ws, r, 5, f'=IF(B{r}="","",COUNTIF($C${first}:$C${last},">"&C{r})+COUNTIF($C${first}:C{r},C{r}))', "0", edit=False)
        cell(ws, r, 6, f'=IF(B{r}="","",MIN(B{r},MAX(0,{lump}-SUMIFS($B${first}:$B${last},$E${first}:$E${last},"<"&E{r}))))', MONEY, edit=False)
        cell(ws, r, 7, f'=IF(B{r}="","",B{r}-F{r})', MONEY, edit=False)
        for col, balance in ((8, f"B{r}"), (9, f"G{r}")):
            cell(ws, r, col, f'=IF(B{r}="","",IF({balance}<=0,0,IF(D{r}<={balance}*C{r}/1200,"Never",NPER(C{r}/1200,-D{r},{balance})*D{r}-{balance})))', MONEY, edit=False)
        cell(ws, r, 10, f'=IF(B{r}="","",IF(G{r}<=0,0,IF(D{r}<=G{r}*C{r}/1200,"Never",ROUNDUP(NPER(C{r}/1200,-D{r},G{r}),0))))', "0", edit=False)
    cell(ws, 16, 1, "Savings you have", bold=True)
    c = cell(ws, 16, 2, 6000, MONEY)
    c.fill = PatternFill("solid", fgColor="FFF8E1")
    cell(ws, 17, 1, "Savings to use on debt", bold=True)
    c = cell(ws, 17, 2, 3000, MONEY)
    c.fill = PatternFill("solid", fgColor="FFF8E1")
    cell(ws, 18, 1, "Savings rate a year (example)", bold=True)
    c = cell(ws, 18, 2, 0.04, "0.0%")
    c.fill = PatternFill("solid", fgColor="FFF8E1")
    cell(ws, 20, 1, "Interest at minimums, now", edit=False, bold=True)
    cell(ws, 20, 2, f'=IF(COUNTIF(H{first}:H{last},"Never")>0,"Never paid off",SUM(H{first}:H{last}))', MONEY, edit=False, bold=True)
    cell(ws, 21, 1, "Interest with savings used", edit=False, bold=True)
    cell(ws, 21, 2, f'=IF(COUNTIF(I{first}:I{last},"Never")>0,"Never paid off",SUM(I{first}:I{last}))', MONEY, edit=False, bold=True)
    cell(ws, 22, 1, "Interest you'd save", edit=False, bold=True)
    cell(ws, 22, 2, '=IF(AND(ISNUMBER(B20),ISNUMBER(B21)),B20-B21,"")', MONEY, edit=False, bold=True)
    ws.cell(row=22, column=1).fill = PatternFill("solid", fgColor=SOFT)
    cell(ws, 23, 1, "Savings left", edit=False, bold=True)
    cell(ws, 23, 2, f"=B16-SUM(F{first}:F{last})", MONEY, edit=False, bold=True)
    cell(ws, 24, 1, "Savings interest you'd give up a year", edit=False)
    cell(ws, 24, 2, f"=SUM(F{first}:F{last})*B18", MONEY, edit=False)
    cell(ws, 25, 1, "Debt-free by, now", edit=False, bold=True)
    cell(ws, 25, 2, f'=IF(COUNTIF(K{first}:K{last},"Never")>0,"Never",EDATE(TODAY(),MAX(K{first}:K{last})))', "mmm yyyy", edit=False, bold=True)
    cell(ws, 26, 1, "Debt-free by, with savings", edit=False, bold=True)
    cell(ws, 26, 2, f'=IF(COUNTIF(J{first}:J{last},"Never")>0,"Never",EDATE(TODAY(),MAX(J{first}:J{last})))', "mmm yyyy", edit=False, bold=True)
    # Months now, per debt, for the first debt-free date (kept beside the table).
    header(ws, 5, ["Months before"], col=11)
    ws.column_dimensions["K"].width = 12
    for r in range(first, last + 1):
        cell(ws, r, 11, f'=IF(B{r}="","",IF(D{r}<=B{r}*C{r}/1200,"Never",ROUNDUP(NPER(C{r}/1200,-D{r},B{r}),0)))', "0", edit=False)
    note(ws, 28, "Both sides pay only the minimums, so the difference is the savings alone. Interest is an estimate.")
    note(ws, 29, "Using savings is your call: keep enough for an emergency first. Not advice.")
    chart = BarChart()
    chart.type = "col"
    chart.series.append(Series(Reference(ws, min_col=8, min_row=first, max_row=last), title="Interest before"))
    chart.series.append(Series(Reference(ws, min_col=9, min_row=first, max_row=last), title="Interest after"))
    chart.set_categories(Reference(ws, min_col=1, min_row=first, max_row=last))
    chart_style(chart, "Interest on each debt, before and after", 22, 9)
    ws.add_chart(chart, "A31")
    protect(ws)
    wb.save(OUT / "pay-off-debt-with-savings.xlsx")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    import sys

    builds = {f.__name__: f for f in (monthly_budget, debt_payoff, bills_calendar, savings_goals, split_bills, net_worth, retirement, emergency_fund, wealth_growth, subscriptions, sinking_funds, spend_less, savings_on_debt)}
    # Name some to build only those (each build makes a new random password, so a file changes
    # whenever it is rebuilt); no names builds all.
    for name in sys.argv[1:] or builds:
        builds[name]()
    print("\n".join(sorted(p.name for p in OUT.glob("*.xlsx"))))
