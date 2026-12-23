from PIL import Image, ImageDraw, ImageFont
import glob, sys
O='/tmp/wt/out/'
F=lambda s: ImageFont.truetype(sorted(glob.glob('/usr/share/fonts/**/*Sans*.ttf',recursive=True))[0], s)
S=['draft','unopened','review','changes','approved','payment','delivered']
PICK=['draft','unopened','review','changes','approved','approved-pay','payment','claimed','delivered']
for t in ('dark','light'):
    bg,fg=((60,58,54),(236,231,222)) if t=='dark' else ((214,208,198),(26,24,21))
    def sheet(cols,out,gap=40,head=90):
        W=sum(max(i.width for i in ims) for _,ims in cols)+gap*(len(cols)+1); H=max(sum(i.height+gap for i in ims) for _,ims in cols)+head
        o=Image.new('RGB',(W,H),bg); d=ImageDraw.Draw(o); x=gap
        for name,ims in cols:
            d.text((x,24),name,font=F(40),fill=fg); y=head
            for i in ims: o.paste(i,(x,y)); y+=i.height+gap
            x+=max(i.width for i in ims)+gap
        o.save(O+out)
    op=lambda n: Image.open(O+n+'.png').convert('RGB')
    for size in ('desktop','phone'):
        sheet([(n,[op(f'list-{k}-{size}-{t}')]) for n,k in (('Today','today'),('A','A'),('B','B'))], f'compare-list-{size}-{t}.png')
    # The top of the project page (title to player) in every stage.
    sheet([(n,[op(f'project-{k}-{s}-desktop-{t}').crop((170,190,2710,190+(520 if k=="B" else 320))) for s in S]) for n,k in (('A: a line under the title','A'),('B: a strip above the player','B'))], f'compare-project-stages-desktop-{t}.png')
    sheet([(n,[op(f'project-{k}-{s}-phone-{t}').crop((0,270,1170,270+(1230 if k=="B" else 860))) for s in S]) for n,k in (('A','A'),('B','B'))], f'compare-project-stages-phone-{t}.png')
    # The picked option in all nine states.
    sheet([('',[op(f'project-A-{s}-desktop-{t}').crop((170,190,2710,510)) for s in PICK])], f'picked-project-stages-desktop-{t}.png')
    sheet([('',[op(f'project-A-{s}-phone-{t}').crop((0,270,1170,1130)) for s in PICK])], f'picked-project-stages-phone-{t}.png')
