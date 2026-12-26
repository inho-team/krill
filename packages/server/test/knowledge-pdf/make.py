# Makes the PDFs for the knowledge reading tests: python3 make.py (reportlab, pillow)
# Fonts are not embedded in the files. This avoids font licenses and keeps the files small.
from io import BytesIO
from pathlib import Path

from PIL import Image
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.pdfencrypt import StandardEncryption
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle

here = Path(__file__).parent
FONT = 'HYSMyeongJo-Medium'
pdfmetrics.registerFont(UnicodeCIDFont(FONT))


def page(name, **more):
    c = canvas.Canvas(str(here / name), pagesize=A4, invariant=1, **more)
    c.setFont(FONT, 12)
    return c


c = page('korean.pdf')
c.drawString(60, 780, '글꼴을 넣지 않은 문서다. 배포 절차와 환불 절차를 적는다.')
c.showPage()
c.setFont(FONT, 12)
# Lines broken in the middle of a word, and a line with a trailing space.
for i, line in enumerate(['둘째 쪽에는 결재 문서와 회의에서 정', '한 내용을 적는다. 승인한 사람과 날짜 ', '그리고 바꾼 까닭을 함께 남겨야 한다.']):
    c.drawString(60, 780 - i * 18, line)
c.save()

# Draws the whole left column first and then the right one.
c = page('columns.pdf')
for x, side in [(50, '왼쪽'), (310, '오른쪽')]:
    for i in range(1, 11):
        c.drawString(x, 800 - i * 20, f'[{side}{i:02d}] {side} 단의 줄이다.')
c.save()

rows = [['항목', '담당', '기한'], ['카드 환불', '정산팀', '3영업일'], ['계좌 환불', '고객지원팀', '5영업일']]
table = Table(rows, colWidths=140)
table.setStyle(TableStyle([('FONT', (0, 0), (-1, -1), FONT, 11), ('GRID', (0, 0), (-1, -1), 1, colors.black)]))
SimpleDocTemplate(str(here / 'table.pdf'), pagesize=A4, invariant=1).build([table])

image = BytesIO()
Image.new('RGB', (124, 175), 'white').save(image, 'png')
c = page('scan.pdf')
c.drawImage(ImageReader(image), 0, 0, *A4)
c.save()

c = page('locked.pdf', encrypt=StandardEncryption('open-me', ownerPassword='owner'))
c.drawString(60, 780, '암호를 넣어야 보이는 글.')
c.save()
