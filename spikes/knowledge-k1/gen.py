from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.platypus import *
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib import colors
pdfmetrics.registerFont(UnicodeCIDFont('HYSMyeongJo-Medium'))
F='HYSMyeongJo-Medium'
c=canvas.Canvas('pdf/cid.pdf',pagesize=A4)
c.setFont(F,12);c.drawString(60,780,'글꼴을 넣지 않은 문서다. 배포 절차와 환불 절차를 적는다.');c.showPage()
c.setFont(F,12);c.drawString(60,780,'둘째 쪽: 결재 문서와 회의에서 정한 내용.');c.showPage();c.save()
# A document in two columns drawn alternately left and right for each line (the drawing order differs from the reading order)
c=canvas.Canvas('pdf/interleaved.pdf',pagesize=A4);c.setFont(F,10)
for i in range(1,31):
    c.drawString(50,800-i*20,'[왼쪽%02d] 왼쪽 단의 줄이다'%i);c.drawString(310,800-i*20,'[오른쪽%02d] 오른쪽 단의 줄이다'%i)
c.showPage();c.save()
# Imitation of a scan without text
from PIL import Image
im=Image.new('RGB',(1240,1754),'white');im.save('s.png')
c=canvas.Canvas('pdf/scan.pdf',pagesize=A4)
for i in range(3):c.drawImage('s.png',0,0,*A4);c.showPage()
c.save()
# Large 300-page document
st=ParagraphStyle('k',fontName=F,fontSize=10,leading=15,wordWrap='CJK')
d=SimpleDocTemplate('pdf/big.pdf',pagesize=A4)
d.build([Paragraph('[%d] '%i+'환불은 결제 승인 번호를 확인한 뒤 처리한다. 배포 절차는 검토와 승인, 배포, 확인의 순서로 진행한다. API 응답 시간은 길어질 수 있다. '*4,st) for i in range(3600)])
