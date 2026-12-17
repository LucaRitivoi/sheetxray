"""Stage 3: make LibreOffice-recalculated files look like Excel wrote them.
- shared formulas (how Excel stores filled-down / filled-across formulas)
- Excel spellings (TRUE not TRUE(), 3D refs, _xlfn.XLOOKUP), no LibreOffice-only attributes
- very hidden sheet, circular-reference cells cached as 0 (as Excel does with iteration off)"""
import re, sys, zipfile, os, shutil

SHEETPFX = re.compile(r"(?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)(?::(?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*))?!")
REF = re.compile(r"(?<![A-Za-z0-9_.\]\[])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(\[!])")

def colnum(s):
    n = 0
    for ch in s: n = n * 26 + ord(ch) - 64
    return n

def code_parts(f):
    """split on string literals; yields (is_code, text)"""
    parts = f.split('"')
    return [(i % 2 == 0, p) for i, p in enumerate(parts)]

def normalize(f, row, col):
    out = []
    for is_code, p in code_parts(f):
        if not is_code: out.append('"' + p + '"'); continue
        # protect sheet prefixes so 'Q1' in Q1!A1 isn't read as a cell
        prefixes = []
        def keep(m):
            prefixes.append(m.group(0)); return f'\x00{len(prefixes)-1}\x00'
        p2 = SHEETPFX.sub(keep, p)
        def rc(m):
            ca, c, ra, r = m.groups()
            cs = f'C{colnum(c)}' if ca else f'C[{colnum(c)-col}]'
            rs = f'R{r}' if ra else f'R[{int(r)-row}]'
            return rs + cs
        p2 = REF.sub(rc, p2)
        p2 = re.sub('\x00(\\d+)\x00', lambda m: prefixes[int(m.group(1))], p2)
        out.append(p2)
    return ''.join(out)

CELL = re.compile(r'<c r="([A-Z]+)(\d+)"([^>]*?)(?:/>|>(.*?)</c>)', re.S)

def make_shared(xml):
    cells = {}   # (row,col) -> dict
    for m in CELL.finditer(xml):
        inner = m.group(4) or ''
        fm = re.match(r'<f>(.*?)</f>', inner, re.S)
        if not fm: continue
        r, c = int(m.group(2)), colnum(m.group(1))
        cells[(r, c)] = dict(span=m.span(), formula=fm.group(1), inner=inner, attrs=m.group(3),
                             addr=m.group(1) + m.group(2), norm=normalize(fm.group(1), r, c))
    used, groups = set(), []
    def runs(keyfn, order):
        for k in sorted(cells, key=order):
            if k in used: continue
            run = [k]
            while True:
                nxt = keyfn(run[-1])
                if nxt in cells and nxt not in used and cells[nxt]['norm'] == cells[k]['norm']: run.append(nxt)
                else: break
            if len(run) >= 2:
                used.update(run); groups.append(run)
    runs(lambda rc: (rc[0] + 1, rc[1]), lambda rc: (rc[1], rc[0]))   # vertical first
    runs(lambda rc: (rc[0], rc[1] + 1), lambda rc: (rc[0], rc[1]))   # then horizontal
    edits = []
    for si, run in enumerate(groups):
        first, last = cells[run[0]], cells[run[-1]]
        for i, k in enumerate(run):
            cdat = cells[k]
            if i == 0:
                newf = f'<f t="shared" ref="{first["addr"]}:{last["addr"]}" si="{si}">{cdat["formula"]}</f>'
            else:
                newf = f'<f t="shared" si="{si}"/>'
            inner = re.sub(r'<f>.*?</f>', lambda _m: newf, cdat['inner'], count=1, flags=re.S)
            edits.append((cdat['span'], f'<c r="{cdat["addr"]}"{cdat["attrs"]}>{inner}</c>'))
    out, pos = [], 0
    for (a, b), txt in sorted(edits):
        out.append(xml[pos:a]); out.append(txt); pos = b
    out.append(xml[pos:])
    return ''.join(out), len(groups), sum(len(g) for g in groups)

def excelify_formulas(xml):
    xml = xml.replace(' aca="false"', '').replace(' aca="true"', '')
    def fix(m):
        t = m.group(2)
        t = re.sub(r'\bTRUE\(\)', 'TRUE', t); t = re.sub(r'\bFALSE\(\)', 'FALSE', t)
        t = re.sub(r'(Q1:Q4!)([A-Z]+\d+):\2\b', r'\1\2', t)   # Excel writes Q1:Q4!C10
        return m.group(1) + t + m.group(3)
    return re.sub(r'(<f[^>]*>)(.*?)(</f>)', fix, xml, flags=re.S)

def sheet_files(z):
    """map sheet name -> xml path via workbook.xml + rels"""
    wb = z.read('xl/workbook.xml').decode()
    rels = z.read('xl/_rels/workbook.xml.rels').decode()
    rid2t = dict(re.findall(r'Id="(rId\d+)"[^>]*Target="([^"]+)"', rels))
    rid2t.update({a: b for b, a in re.findall(r'Target="([^"]+)"[^>]*Id="(rId\d+)"', rels)})
    out = {}
    for nm, rid in re.findall(r'<sheet name="([^"]+)"[^>]*r:id="(rId\d+)"', wb):
        t = rid2t[rid]; out[nm] = 'xl/' + t if not t.startswith('/') else t[1:]
    return out

def process(src, dst, shared=True, patches=None):
    zin = zipfile.ZipFile(src)
    files = {n: zin.read(n) for n in zin.namelist()}
    sheets = sheet_files(zin)
    stats = []
    for nm, path in sheets.items():
        xml = files[path].decode()
        xml = excelify_formulas(xml)
        if patches and nm in patches: xml = patches[nm](xml)
        if shared:
            xml, g, n = make_shared(xml); stats.append(f'{nm}: {n} cells in {g} shared groups')
        files[path] = xml.encode()
    if patches and '__workbook__' in patches:
        files['xl/workbook.xml'] = patches['__workbook__'](files['xl/workbook.xml'].decode()).encode()
    with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as zout:
        for n in zin.namelist(): zout.writestr(n, files[n])
    return stats

def set_cell(xml, addr, new_inner, t=None):
    m = re.search(rf'<c r="{addr}"([^>]*?)(?:/>|>(.*?)</c>)', xml, re.S)
    attrs = m.group(1)
    if t is not None:
        attrs = re.sub(r' t="[^"]*"', '', attrs) + f' t="{t}"'
    return xml[:m.start()] + f'<c r="{addr}"{attrs}>{new_inner}</c>' + xml[m.end():]

def cached(xml, addr):
    m = re.search(rf'<c r="{addr}"[^>]*>.*?<v>(.*?)</v>', xml, re.S)
    return m.group(1) if m else None

if __name__ == '__main__':
    S2, S3 = 'stage2', 'pack'
    shutil.rmtree(S3, ignore_errors=True); os.makedirs(S3)
    import openpyxl
    def gradebook_patch(xml):
        # XLOOKUP: Excel stores it with the _xlfn. prefix; cached value = top student's name
        top = openpyxl.load_workbook(f'{S2}/04-gradebook-MISTAKES.xlsx', data_only=True)['Grades']['B33'].value
        return set_cell(xml, 'B34', f'<f>_xlfn.XLOOKUP(MAX(O4:O28),O4:O28,A4:A28)</f><v>{top}</v>', t='str')
    def very_hidden(name):
        def f(wb):
            tag = re.search(rf'<sheet name="{name}"[^>]*>', wb).group(0)
            new = re.sub(r' state="[^"]*"', '', tag).replace(f'<sheet name="{name}"', f'<sheet name="{name}" state="veryHidden"')
            return wb.replace(tag, new)
        return f
    def circular_zero(xml):
        # Excel (iteration off) keeps circular cells at 0; LibreOffice wrote #VALUE!
        return re.sub(r'(<c r="[A-Z]+\d+"[^>]*?) t="e"([^>]*>(?:<f[^>]*>.*?</f>|<f[^>]*/>))<v>#VALUE!</v>',
                      r'\1 t="n"\2<v>0</v>', xml, flags=re.S)
    jobs = [
        ('01-personal-budget-clean.xlsx', True, None),
        ('02-personal-budget-MISTAKES.xlsx', True, None),
        ('03-loan-amortization-clean.xlsx', True, None),
        ('04-gradebook-MISTAKES.xlsx', True, {'Grades': gradebook_patch, '__workbook__': very_hidden('Weights')}),
        ('05-sales-model-MISTAKES.xlsx', True, {'Summary': circular_zero}),
        ('06-inventory-table-clean.xlsx', False, None),
        ('07-big-model-200k-formulas.xlsx', True, None),
    ]
    for f, sh, p in jobs:
        st = process(f'{S2}/{f}', f'{S3}/{f}', shared=sh, patches=p)
        print(f, '|', '; '.join(st))
