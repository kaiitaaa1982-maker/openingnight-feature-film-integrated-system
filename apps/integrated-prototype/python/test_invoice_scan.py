"""invoice_scan.read_invoice の試験。外部の道具（pdftoppm・tesseract）は差し替え、ページ数・向き・失敗の種類を確かめる。

`python -m unittest test_invoice_scan` を python/ で流す（test/invoice-scan.test.mjs が CI から呼ぶ）。
"""
import base64
import io
import json
import logging
import subprocess
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest import mock

from PIL import Image
from pypdf import PdfWriter
from reportlab.pdfgen import canvas

import cloud_extract_server
import invoice_scan
from invoice_scan import InvoiceReadError, read_invoice


# 壊れた PDF の読み込みで pypdf が出す警告は、期待した失敗の試験の邪魔なので出さない
logging.getLogger('pypdf').setLevel(logging.CRITICAL)


def text_pdf(pages):
    out = io.BytesIO()
    page = canvas.Canvas(out)
    for number in range(pages):
        page.drawString(72, 720, f'Total {1000 + number}')
        page.showPage()
    page.save()
    return out.getvalue()


def blank_pdf(pages, password=None):
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(200, 200)
    if password:
        writer.encrypt(password, 'owner', algorithm='AES-128')
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def image_bytes(fmt='PNG', size=(40, 20), mode='RGB', color='white', exif_orientation=None):
    out = io.BytesIO()
    kwargs = {}
    if exif_orientation:
        exif = Image.Exif()
        exif[0x0112] = exif_orientation
        kwargs['exif'] = exif
    Image.new(mode, size, color).save(out, fmt, **kwargs)
    return out.getvalue()


def done(stdout=b''):
    return subprocess.CompletedProcess([], 0, stdout=stdout, stderr=b'')


class TextPdf(unittest.TestCase):
    def test_text_pages_are_read_without_any_external_tool(self):
        with mock.patch('invoice_scan.subprocess.run') as run:
            result = read_invoice(text_pdf(2), '.pdf')
        run.assert_not_called()
        self.assertEqual(result['extractorVersion'], invoice_scan.EXTRACTOR_VERSION)
        self.assertEqual([p['method'] for p in result['pages']], ['text', 'text'])
        self.assertEqual([p['page'] for p in result['pages']], [1, 2])
        self.assertIn('Total 1000', result['pages'][0]['text'])

    def test_fifteen_pages_are_read_and_sixteen_are_refused_by_kind(self):
        self.assertEqual(len(read_invoice(text_pdf(15), '.pdf')['pages']), 15)
        for count in (16, 0):
            with self.subTest(count=count), mock.patch('invoice_scan.subprocess.run') as run:
                with self.assertRaises(InvoiceReadError) as caught:
                    read_invoice(blank_pdf(count), '.pdf')
                self.assertEqual(caught.exception.code, 'page_count')
                run.assert_not_called()


class PdfFailures(unittest.TestCase):
    def test_broken_file_is_unreadable(self):
        for raw in (b'%PDF-garbage', b'%PDF-1.4\n', b''):
            with self.subTest(raw=raw), self.assertRaises(InvoiceReadError) as caught:
                read_invoice(raw, '.pdf')
            self.assertEqual(caught.exception.code, 'unreadable')

    def test_password_protected_pdf_is_encrypted_but_owner_only_restriction_is_read(self):
        with self.assertRaises(InvoiceReadError) as caught:
            read_invoice(blank_pdf(1, password='secret'), '.pdf')
        self.assertEqual(caught.exception.code, 'encrypted')
        # 閲覧に空のパスワードで足りる（編集・印刷の制限だけを掛けた）請求書は、そのまま読める
        writer = PdfWriter()
        writer.add_blank_page(200, 200)
        writer.encrypt('', 'owner', algorithm='AES-128')
        out = io.BytesIO()
        writer.write(out)
        with mock.patch('invoice_scan.subprocess.run', return_value=done(b'ok')):
            self.assertEqual(read_invoice(out.getvalue(), '.pdf')['pages'][0]['text'], 'ok')


class Ocr(unittest.TestCase):
    def test_only_pages_without_text_are_rendered_and_recognized(self):
        writer = PdfWriter()
        writer.append(io.BytesIO(text_pdf(1)))
        writer.append(io.BytesIO(blank_pdf(1)))
        out = io.BytesIO()
        writer.write(out)
        calls = []

        def run(args, **kwargs):
            calls.append(args[0])
            return done(b'scanned' if args[0] == 'tesseract' else b'')

        with mock.patch('invoice_scan.subprocess.run', side_effect=run):
            result = read_invoice(out.getvalue(), '.pdf')
        self.assertEqual([p['method'] for p in result['pages']], ['text', 'ocr'])
        self.assertEqual(result['pages'][1]['text'], 'scanned')
        self.assertEqual(calls, ['pdftoppm', 'tesseract'])

    def test_renderer_and_recognizer_time_out_by_kind(self):
        for tool in ('pdftoppm', 'tesseract'):
            def run(args, _tool=tool, **kwargs):
                if args[0] == _tool:
                    raise subprocess.TimeoutExpired(args, 1)
                return done()
            with self.subTest(tool=tool), mock.patch('invoice_scan.subprocess.run', side_effect=run):
                with self.assertRaises(InvoiceReadError) as caught:
                    read_invoice(blank_pdf(1), '.pdf')
                self.assertEqual(caught.exception.code, 'timeout')

    def test_a_page_the_renderer_refuses_is_unreadable_but_a_broken_tool_is_not_typed(self):
        refused = subprocess.CalledProcessError(1, ['pdftoppm'])
        with mock.patch('invoice_scan.subprocess.run', side_effect=refused):
            with self.assertRaises(InvoiceReadError) as caught:
                read_invoice(blank_pdf(1), '.pdf')
        self.assertEqual(caught.exception.code, 'unreadable')
        # 道具が無い・OCR が異常終了した、は環境の故障。種類を付けずにそのまま投げ、呼び出し側のログに残す
        for error in (FileNotFoundError('tesseract'), subprocess.CalledProcessError(1, ['tesseract'])):
            def run(args, _error=error, **kwargs):
                if args[0] == 'tesseract':
                    raise _error
                return done()
            with self.subTest(error=type(error).__name__), mock.patch('invoice_scan.subprocess.run', side_effect=run):
                with self.assertRaises(type(error)) as caught:
                    read_invoice(blank_pdf(1), '.pdf')
                self.assertNotIsInstance(caught.exception, InvoiceReadError)

    def test_total_budget_stops_before_the_next_page_with_a_timeout(self):
        # 1ページ目は予算内、2ページ目の前で予算を超える
        with mock.patch('invoice_scan.time.monotonic', side_effect=[0, 0, invoice_scan.BUDGET_SECONDS + 1]):
            with self.assertRaises(InvoiceReadError) as caught:
                read_invoice(text_pdf(3), '.pdf')
        self.assertEqual(caught.exception.code, 'timeout')


class ImageFiles(unittest.TestCase):
    def read_saved(self, raw, ext, text=b'recognized'):
        """OCR に渡る画像を取り出す（tesseract は差し替え、渡された画像の形を記録する）。"""
        seen = {}

        def run(args, **kwargs):
            with Image.open(args[1]) as saved:
                seen.update(size=saved.size, mode=saved.mode, corner=saved.getpixel((0, 0)))
            return done(text)

        with mock.patch('invoice_scan.subprocess.run', side_effect=run):
            result = read_invoice(raw, ext)
        return result, seen

    def test_image_goes_through_ocr_as_one_page(self):
        result, seen = self.read_saved(image_bytes('PNG'), '.png')
        self.assertEqual(result['pages'], [{'page': 1, 'method': 'ocr', 'text': 'recognized'}])
        self.assertEqual(seen['size'], (40, 20))

    def test_exif_orientation_is_applied_before_recognition(self):
        # Orientation=6 は「表示するとき時計回りに90度回す」。横長 40x20 は縦長 20x40 として読まれる
        _, seen = self.read_saved(image_bytes('JPEG', exif_orientation=6), '.jpg')
        self.assertEqual(seen['size'], (20, 40))
        _, plain = self.read_saved(image_bytes('JPEG'), '.jpg')
        self.assertEqual(plain['size'], (40, 20))

    def test_transparent_background_becomes_white_paper(self):
        _, seen = self.read_saved(image_bytes('PNG', mode='RGBA', color=(0, 0, 0, 0)), '.png')
        self.assertEqual(seen['mode'], 'RGB')
        self.assertEqual(seen['corner'], (255, 255, 255))

    def test_large_image_is_refused_by_kind_before_any_work(self):
        with mock.patch.object(invoice_scan, 'MAX_PIXELS', 100), mock.patch('invoice_scan.subprocess.run') as run:
            with self.assertRaises(InvoiceReadError) as caught:
                read_invoice(image_bytes('PNG', size=(11, 10)), '.png')
            self.assertEqual(caught.exception.code, 'image_too_large')
            run.assert_not_called()
            # 上限ちょうどは読める
            run.return_value = done(b'ok')
            self.assertEqual(read_invoice(image_bytes('PNG', size=(10, 10)), '.png')['pages'][0]['text'], 'ok')

    def test_phone_camera_photos_fit_under_the_pixel_limit(self):
        # brain の D-072 決定8。スマホの標準の写真（24MP・48MP）は上限の内側で、Pillow の展開の歯止め（既定）より手前で断る
        for width, height in ((5712, 4284), (8064, 6048)):
            self.assertLessEqual(width * height, invoice_scan.MAX_PIXELS)
        self.assertLess(invoice_scan.MAX_PIXELS, Image.MAX_IMAGE_PIXELS)

    def test_decompression_bomb_is_refused_as_too_large_not_unreadable(self):
        # 開く前の段階で Pillow が拒む巨大な画像（展開すると何億画素になるもの）
        with mock.patch('invoice_scan.Image.open', side_effect=Image.DecompressionBombError('too many pixels')):
            with self.assertRaises(InvoiceReadError) as caught:
                read_invoice(image_bytes('PNG'), '.png')
        self.assertEqual(caught.exception.code, 'image_too_large')

    def test_files_that_are_not_images_or_are_cut_off_are_unreadable(self):
        whole = image_bytes('PNG', size=(200, 200), color='red')
        for raw in (b'not an image', b'', whole[:len(whole) // 2]):
            with self.subTest(size=len(raw)), mock.patch('invoice_scan.subprocess.run') as run:
                with self.assertRaises(InvoiceReadError) as caught:
                    read_invoice(raw, '.png')
                self.assertEqual(caught.exception.code, 'unreadable')
                run.assert_not_called()


class CloudServer(unittest.TestCase):
    """Container の /extract が、請求書の失敗の種類を応答に載せ、ほかの失敗には載せないこと。"""

    def post(self, payload):
        server = ThreadingHTTPServer(('127.0.0.1', 0), cloud_extract_server.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            request = urllib.request.Request(f'http://127.0.0.1:{server.server_address[1]}/extract',
                                             data=json.dumps(payload).encode(), headers={'content-type': 'application/json'})
            try:
                with urllib.request.urlopen(request, timeout=10) as response:
                    return response.status, json.load(response)
            except urllib.error.HTTPError as error:
                return error.code, json.load(error)
        finally:
            server.shutdown()
            server.server_close()

    def test_invoice_failures_carry_their_kind_and_other_failures_do_not(self):
        sent = lambda raw, name='x.pdf', **extra: {'name': name, 'base64': base64.b64encode(raw).decode(), **extra}
        status, body = self.post(sent(blank_pdf(16), purpose='invoice'))
        self.assertEqual((status, body['code']), (422, 'page_count'))
        self.assertIn('15', body['error'])
        status, body = self.post(sent(b'%PDF-garbage', purpose='invoice'))
        self.assertEqual((status, body['code']), (422, 'unreadable'))
        # 請求書以外の失敗には種類を付けない（呼び出し側が利用者向けの文にしてよい失敗と混ざらない）
        status, body = self.post({'name': 'a.csv', 'base64': '!!!'})
        self.assertEqual(status, 422)
        self.assertNotIn('code', body)
        status, body = self.post(sent(text_pdf(1), purpose='invoice'))
        self.assertEqual((status, body['extractorVersion']), (200, invoice_scan.EXTRACTOR_VERSION))


if __name__ == '__main__':
    unittest.main()
