"""Generate the sheetxray sample pack: realistic workbooks, some with planted mistakes.
Step 1 (this file): build each workbook with openpyxl (formulas only, no cached values).
Step 2 (finish.py): LibreOffice recalculates and saves cached values, then post-processing
turns repeated formulas into Excel-style shared formulas and adds Excel-only touches."""
import datetime, random
import openpyxl
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.utils import get_column_letter as L

random.seed(42)
OUT = 'stage1'
MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

def name(wb, n, ref):
    wb.defined_names[n] = DefinedName(n, attr_text=ref)

# ---------------------------------------------------------------- budget
def budget(mistakes):
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Budget'
    st = wb.create_sheet('Settings')
    st['A1'] = 'Setting'; st['B1'] = 'Value'
    st['A2'] = 'Savings goal'; st['B2'] = 0.15
    st['A3'] = 'Tax set-aside rate'; st['B3'] = 0.0725 if not mistakes else None
    name(wb, 'SavingsGoal', 'Settings!$B$2')
    ws['A1'] = 'Personal Budget 2026'
    ws['A3'] = 'Category'
    for i, m in enumerate(MONTHS): ws.cell(3, 2 + i, m)
    ws['N3'] = 'Total'; ws['O3'] = 'Average'
    income = [('Salary', 3400), ('Side gig', 450), ('Other income', 60)]
    expenses = [('Rent', 1350), ('Utilities', 140), ('Groceries', 380), ('Transport', 160),
                ('Phone', 55), ('Insurance', 120), ('Dining out', 180), ('Entertainment', 90),
                ('Subscriptions', 45), ('Misc', 75)]
    ws['A4'] = 'INCOME'
    r = 5
    for label, base in income:
        ws.cell(r, 1, label)
        for c in range(2, 14):
            v = round(base * random.uniform(0.9, 1.1))
            if mistakes and c == 13: v = 0          # December: no income recorded
            ws.cell(r, c, v)
        r += 1
    # r == 8
    ws['A8'] = 'Total income'
    ws['A10'] = 'EXPENSES'
    r = 11
    for label, base in expenses:
        ws.cell(r, 1, label)
        for c in range(2, 14): ws.cell(r, c, round(base * random.uniform(0.85, 1.15)))
        r += 1
    # expenses rows 11..20
    ws['A21'] = 'Total expenses'
    ws['A23'] = 'Net (income - expenses)'
    ws['A24'] = 'Savings rate'
    ws['A25'] = 'Goal met?'
    ws['A26'] = 'Tax set-aside'
    for c in range(2, 14):
        col = L(c)
        ws.cell(8, c, f'=SUM({col}5:{col}7)')
        ws.cell(21, c, f'=SUM({col}11:{col}20)')
        ws.cell(23, c, f'={col}8-{col}21')
        if mistakes:
            ws.cell(24, c, f'={col}23/{col}8')                       # no guard -> #DIV/0! in Dec
            ws.cell(25, c, f'=IF({col}24>=Settings!$B$4,"Yes","No")')  # points at an empty cell
            ws.cell(26, c, f'={col}8*0.0725')                         # hardcoded rate
        else:
            ws.cell(24, c, f'=IF({col}8=0,0,{col}23/{col}8)')
            ws.cell(25, c, f'=IF({col}24>=SavingsGoal,"Yes","No")')
            ws.cell(26, c, f'={col}8*Settings!$B$3')
    for rr in list(range(5, 8)) + [8] + list(range(11, 21)) + [21, 23, 26]:
        ws.cell(rr, 14, f'=SUM(B{rr}:M{rr})')
        ws.cell(rr, 15, f'=AVERAGE(B{rr}:M{rr})')
    if mistakes:
        ws['E21'] = '=SUM(E11:E19)'     # total misses the Misc row (20)
        ws['H23'] = 412                 # formula overwritten with a typed number
        ws['G13'] = '315'               # groceries typed as text -> SUM silently ignores it
    wb.save(f'{OUT}/{"02-personal-budget-MISTAKES" if mistakes else "01-personal-budget-clean"}.xlsx')

# ---------------------------------------------------------------- loan
def loan():
    wb = openpyxl.Workbook(); inp = wb.active; inp.title = 'Inputs'
    rows = [('Loan amount', 250000), ('Annual interest rate', 0.065), ('Years', 30),
            ('Payments per year', 12), ('First payment date', datetime.date(2027, 1, 1))]
    for i, (k, v) in enumerate(rows, start=2):
        inp.cell(i, 1, k); inp.cell(i, 2, v)
    inp['B6'].number_format = 'yyyy-mm-dd'
    inp['A8'] = 'Payment per period'
    inp['B8'] = '=-PMT(AnnualRate/PerYear,Years*PerYear,LoanAmount)'
    for n, ref in [('LoanAmount', 'Inputs!$B$2'), ('AnnualRate', 'Inputs!$B$3'), ('Years', 'Inputs!$B$4'),
                   ('PerYear', 'Inputs!$B$5'), ('FirstPayment', 'Inputs!$B$6'), ('Payment', 'Inputs!$B$8')]:
        name(wb, n, ref)
    s = wb.create_sheet('Schedule')
    for i, h in enumerate(['No', 'Date', 'Begin balance', 'Payment', 'Interest', 'Principal',
                           'End balance', 'Cumulative interest'], start=1):
        s.cell(1, i, h)
    s['A2'] = 1; s['B2'] = '=FirstPayment'; s['C2'] = '=LoanAmount'
    s['D2'] = '=Payment'; s['E2'] = '=C2*AnnualRate/PerYear'; s['F2'] = '=D2-E2'
    s['G2'] = '=C2-F2'; s['H2'] = '=E2'
    for r in range(3, 362):
        s[f'A{r}'] = f'=A{r-1}+1'; s[f'B{r}'] = f'=EDATE(B{r-1},1)'; s[f'C{r}'] = f'=G{r-1}'
        s[f'D{r}'] = '=Payment'; s[f'E{r}'] = f'=C{r}*AnnualRate/PerYear'; s[f'F{r}'] = f'=D{r}-E{r}'
        s[f'G{r}'] = f'=C{r}-F{r}'; s[f'H{r}'] = f'=H{r-1}+E{r}'
    for r in range(2, 362): s[f'B{r}'].number_format = 'yyyy-mm-dd'
    sm = wb.create_sheet('Summary')
    sm['A1'] = 'Loan summary'
    sm['A3'] = 'Total paid'; sm['B3'] = '=SUM(Schedule!D2:D361)'
    sm['A4'] = 'Total interest'; sm['B4'] = '=SUM(Schedule!E2:E361)'
    sm['A5'] = 'Interest share of total'; sm['B5'] = '=B4/B3'
    sm['A6'] = 'Payoff date'; sm['B6'] = '=MAX(Schedule!B2:B361)'; sm['B6'].number_format = 'yyyy-mm-dd'
    sm['A7'] = 'Final balance (should be ~0)'; sm['B7'] = '=ROUND(Schedule!G361,2)'
    wb.save(f'{OUT}/03-loan-amortization-clean.xlsx')

# ---------------------------------------------------------------- gradebook
FIRST = ['Ava','Liam','Noah','Emma','Mia','Ethan','Zoe','Lucas','Aria','Mason','Ella','Leo','Chloe',
         'Owen','Nora','Eli','Ruby','Jack','Ivy','Sam','Maya','Finn','Lily','Theo','Grace']
def gradebook():
    wb = openpyxl.Workbook(); g = wb.active; g.title = 'Grades'
    w = wb.create_sheet('Weights'); sc = wb.create_sheet('Scale')
    for i, (k, v) in enumerate([('Homework', 0.25), ('Quizzes', 0.15), ('Midterm', 0.25), ('Final', 0.35)], start=2):
        w.cell(i, 1, k); w.cell(i, 2, v)
    w['A1'] = 'Category'; w['B1'] = 'Weight'
    sc['A1'] = 'Min score'; sc['B1'] = 'Letter'
    for i, (k, v) in enumerate([(0, 'F'), (60, 'D'), (70, 'C'), (80, 'B'), (90, 'A')], start=2):
        sc.cell(i, 1, k); sc.cell(i, 2, v)
    g['A1'] = 'Period 3 - Algebra II'
    hdr = ['Student'] + [f'HW{i}' for i in range(1, 7)] + ['Quiz1', 'Quiz2', 'Quiz3', 'Midterm', 'Final',
           'HW avg', 'Quiz avg', 'Weighted', 'Letter']
    for i, h in enumerate(hdr, start=1): g.cell(3, i, h)
    # students rows 4..28 (25 students); columns B..G HW, H..J quiz, K mid, L final, M..P calc
    for k, nm in enumerate(FIRST):
        r = 4 + k
        g.cell(r, 1, nm)
        skill = random.uniform(62, 97)
        if nm == 'Theo':      # transferred in: only one homework recorded so far
            vals = [88, None, None, None, None, None]
        else:
            vals = [min(100, round(skill + random.uniform(-12, 8))) for _ in range(6)]
        for j, v in enumerate(vals): g.cell(r, 2 + j, v)
        for j in range(3): g.cell(r, 8 + j, min(100, round(skill + random.uniform(-15, 10))))
        g.cell(r, 11, min(100, round(skill + random.uniform(-10, 8))))
        g.cell(r, 12, min(100, round(skill + random.uniform(-10, 8))))
        g.cell(r, 13, f'=AVERAGE(B{r}:G{r})')
        g.cell(r, 14, f'=AVERAGE(H{r}:J{r})')
        g.cell(r, 15, f'=M{r}*Weights!$B$2+N{r}*Weights!$B$3+K{r}*Weights!$B$4+L{r}*Weights!$B$5')
        g.cell(r, 16, f'=VLOOKUP(O{r},Scale!$A$2:$B$6,2,TRUE)')
    g['M12'] = '=AVERAGE(B12:F12)'                                   # skips HW6
    g['O18'] = '=M18*0.3+N18*Weights!$B$3+K18*Weights!$B$4+L18*Weights!$B$5'   # hardcoded weight
    g['A30'] = 'Class average'
    for c in 'MNO':
        g[f'{c}30'] = f'=AVERAGE({c}4:{c}27)'                        # misses last student (row 28)
    g['A31'] = 'Curve (hidden)'; g['O31'] = '=90-MAX(O4:O28)'
    g.row_dimensions[31].hidden = True
    g['A33'] = 'Top student'
    g['B33'] = '=INDEX(A4:A28,MATCH(MAX(O4:O28),O4:O28,0))'
    g['A34'] = 'Top student (XLOOKUP)'
    g['B34'] = '=XLOOKUP(MAX(O4:O28),O4:O28,A4:A28)'                 # patched to Excel style later
    wb.save(f'{OUT}/04-gradebook-MISTAKES.xlsx')

# ---------------------------------------------------------------- sales model
PRODUCTS = [('Trail backpack', 1200, 89), ('Water bottle', 5400, 24), ('Rain jacket', 800, 140),
            ('Headlamp', 2100, 35), ('Camp stove', 650, 110), ('Sleeping pad', 900, 75)]
def sales():
    wb = openpyxl.Workbook(); a = wb.active; a.title = 'Assumptions'
    rows = [('Quarterly unit growth', 0.06), ('Price increase per year', 0.03), ('COGS % of revenue', 0.42),
            ('Marketing % of revenue', 0.12), ('Fixed costs per quarter', 85000), ('Tax rate', 0.21),
            ('Shipping cost per unit', 4.5), ('Bonus pool % of net', 0.1)]
    a['A1'] = 'Assumption'; a['B1'] = 'Value'
    for i, (k, v) in enumerate(rows, start=2): a.cell(i, 1, k); a.cell(i, 2, v)
    pa = wb.create_sheet('Prices')
    pa['A1'] = 'Product'; pa['B1'] = 'Base price'
    for i, (p, u, pr) in enumerate(PRODUCTS, start=2): pa.cell(i, 1, p); pa.cell(i, 2, pr)
    qs = []
    for q in range(1, 5):
        s = wb.create_sheet(f'Q{q}'); qs.append(s)
        s['A1'] = f'Q{q} 2027 sales'
        for i, h in enumerate(['Product', 'Price', 'Units', 'Revenue', 'COGS', 'Gross profit'], start=1):
            s.cell(3, i, h)
        for k, (p, u, pr) in enumerate(PRODUCTS):
            r = 4 + k
            s.cell(r, 1, p)
            s.cell(r, 2, f'=Prices!B{2+k}')
            if q == 1: s.cell(r, 3, u)
            else: s.cell(r, 3, f"=ROUND(Q{q-1}!C{r}*(1+Assumptions!$B$2),0)")
            s.cell(r, 4, f'=B{r}*C{r}')
            s.cell(r, 5, f'=D{r}*Assumptions!$B$4')
            s.cell(r, 6, f'=D{r}-E{r}')
        s['A10'] = 'Total'
        for c in 'CDEF': s[f'{c}10'] = f'=SUM({c}4:{c}9)'
    qs[2]['E7'] = '=D7*Assumptions!$B$5'     # Q3 headlamp uses marketing % instead of COGS %
    sm = wb.create_sheet('Summary')
    sm['A1'] = '2027 Plan summary'
    labels = ['Revenue', 'COGS', 'Gross profit', 'Marketing', 'Fixed costs', 'Operating profit',
              'Bonus pool', 'Profit before tax', 'Tax', 'Net income']
    for i, h in enumerate(['Line'] + [f'Q{q}' for q in range(1, 5)] + ['Year'], start=1): sm.cell(3, i, h)
    for i, lab in enumerate(labels): sm.cell(4 + i, 1, lab)
    for q in range(1, 5):
        c = L(1 + q)
        sm[f'{c}4'] = f'=Q{q}!D10'
        sm[f'{c}5'] = f'=Q{q}!E10'
        sm[f'{c}6'] = f'={c}4-{c}5'
        sm[f'{c}7'] = f'={c}4*Assumptions!$B$5'
        sm[f'{c}8'] = '=Assumptions!$B$6'
        sm[f'{c}9'] = f'={c}6-{c}7-{c}8'
        sm[f'{c}10'] = f'=MAX(0,{c}13)*Assumptions!$B$9'   # bonus depends on net income...
        sm[f'{c}11'] = f'={c}9-{c}10'
        sm[f'{c}12'] = f'=MAX(0,{c}11)*Assumptions!$B$7'
        sm[f'{c}13'] = f'={c}11-{c}12'                       # ...which depends on bonus: circular
    for r in range(4, 14): sm[f'F{r}'] = f'=SUM(B{r}:E{r})'
    sm['A15'] = 'Units sold, all quarters (3D sum)'; sm['B15'] = "=SUM(Q1:Q4!C10)"
    sm['A16'] = 'Pick a quarter'; sm['B16'] = 'Q2'
    sm['A17'] = 'Revenue for picked quarter'; sm['B17'] = '=INDIRECT("\'"&B16&"\'!D10")'
    wb.save(f'{OUT}/05-sales-model-MISTAKES.xlsx')

# ---------------------------------------------------------------- inventory table
ITEMS = ['Copper wire 2mm', 'M4 bolts (100)', 'Hex nuts (100)', 'Solder spool', 'Heat shrink kit',
         'Zip ties (500)', 'LED strip 5m', 'USB-C cable', 'Breadboard', 'Resistor kit', 'Capacitor kit',
         'Jumper wires', 'Multimeter', 'Soldering tips', 'Flux pen', 'Wire stripper', 'Electrical tape',
         'Terminal blocks', 'Fuse assortment', 'Toggle switches']
def inventory():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Stock'
    hdr = ['SKU', 'Item', 'Qty', 'Unit cost', 'Value', 'Reorder?']
    for i, h in enumerate(hdr, start=1): ws.cell(1, i, h)
    for k, it in enumerate(ITEMS):
        r = 2 + k
        ws.cell(r, 1, f'SKU-{1001+k}'); ws.cell(r, 2, it)
        ws.cell(r, 3, random.randint(0, 140)); ws.cell(r, 4, round(random.uniform(1.5, 45), 2))
        ws.cell(r, 5, '=Inventory[[#This Row],[Qty]]*Inventory[[#This Row],[Unit cost]]')
        ws.cell(r, 6, '=IF(Inventory[[#This Row],[Qty]]<Reorder_Level,"Yes","")')
    end = 1 + len(ITEMS)
    t = Table(displayName='Inventory', ref=f'A1:F{end}')
    t.tableStyleInfo = TableStyleInfo(name='TableStyleMedium2', showRowStripes=True)
    ws.add_table(t)
    sm = wb.create_sheet('Summary')
    sm['A1'] = 'Reorder level'; sm['B1'] = 20
    name(wb, 'Reorder_Level', 'Summary!$B$1')
    sm['A3'] = 'Total stock value'; sm['B3'] = '=SUM(Inventory[Value])'
    sm['A4'] = 'Items to reorder'; sm['B4'] = '=COUNTIF(Inventory[Reorder?],"Yes")'
    sm['A5'] = 'Average unit cost'; sm['B5'] = '=AVERAGE(Inventory[Unit cost])'
    sm['A6'] = 'Most valuable line'; sm['B6'] = '=INDEX(Inventory[Item],MATCH(MAX(Inventory[Value]),Inventory[Value],0))'
    wb.save(f'{OUT}/06-inventory-table-clean.xlsx')

# ---------------------------------------------------------------- big model
def big():
    wb = openpyxl.Workbook(); d = wb.active; d.title = 'Transactions'
    hdr = ['ID', 'Region', 'Units', 'Unit price', 'Discount', 'Gross', 'Net', 'Tax', 'Total', 'Running total']
    for i, h in enumerate(hdr, start=1): d.cell(1, i, h)
    regions = ['North', 'South', 'East', 'West']
    N = 40000
    for r in range(2, N + 2):
        d.cell(r, 1, r - 1); d.cell(r, 2, regions[r % 4])
        d.cell(r, 3, random.randint(1, 50)); d.cell(r, 4, round(random.uniform(5, 200), 2))
        d.cell(r, 5, random.choice([0, 0, 0, 0.05, 0.1]))
        d.cell(r, 6, f'=C{r}*D{r}'); d.cell(r, 7, f'=F{r}*(1-E{r})'); d.cell(r, 8, f'=G{r}*Rates!$B$1')
        d.cell(r, 9, f'=G{r}+H{r}'); d.cell(r, 10, f'=I{r}' if r == 2 else f'=J{r-1}+I{r}')
    rt = wb.create_sheet('Rates'); rt['A1'] = 'Sales tax'; rt['B1'] = 0.0825
    s = wb.create_sheet('ByRegion')
    s['A1'] = 'Region'; s['B1'] = 'Units'; s['C1'] = 'Total sales'
    for i, rg in enumerate(regions, start=2):
        s.cell(i, 1, rg)
        s.cell(i, 2, f'=SUMIF(Transactions!$B$2:$B${N+1},A{i},Transactions!$C$2:$C${N+1})')
        s.cell(i, 3, f'=SUMIF(Transactions!$B$2:$B${N+1},A{i},Transactions!$I$2:$I${N+1})')
    s['A6'] = 'All'; s['B6'] = '=SUM(B2:B5)'; s['C6'] = '=SUM(C2:C5)'
    wb.save(f'{OUT}/07-big-model-200k-formulas.xlsx')

if __name__ == '__main__':
    import os; os.makedirs(OUT, exist_ok=True)
    budget(False); budget(True); loan(); gradebook(); sales(); inventory(); big()
    print('stage1 done')
