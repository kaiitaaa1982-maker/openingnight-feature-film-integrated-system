"""道路使用の申請書（警視庁の様式に文字を重ねる。正本・副本の2ページ）と略図（A4 横）の PDF を作る。

欄と略図の中身は JS の road-use-application-model.mjs が決め、ここは描くだけにする（brain の D-070。AI を通さない）。
欄の座標は会社ルートのスキル「道路使用許可申請」の fill_form.py と同じ（pdftotext -bbox の上からの値）。
様式は python/forms/road-use-application-style.pdf（警視庁が配る、バーコード入りの空の様式）をそのまま使い、作り直さない。

入出力: render(request) -> {'application': base64, 'sketch': base64, 'font': 'embedded'|'cid'}
  request = {'fields': {...fill_form.py の1件...}, 'drawing': {...sketchDrawing の形...}}
コマンド: 標準入力に request の JSON、標準出力に結果の JSON（手元の試作のサーバーと試験が使う）
"""
import base64, hashlib, io, json, math, os, sys

from pypdf import PdfReader, PdfWriter
from reportlab.lib.colors import Color, HexColor, white
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

HERE = os.path.dirname(os.path.abspath(__file__))
FORM = os.path.join(HERE, 'forms', 'road-use-application-style.pdf')
FORM_SHA256 = 'c4cdf13e05e88aac83fd2f018820e335c7ec232385ca356a899ce118953956f5'
FORM_W, H = 595.22, 842.0
# 埋め込める日本語の書体（Container は fonts-ipafont-gothic を入れる）。無ければ PDF の標準の日本語の書体（埋め込まない）にする
FONT_PATHS = ['/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf', '/usr/share/fonts/truetype/ipafont-gothic/ipag.ttf',
              '/usr/share/fonts/truetype/fonts-japanese-gothic.ttf']
INK, RED, GRAY = HexColor('#111111'), HexColor('#b3261e'), HexColor('#5e5850')
MAX_IMAGE_BYTES = 4_000_000
_FONT = None
# 意図して断る理由（枠に収まらない・様式が違うなど）。受け口はこの頭の付いた文だけを画面に出し、ほかの例外の文（場所の道・内部の文）は出さない
REASON_PREFIX = '[road-use] '


class DocumentError(ValueError):
    def __str__(self):
        return REASON_PREFIX + super().__str__()


def font():
    global _FONT
    if _FONT:
        return _FONT
    path = os.environ.get('ON_JP_FONT') or next((p for p in FONT_PATHS if os.path.exists(p)), None)
    if path:
        pdfmetrics.registerFont(TTFont('JP', path))
        _FONT = ('JP', 'embedded')
    else:
        pdfmetrics.registerFont(UnicodeCIDFont('HeiseiKakuGo-W5'))
        _FONT = ('HeiseiKakuGo-W5', 'cid')
    return _FONT


def text(value, limit=400):
    value = '' if value is None else str(value)
    if len(value) > limit:
        raise DocumentError('文字が多すぎます')
    return value


def put(c, x, ytop, value, size=9):
    c.setFont(font()[0], size)
    c.drawString(x, H - ytop - size, text(value))


def box(c, x, ytop, w, h, value, size=8.5, min_size=6):
    """幅 w・高さ h の枠に収まるまで文字を小さくして折り返す。収まらなければ止める（黙って切らない）"""
    name = font()[0]
    value = text(value)
    while size >= min_size:
        lines = []
        for para in value.split('\n'):
            cur = ''
            for ch in para:
                if pdfmetrics.stringWidth(cur + ch, name, size) > w:
                    lines.append(cur)
                    cur = ch
                else:
                    cur += ch
            lines.append(cur)
        if len(lines) * size * 1.15 <= h:
            break
        size -= 0.5
    if size < min_size:
        raise DocumentError('文字が多すぎて様式の枠に収まりません: ' + value[:20])
    c.setFont(name, size)
    y = ytop + (h - len(lines) * size * 1.15) / 2
    for line in lines:
        c.drawString(x, H - y - size, line)
        y += size * 1.15


def form_overlay(s):
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(FORM_W, H), invariant=1)
    y, m, d = s['date']
    put(c, 392, 119, '令和' + y, 9); put(c, 446, 119, m, 9); put(c, 489, 119, d, 9)
    c.setFont(font()[0], 10); c.drawRightString(135, H - 135 - 10, text(s['station'], 40))
    box(c, 342, 147, 200, 16, s.get('address', ''), 8)
    box(c, 342, 164, 200, 16, s.get('applicant', ''), 8)
    box(c, 342, 180, 200, 16, s.get('name', ''), 9)
    vx, vw = 172, 345
    box(c, vx, 203, vw, 32, s['purpose'])
    box(c, vx, 237, vw, 32, s['place'])
    p = s['period']
    for x, v in zip([186, 233, 265, 296], ['令和' + p['from'][0]] + p['from'][1:]):
        put(c, x, 282, v, 9)
    for x, v in zip([353, 400, 432, 464], ['令和' + p['to'][0]] + p['to'][1:]):
        put(c, x, 282, v, 9)
    if p.get('note'):
        put(c, vx, 294, p['note'], 6.5)
    box(c, vx, 305, vw, 32, s['method'])
    box(c, vx, 339, vw, 32, s['attach'])
    box(c, 172, 374, 345, 30, s.get('lead_address', ''), 8.5)
    box(c, 172, 408, 200, 30, s.get('lead_name', ''), 9.5)
    box(c, 425, 408, 92, 30, s.get('lead_tel', ''), 8.5)
    c.save()
    buf.seek(0)
    return PdfReader(buf).pages[0]


def application_pdf(fields):
    with open(FORM, 'rb') as f:
        raw = f.read()
    if hashlib.sha256(raw).hexdigest() != FORM_SHA256:
        raise DocumentError('様式のファイルが警視庁の様式と違います')
    overlay = form_overlay(fields)
    out = PdfWriter()
    for _ in range(2):  # 正本・副本（窓口の指示 2）
        page = PdfReader(io.BytesIO(raw)).pages[0]
        page.merge_page(overlay)
        out.add_page(page)
    buf = io.BytesIO()
    out.write(buf)
    return buf.getvalue()


def image_reader(image):
    if not image:
        return None
    if image.get('mimeType') not in ('image/png', 'image/jpeg'):
        raise DocumentError('地図の絵は PNG か JPEG です')
    raw = base64.b64decode(image.get('base64', ''), validate=True)
    if not raw or len(raw) > MAX_IMAGE_BYTES:
        raise DocumentError('地図の絵が大きすぎます')
    return ImageReader(io.BytesIO(raw))


def right_column(c, d, name, rx, rw, top, scale, draw):
    """略図の右の欄（撮影の概要・寸法・カメラと被写体・注意事項・出す前に確かめる所）。draw=False は描かずに下端の y だけを返す"""
    y = top

    def heading(label):
        nonlocal y
        size = 10.5 * scale
        if draw:
            c.setFillColor(INK); c.setFont(name, size); c.drawString(rx, y - size, label)
        y -= 18 * scale

    def wrapped(value, size=8.5, color=INK, indent=0):
        nonlocal y
        size *= scale
        if draw:
            c.setFillColor(color); c.setFont(name, size)
        cur = ''
        for ch in text(value, 1000):
            if pdfmetrics.stringWidth(cur + ch, name, size) > rw - indent:
                if draw:
                    c.drawString(rx + indent, y - size, cur)
                y -= size * 1.35; cur = ch
            else:
                cur += ch
        if draw:
            c.drawString(rx + indent, y - size, cur)
        y -= size * 1.35

    if d.get('overview'):
        heading('撮影の概要')
        for line in d['overview']:
            line = text(line, 400)
            wrapped(line, color=RED if '未確認' in line else INK)
        y -= 6 * scale
    heading('寸法（現地で測る）')
    row_h = 18 * scale
    for row in d.get('dimensions', []):
        if draw:
            c.setLineWidth(0.6); c.setStrokeColor(INK)
            c.rect(rx, y - row_h, rw, row_h, stroke=1, fill=0)
            c.line(rx + rw * 0.55, y - row_h, rx + rw * 0.55, y)
            c.setFillColor(INK); c.setFont(name, 8.5 * scale); c.drawString(rx + 4, y - row_h * 0.7, text(row['label'], 40))
            if row.get('value'):
                c.drawString(rx + rw * 0.55 + 4, y - row_h * 0.7, text(row['value'], 40))
        y -= row_h
    y -= 10 * scale
    heading('カメラ・被写体の位置')
    if d.get('marks'):
        wrapped('□ カメラ（矢印は向き）　○ 被写体（人が地図に置いた位置）')
        for mark in d['marks']:
            wrapped(mark.get('text') or mark.get('label', ''), indent=8)
    else:
        wrapped('未確認（人が依頼の地図に印を置くか、略図に手で描く）', color=RED)
    y -= 6 * scale
    heading('注意事項')
    for note in d.get('notes', []):
        wrapped('・' + note)
    y -= 6 * scale
    if d.get('checks'):
        heading('出す前に人が確かめる所')
        for check in d['checks']:
            wrapped('□ ' + check, size=8, color=RED)
    return y


def draw_map(c, d, name, left, top, max_w, max_h, with_marks=True, caption='線と区間の番号は地図から（目安）。寸法は現地で測った値を右の表に書く'):
    """地図（絵があれば絵、無ければ白い地に線）と区間の番号・印・方位・縮尺・出典を描く。→ (幅, 高さ, 下端)"""
    fw, fh = float(d['frame']['width']), float(d['frame']['height'])
    k = min(max_w / fw, max_h / fh)
    mw, mh = fw * k, fh * k
    bottom = top - mh

    def at(p):  # 地図の画素 → PDF の座標
        return left + p[0] * k, top - p[1] * k

    reader = image_reader(d.get('image'))
    if reader:
        c.drawImage(reader, left, bottom, mw, mh)
    for line in d.get('polylines', []):
        if len(line) < 2:
            continue
        path = c.beginPath()
        path.moveTo(*at(line[0]))
        for p in line[1:]:
            path.lineTo(*at(p))
        c.setStrokeColor(RED); c.setLineWidth(5); c.setLineCap(2); c.setLineJoin(0)
        c.drawPath(path, stroke=1, fill=0)
    for section in d.get('sections', []):
        for p in (section['start'], section['end']):
            x, y = at(p)
            c.setFillColor(INK); c.setStrokeColor(white); c.setLineWidth(1.5)
            c.circle(x, y, 3.5, stroke=1, fill=1)
        sx, sy = at(section['start'])
        lx, ly = min(left + mw - 22, max(left + 3, sx + 6)), min(top - 22, max(bottom + 3, sy + 6))
        c.setFillColor(white); c.setStrokeColor(INK); c.setLineWidth(1)
        c.rect(lx, ly, 19, 19, stroke=1, fill=1)
        c.setFillColor(INK); c.setFont(name, 13)
        c.drawCentredString(lx + 9.5, ly + 4.5, text(section['label'], 8))
    for mark in (d.get('marks', []) if with_marks else []):
        x, y = at(mark['at'])
        c.setStrokeColor(INK); c.setLineWidth(1.2); c.setFillColor(white)
        if mark.get('kind') == 'camera':
            heading = mark.get('heading')
            if isinstance(heading, int) and 0 <= heading <= 359:  # 向き（北が0・時計回り）の矢印
                rad = math.radians(heading)
                dx, dy = math.sin(rad), math.cos(rad)
                c.setStrokeColor(INK); c.setLineWidth(1.6)
                c.line(x + dx * 7, y + dy * 7, x + dx * 26, y + dy * 26)
                tip = c.beginPath(); tip.moveTo(x + dx * 30, y + dy * 30)
                tip.lineTo(x + dx * 22 - dy * 4, y + dy * 22 + dx * 4); tip.lineTo(x + dx * 22 + dy * 4, y + dy * 22 - dx * 4); tip.close()
                c.setFillColor(INK); c.drawPath(tip, stroke=0, fill=1); c.setFillColor(white)
            c.rect(x - 6, y - 6, 12, 12, stroke=1, fill=1)
        else:
            c.circle(x, y, 6, stroke=1, fill=1)
        label = text(mark.get('label', ''), 20)
        lw = pdfmetrics.stringWidth(label, name, 8)
        c.setFillColor(white); c.rect(x + 7, y - 5, lw + 2, 10, stroke=0, fill=1)  # 線と重なっても読めるよう白い地を敷く
        c.setFillColor(INK); c.setFont(name, 8)
        c.drawString(x + 8, y - 3, label)
    # 方位（上が北）
    nx, ny = left + mw - 22, top - 14
    c.setFillColor(white); c.setStrokeColor(INK); c.setLineWidth(0.8)
    c.rect(nx - 12, ny - 34, 24, 38, stroke=1, fill=1)
    c.setFillColor(INK)
    path = c.beginPath(); path.moveTo(nx, ny); path.lineTo(nx + 7, ny - 20); path.lineTo(nx, ny - 15); path.lineTo(nx - 7, ny - 20); path.close()
    c.drawPath(path, stroke=0, fill=1)
    c.setFont(name, 9); c.drawCentredString(nx, ny - 31, 'N')
    bar = d.get('scaleBar')
    if bar:
        bx, by, blen = left + 10, top - 26, float(bar['px']) * k
        c.setFillColor(white); c.rect(bx - 6, by - 8, blen + 48, 22, stroke=1, fill=1)
        c.setStrokeColor(INK); c.setLineWidth(2); c.line(bx, by, bx + blen, by)
        c.setLineWidth(1.2); c.line(bx, by - 5, bx, by + 5); c.line(bx + blen, by - 5, bx + blen, by + 5)
        c.setFillColor(INK); c.setFont(name, 8); c.drawString(bx + blen + 5, by - 3, '%sm' % bar['meters'])
    c.setStrokeColor(INK); c.setLineWidth(0.8); c.rect(left, bottom, mw, mh, stroke=1, fill=0)
    c.setFillColor(GRAY); c.setFont(name, 8)
    c.drawString(left, bottom - 13, caption)
    if d.get('attribution'):
        c.setFillColor(INK); c.drawRightString(left + mw, bottom - 13, text(d['attribution'], 40))
    return mw, mh, bottom


def sketch_pdf(d):
    """A4 横。左に地図（絵があれば絵の上、無ければ白い地に線）、右に寸法の表・注意事項・カメラと被写体・人が確かめる所"""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(842.0, 595.0), invariant=1)
    c.setTitle('略図')
    draw_sketch(c, d)
    c.save()
    return buf.getvalue()


def draw_sketch(c, d):
    """略図の1ページを描いて改ページする"""
    name = font()[0]
    page_w, page_h = 842.0, 595.0
    c.setFillColor(INK)
    # 題は1行に収まるまで縮め（15〜10pt）、それでも長ければ 10pt の2行に折る。2行に収まらなければ止める（はみ出させない）
    title, title_w = '略図　' + text(d.get('title', ''), 130), page_w - 56
    size = 15.0
    while size > 10 and pdfmetrics.stringWidth(title, name, size) > title_w:
        size -= 0.5
    lines, cur = [], ''
    for ch in title:
        if pdfmetrics.stringWidth(cur + ch, name, size) > title_w:
            lines.append(cur); cur = ch
        else:
            cur += ch
    lines.append(cur)
    if len(lines) > 2:
        raise DocumentError('略図の題（場所）が長すぎます')
    c.setFont(name, size)
    for index, line in enumerate(lines):
        c.drawString(28, page_h - 40 + (6 if len(lines) == 2 else 0) - index * (size + 2), line)
    left, top = 28.0, page_h - 58.0
    mw, mh, bottom = draw_map(c, d, name, left, top, 540.0, 470.0)

    # 右の欄。収まるまで文字を小さくし（1.0〜0.6 倍）、それでも紙の下に届くなら止める（黙って紙の外へ出さない）
    rx, rw = left + mw + 18, page_w - (left + mw + 18) - 24
    for scale in (1.0, 0.9, 0.8, 0.7, 0.6):
        if right_column(c, d, name, rx, rw, top, scale, draw=False) >= 20:
            break
    else:
        raise DocumentError('略図の右の欄に収まりません。注意事項か使うシーンを減らしてください')
    right_column(c, d, name, rx, rw, top, scale, draw=True)
    c.showPage()


def fit_lines(value, name, width, size, min_size, max_lines):
    """幅に収まるまで文字を小さくし、max_lines 行に折る。収まらなければ止める（黙って切らない）"""
    while size >= min_size:
        lines, cur = [], ''
        for ch in value:
            if pdfmetrics.stringWidth(cur + ch, name, size) > width:
                lines.append(cur); cur = ch
            else:
                cur += ch
        lines.append(cur)
        if len(lines) <= max_lines:
            return lines, size
        size -= 1
    raise DocumentError('住所が長すぎて航空写真のページに収まりません')


def draw_aerial(c, d, address):
    """一式の2: A4 横。上にメインの地点の住所を大きく、下に航空写真（無ければ白い地）と線・区間の番号・方位・縮尺。カメラと被写体の印は略図に描く"""
    name = font()[0]
    page_w, page_h = 842.0, 595.0
    c.setFillColor(GRAY); c.setFont(name, 9)
    c.drawString(28, page_h - 30, '航空写真（赤い線が道路を使う範囲。①②は区間の番号）')
    lines, size = fit_lines('メインの地点：' + text(address, 200), name, page_w - 56, 20.0, 11.0, 2)
    c.setFillColor(INK); c.setFont(name, size)
    y = page_h - 36
    for line in lines:
        y -= size + 4
        c.drawString(28, y, line)
    top = y - 12
    mw, mh, bottom = draw_map(c, d, name, 28.0, top, page_w - 56, top - 40, with_marks=False, caption='線と区間の番号は地図から（目安）。寸法は略図に書く')
    pin = d.get('pin')
    fw, fh = float(d['frame']['width']), float(d['frame']['height'])
    if pin and 0 <= pin[0] <= fw and 0 <= pin[1] <= fh:  # メインの地点の印（黒い丸に白い縁）。地図の外なら描かない
        k = min((page_w - 56) / float(d['frame']['width']), (top - 40) / float(d['frame']['height']))
        x, y = 28.0 + pin[0] * k, top - pin[1] * k
        c.setFillColor(INK); c.setStrokeColor(white); c.setLineWidth(2)
        c.circle(x, y, 6, stroke=1, fill=1)
    c.showPage()


def script_pages(scripts):
    """一式の4: 台本の原本から使うシーンの頁を選ぶ。→ (頁の並び, 抜けなかった物 [{page} か {unreadable: True}])。
    原本が読めない・鍵が開かないときは、その台本の抜粋だけを諦める（一式は作る。人が確かめる所に出す）"""
    pages, skipped = [], []
    for script in scripts or []:
        try:
            reader = PdfReader(io.BytesIO(base64.b64decode(script.get('base64', ''), validate=True)))
            if reader.is_encrypted and not reader.decrypt(''):
                raise ValueError('encrypted')
            count = len(reader.pages)
        except Exception:
            skipped.append({'unreadable': True})
            continue
        for page in script.get('pages', []):
            if isinstance(page, int) and 1 <= page <= count:
                pages.append(reader.pages[page - 1])
            else:
                skipped.append({'page': page})
    return pages, skipped


def skipped_checks(skipped):
    """抜けなかった台本の頁を、略図の「出す前に人が確かめる所」の文にする（受け口の excerptChecks と同じ文）"""
    checks = []
    if any(s.get('unreadable') for s in skipped):
        checks.append('台本の原本を読めなかった（鍵が掛かっているか、PDF でない）。頁を手で付ける')
    missing = [str(s['page']) for s in skipped if 'page' in s]
    if missing:
        checks.append('台本の原本に無い頁があった（%s）。抜粋の頁を確かめる' % '・'.join(missing))
    return checks


def package_pdf(fields, drawing, package):
    """窓口へ出す一式（1 申請書の表紙・2 航空写真と住所・3 略図・4 台本の抜粋）を1つの PDF に。2部印刷して出すので表紙は1ページ。
    台本の頁を先に選び、抜けた物は略図の確かめる所に足し、表紙の添付書類は実際に入れた書類にする。航空写真と略図は同じ canvas で描き、地図の絵を1回だけ埋め込む"""
    with open(FORM, 'rb') as f:
        raw = f.read()
    if hashlib.sha256(raw).hexdigest() != FORM_SHA256:
        raise DocumentError('様式のファイルが警視庁の様式と違います')
    pages, skipped = script_pages(package.get('scripts'))
    attach = package.get('attachWithScript') if pages else package.get('attachPlain')
    out = PdfWriter()
    cover = PdfReader(io.BytesIO(raw)).pages[0]
    cover.merge_page(form_overlay({**fields, 'attach': text(attach or fields.get('attach', ''), 40)}))
    out.add_page(cover)
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(842.0, 595.0), invariant=1)
    c.setTitle('航空写真・略図')
    draw_aerial(c, package.get('aerial') or drawing, package.get('address', ''))
    draw_sketch(c, {**drawing, 'checks': list(drawing.get('checks') or []) + skipped_checks(skipped)})
    c.save()
    for page in PdfReader(io.BytesIO(buf.getvalue())).pages:
        out.add_page(page)
    for page in pages:
        out.add_page(page)
    result = io.BytesIO()
    out.write(result)
    return result.getvalue(), skipped


def render(request):
    if not isinstance(request, dict) or not isinstance(request.get('fields'), dict) or not isinstance(request.get('drawing'), dict):
        raise DocumentError('書類の中身を確認してください')
    application = application_pdf(request['fields'])
    sketch = sketch_pdf(request['drawing'])
    result = {'application': base64.b64encode(application).decode('ascii'), 'sketch': base64.b64encode(sketch).decode('ascii'), 'font': font()[1]}
    if isinstance(request.get('package'), dict):
        package, skipped = package_pdf(request['fields'], request['drawing'], request['package'])
        result['package'] = base64.b64encode(package).decode('ascii')
        result['skippedPages'] = skipped
    return result


if __name__ == '__main__':
    try:
        result = render(json.loads(sys.stdin.read()))
    except Exception as error:  # 手元のサーバーへ1行の誤りで返す
        result = {'error': str(error)}
    sys.stdout.write(json.dumps(result, ensure_ascii=False))
