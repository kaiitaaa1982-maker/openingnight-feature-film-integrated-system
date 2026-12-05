"""Read invoice pages. Render image-only PDF pages locally for Japanese OCR.

Failures that the file itself causes (too many pages, unreadable, encrypted, too large) raise
InvoiceReadError with a fixed code, so the caller can tell them from a broken environment.
Anything else (a missing tesseract, a crashed renderer) is left as it is and reaches the log.
"""
import io
import subprocess
import tempfile
import time
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError
from pypdf import PdfReader
from pypdf.errors import FileNotDecryptedError, PyPdfError, WrongPasswordError

# src/expenses/project-money/invoice-document.mjs の INVOICE_EXTRACTOR_VERSION と同じ値にする（test/invoice-scan.test.mjs が照らす）。
# 読み取りの結果を変える直しをしたら上げる。上げると、保管済みの読み取りは使われず、原本を選び直すと読み直される
EXTRACTOR_VERSION = 'invoice-pages-2'
MAX_PAGES = 15
# 画像の画素数の上限（brain の D-072 決定8）。スマホの標準の写真（24MP の 5712×4284 は 24,470,208画素）と、
# 48MP の写真（8064×6048 は 48,771,072画素）まで受ける。読む前に長辺 3000 に縮めるので、OCR の重さは上限で変わらない
MAX_PIXELS = 50_000_000
# 呼び出し側の待ち（Worker→Container は60秒、手元は invoice で60秒）より先に、こちらで区切って種類つきの失敗にする
BUDGET_SECONDS = 50


class InvoiceReadError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def _open_pdf(raw):
    try:
        pdf = PdfReader(io.BytesIO(raw))
        return pdf, len(pdf.pages)
    except (FileNotDecryptedError, WrongPasswordError):
        raise InvoiceReadError('encrypted', 'パスワード付きのPDFは読み取れません')
    except PyPdfError:
        raise InvoiceReadError('unreadable', 'PDFを開けません')


def _page_text(pdf, index):
    try:
        return pdf.pages[index].extract_text()
    except (FileNotDecryptedError, WrongPasswordError):
        raise InvoiceReadError('encrypted', 'パスワード付きのPDFは読み取れません')
    except PyPdfError:
        raise InvoiceReadError('unreadable', 'PDFのページを読めません')


def _flatten(img):
    """透過のある画像は白い紙に重ねる（そのまま RGB にすると透明な所が黒くなり、黒い文字が消える）。"""
    if img.mode in ('RGBA', 'LA', 'P'):
        rgba = img.convert('RGBA')
        paper = Image.new('RGB', rgba.size, 'white')
        paper.paste(rgba, mask=rgba.getchannel('A'))
        return paper
    return img.convert('RGB')


def _prepare_image(raw, path):
    try:
        with Image.open(io.BytesIO(raw)) as img:
            if img.width * img.height > MAX_PIXELS:
                raise InvoiceReadError('image_too_large', '画像が大きすぎます')
            # スマホで撮った JPEG は向きを EXIF で持つ。直さずに読むと横向きの文字が認識されない
            upright = ImageOps.exif_transpose(img)
            upright.thumbnail((3000, 3000))
            _flatten(upright).save(path)
    except InvoiceReadError:
        raise
    except Image.DecompressionBombError:
        raise InvoiceReadError('image_too_large', '画像が大きすぎます')
    except (UnidentifiedImageError, OSError, SyntaxError):
        raise InvoiceReadError('unreadable', '画像を開けません')


def _render_pdf_page(root, number):
    try:
        subprocess.run(['pdftoppm', '-f', str(number), '-l', str(number), '-singlefile',
                        '-scale-to', '2200', '-png', str(root / 'invoice.pdf'), str(root / 'page')],
                       capture_output=True, check=True, timeout=12)
    except subprocess.TimeoutExpired:
        raise InvoiceReadError('timeout', '読み取りが時間内に終わりませんでした')
    except subprocess.CalledProcessError:
        # 描画器が個々のPDFを拒んだ（壊れたページなど）。道具がない・動かないときは FileNotFoundError などで別に落ちる
        raise InvoiceReadError('unreadable', 'PDFのページを画像にできません')


def _ocr(path):
    try:
        return subprocess.run(['tesseract', str(path), 'stdout', '-l', 'jpn+eng'],
                              capture_output=True, check=True, timeout=18).stdout.decode()
    except subprocess.TimeoutExpired:
        raise InvoiceReadError('timeout', '読み取りが時間内に終わりませんでした')


def read_invoice(raw, ext, budget=BUDGET_SECONDS):
    started = time.monotonic()
    pages = []
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        pdf = None
        count = 1
        if ext == '.pdf':
            pdf, count = _open_pdf(raw)
            (root / 'invoice.pdf').write_bytes(raw)
        if not 1 <= count <= MAX_PAGES:
            raise InvoiceReadError('page_count', f'請求書は1〜{MAX_PAGES}ページで読み取れます')
        for i in range(count):
            if time.monotonic() - started > budget:
                raise InvoiceReadError('timeout', '読み取りが時間内に終わりませんでした')
            text = _page_text(pdf, i) if pdf else ''
            method = 'text'
            if not (text or '').strip():
                method = 'ocr'
                path = root / 'page.png'
                if pdf:
                    _render_pdf_page(root, i + 1)
                else:
                    _prepare_image(raw, path)
                text = _ocr(path)
            pages.append({'page': i + 1, 'method': method, 'text': (text or '')[:24000]})
    return {'pages': pages, 'extractorVersion': EXTRACTOR_VERSION}
