"""为两个载具的实战动作生成逐帧矢量特效，原稿保留在 Actions。
所有位置均为动作元件局部像素。帧号跟随 combat-events.json，从 1 起算。
"""
from collections import defaultdict
from math import atan2, cos, floor, hypot, pi, sin
from lxml import etree as E

N = "{http://ns.adobe.com/xfl/2008/}"
TAU = 2*pi
MOTO = ("登场", "近战", "空手攻击", "平射", "仰射", "旋轮突袭", "拾取", "爆裂死", "空手跳")
SPIDER = ("登场", "震地重压", "扑跃锁钳", "扫尾甩击", "平射", "仰射", "扇形扫射", "蓄能重炮", "电磁脉冲波",
          "散热破绽", "破甲硬直", "爆裂死", "静电停滞射线", "电锯钻切", "冲撞扑击",
          "潜伏暴起", "连环急跃", "近战", "空手攻击", "躲闪", "空手跳")
VENT_FRAMES = 54

# 直接从原画火点筛选。元组为相对落点和飞行帧数，空元组沿原画角度直射。
# 同一帧只取一侧，实战弹、焰芯和数值工具共用这一组事件。
SKY_SHOTS = {
    "仰射": {(8, "gun_far"): (0, 22), (12, "gun_near"): (124, 25)},
    "扇形扫射": {(9, "gun_near"): (72, 22), (18, "gun_far"): (), (24, "gun_far"): ()},
}


# combat-events 的 sound 是原画帧号，从 1 开始。实战枪口与落弹另外在实际发射路径播。
SOUNDS = {
    "jump_boost": "rush", "jump_land": "dock", "brake_skid": "skid", "tire_bite": "leg",
    "drop_rear": "dock", "drop_front": "leg", "burnout": "throttle", "target_lock": "optic",
    "stride": "leg", "stride_heavy": "dock", "hydraulic_launch": "servo",
    "hydraulic_kick": "servo", "claw_brake": "claw", "drop_impact": "slam",
    "servo_unlock": "unlock", "optic_lock": "optic", "saw_cut": "saw",
}


def sound_frames(ref, name, action, bike):
    """将原画音效和补充动作编为同一张稀疏帧表。一个实际动作仅在进入该帧时取一次。"""
    table = {}
    for event in action["events"]:
        if event["type"] != "sound":
            continue
        sound = SOUNDS[event["name"]]
        # 六个锯齿接触点共用一条 0.67 秒的连续钻切声。
        if sound == "saw" and sound in table.values():
            continue
        assert event["frame"] not in table
        table[event["frame"]] = sound
    if bike:
        extra = {"近战": {2:"servo", 14:"claw"}, "空手攻击": {11:"claw"},
                 "旋轮突袭": {6:"rush", 19:"dock"}, "拾取": {2:"release"}}
    else:
        extra = {
            "蓄能重炮": {10:"prime", 21:"cannon"}, "电磁脉冲波": {1:"prime", 12:"pulse"},
            "静电停滞射线": {1:"prime", 11:"bolt", 19:"bolt", 27:"bolt"},
            "冲撞扑击": {5:"servo", 12:"claw"}, "扑跃锁钳": {18:"claw"},
            "近战": {9:"claw", 20:"claw"}, "空手攻击": {14:"claw"}, "潜伏暴起": {13:"claw"},
            "震地重压": {5:"servo", 21:"slam"}, "扫尾甩击": {7:"claw", 16:"leg"},
            "散热破绽": {2:"release", 24:"release"}, "破甲硬直": {5:"break", 13:"dock"},
        }
    for k, sound in extra.get(name, {}).items():
        assert k not in table, (name, k)
        table[k] = sound
    if not table:
        return []
    assert 1 <= min(table) <= max(table) <= action["frame_count"], name
    return [ref+".sfx=[];"] + [f'{ref}.sfx[{k}]="dz_{sound}.wav";' for k, sound in sorted(table.items())]


def sky_events(label, events):
    profile = SKY_SHOTS[label]
    shots = [(e, profile[e["frame"], e["gun"]]) for e in events
             if e["type"] == "fire" and (e["frame"], e["gun"]) in profile]
    assert len(shots) == len(profile) == len({e["frame"] for e, _ in shots})
    return shots


def noise(key):
    # 仅作画时采样。相同编号始终指向同一颗碎石或火星，不使用战斗随机数。
    value = sin(key * 78.233 + 12.9898) * 43758.5453
    return value - floor(value)


def clamp(x):
    return min(1, max(0, x))


class Ink:
    """同色同透明度的轮廓合为一个悬浮 Shape。相邻帧没有缩放补间。"""
    def __init__(self):
        self.paths = defaultdict(list)
        self.lights = []

    def poly(self, rgb, alpha, pts, solo=False):
        if alpha < .025:
            return
        p = [(round(x*20), round(y*20)) for x, y in pts]
        area = sum(x*y1-x1*y for (x,y),(x1,y1) in zip(p,p[1:]+p[:1]))
        if abs(area) < 30:
            return
        if area > 0:
            p.reverse()
        self.paths[rgb, min(20,round(20*alpha)), len(self.paths)+1 if solo else 0].append(
            "!"+"|".join(f"{x} {y}" for x,y in p+[p[0]]))

    def dash(self, rgb, alpha, x, y, x1, y1, w, tip=.1):
        r = w*.5 / max(.2,hypot(x-x1,y-y1))
        a,b = (y1-y)*r,(x-x1)*r
        self.poly(rgb,alpha,[(x+a,y+b),(x1+a*tip,y1+b*tip),(x1-a*tip,y1-b*tip),(x-a,y-b)])

    def shard(self, rgb, alpha, x, y, rx, ry, angle=0):
        a,b = cos(angle),sin(angle)
        self.poly(rgb,alpha,[(x+rx*u*a-ry*v*b,y+rx*u*b+ry*v*a)
                             for u,v in [(-1,-.1),(-.35,-1),(.8,-.45),(1.1,.36),(-.1,1)]])

    def light(self,x,y,rx,ry,rgb,alpha,beam=False,slope=0):
        """柔光和细芯分别绘制。光带用中心对称渐变，入射角与光芯一致。"""
        if alpha<.015 or min(rx,ry)<.15:
            return
        if beam:
            # 柔光在束尖收拢，避免远端出现截断的矩形边。
            tail=min(rx*.28,ry*1.55)
            pts=[(x+u,y+v+slope*u) for u,v in
                 ((0,-ry),(0,ry),(rx-tail,ry),(rx,.16*ry),(rx,-.16*ry),(rx-tail,-ry))]
            gradient="LinearGradient"
            mat=(0,ry/819.2,-rx/819.2,-slope*rx/819.2)
            stops=((0,0),(.22,.26),(.5,1),(.78,.26),(1,0))
        else:
            pts=[(x+rx*cos(i*TAU/24),y-ry*sin(i*TAU/24)) for i in range(24)]
            gradient="RadialGradient"
            mat=(rx/819.2,0,0,ry/819.2)
            stops=((0,1),(.24,.66),(.58,.23),(1,0))
        s=E.Element(N+"DOMShape",isFloating="true")
        style=E.SubElement(E.SubElement(s,N+"fills"),N+"FillStyle",index="1")
        fill=E.SubElement(style,N+gradient)
        transform=E.SubElement(E.SubElement(fill,N+"matrix"),N+"Matrix")
        for key,val in zip(("a","b","c","d","tx","ty"),(*mat,x,y)):
            transform.set(key,f"{val:.8f}")
        for offset,weight in stops:
            E.SubElement(fill,N+"GradientEntry",ratio=str(offset),color="#"+rgb,
                         alpha=f"{clamp(weight*alpha):.4f}")
        edge="!"+"|".join(f"{round(px*20)} {round(py*20)}" for px,py in pts+[pts[0]])
        E.SubElement(E.SubElement(s,N+"edges"),N+"Edge",edges=edge,fillStyle0="1")
        self.lights.append(s)

    def elements(self):
        yield from self.lights
        for (rgb,k,_),paths in self.paths.items():
            s = E.Element(N+"DOMShape",isFloating="true")
            fill = E.SubElement(E.SubElement(s,N+"fills"),N+"FillStyle",index="1")
            E.SubElement(fill,N+"SolidColor",color="#"+rgb,alpha=str(k/20))
            edges = E.SubElement(s,N+"edges")
            for path in paths:
                E.SubElement(edges,N+"Edge",edges=path,fillStyle0="1")
            yield s


def plume(g,x,y,age,span,side,scale=1,steam=False):
    """冲击扬尘沿地面滚开，排气随浮力上升，两者都保留断口和渐细的尾端。"""
    if not 0<=age<span:
        return
    for i in range(8):
        t=(age-(i%4)*.065*span)/span
        if t<0:
            continue
        seed=31*i+side
        fade=clamp(t*9+.18)*clamp(1-t)**1.4
        if steam:
            # 分叉的窄汽流从同一出口散开。片段之间允许叠色，不能做成空心白圈。
            h=(72+noise(seed)*55)*scale
            w=(1.7+noise(seed+4)*3.4)*(1+1.5*t)*scale
            def point(u):
                dx=(7+noise(seed+1)*32)*u+6*sin(7*u+i)+9*u*u
                dy=-u*h
                return x+side*dx*scale,y+dy
            left,right=[],[]
            for j in range(6):
                u=max(0,t+(j-2)*.046)
                px,py=point(u)
                radius=w*(.46+noise(seed+8*j))*(1-abs(j-2.5)/2.7)
                left.append((px-radius,py))
                right.append((px+radius,py+2*scale))
            g.poly(("97A5A7","BAC6C4","CED4CF")[i%3],(.42+.12*(i%2))*fade,
                   left+right[::-1],solo=True)
        else:
            v=(38+noise(seed+2)*101)
            cx=x+side*scale*v*(1-(1-t)**3)
            cy=y-(t*(16+noise(seed+4)*42)+2)*scale
            sx=(7+noise(seed)*15+25*t)*scale
            sy=(3+noise(seed+5)*10+14*t)*scale
            for j in range(2):
                pts=[]
                for p,(a,b) in enumerate([(-1,.22),(-.3,-.64),(.06,-.58),(.27,-1),
                                          (.64,-.79),(.94,-.05),(1.4,.42),(.17,.8)]):
                    r=.62+.6*noise(11*seed+p+8*j)
                    pts.append((cx+side*sx*(a*r-.29*j),cy+sy*(b*r+.25*j)))
                g.poly(("534E46","B2A08A")[j],fade*(.51-.13*j),pts,solo=True)


def embers(g,x,y,age,side=0,count=14,scale=1):
    if age<0 or age>15:
        return
    for i in range(count):
        seed=i*19+side
        t=age-i%3*.55
        life=5+10*noise(seed+5)
        if t<0 or t>=life:
            continue
        u=(side or (-1 if i%2 else 1))*(4+noise(seed)*17)
        v=-2-noise(seed+1)*(6 if side else 14)
        # 颗粒在地面最多弹起一次，接触后水平动量衰减。
        def pos(dt):
            h=v*dt+.64*dt*dt
            return x+scale*u*dt*(1-.024*dt),y+scale*(h if h<0 or y<-23 else -.22*h)
        x1,y1=pos(t+.52)
        x0,y0=pos(max(0,t-.48))
        f=clamp(1-t/life)
        g.dash("E45C1C",.67*f,x1,y1,x0,y0,(1.4+1.9*f)*scale)
        g.dash("FFE3A2",f,x1,y1,x0,y0,1.25*scale)


def impact(front,back,x,age,scale=1,side=0):
    if not 0<=age<17:
        return
    for sign in [-1,1]:
        plume(back,x,0,age,17,sign,scale*(.52 if side==-sign else 1))
    f=1-age/17
    back.light(x,-4,73*scale,31*scale,"F9A242",clamp(1-age/6)*.9)
    for sign in [-1,1]:
        for i in range(4):
            dx=sign*(11+i*9+age*(4.7+i*1.2))*scale
            y=(i-2)*scale*2
            front.dash("181C1C",f*.6,x+dx,y,x+dx*.32,y+1,3*scale)
    for i in range(16):
        sign=1 if i%2 else -1
        t=age-i%3*.6
        if t<0:
            continue
        vx=sign*(2+noise(i+41)*11)
        vy=2+noise(i+26)*13
        dx=vx*t*(1-.026*t)
        peak=vy*t-1.04*t*t
        if peak<0:
            b=t-vy/1.04
            peak=max(0,b*(.34*vy-b*1.04))
        px=x+dx*scale
        py=scale*(noise(i)*6-peak)
        r=(1.4+3.9*noise(i+63))*scale
        angle=i+.39*t*sign
        front.shard("242729",.96*f,px,py,r,r*.58,angle)
        front.shard("B4A28A",.84*f,px,py-r*.26,r*.72,r*.3,angle)
    embers(front,x,-1,age,side,count=13,scale=scale*.85)
    if age<3:
        for sign in (-1,1):
            front.dash("FF9D43",.78-age*.21,x,-2,x+sign*(42+age*13)*scale,-1,6*scale)
            front.dash("FFF2CE",.96-age*.28,x,-2,x+sign*(29+age*8)*scale,-2,2.7*scale)


def arc(g,x,y,r,a,angle,weight,alpha,color):
    for j in range(11):
        p,q=a+angle*j/11,a+angle*(j+1)/11
        g.dash(color,alpha,x+r*cos(p),y+r*sin(p),x+r*cos(q),y+r*sin(q),
               weight*(1-j/13),.95)


def release(g,x,y,angle,t):
    if not 0<=t<4:
        return
    for i in range(8):
        a=angle+(noise(i+13)-.5)*.85
        length=(24+noise(i)*45)*(1-t*.19)
        off=4+t*9
        g.dash("F29A3D" if i<5 else "FFF0BD",(.93-.25*t),x+off*cos(a),y+off*sin(a),
               x+length*cos(a),y+length*sin(a),(9 if i<5 else 4)*(1-.22*t))


def blast(g,b,y,t):
    if not 0<=t<26:
        return
    b.light(0,y,192,141,"FF6014",clamp(1-t/8))
    g.light(0,y,116,92,"FFDC87",clamp(1-t/4))
    # 气浪带起的烟柱滚向上风侧。烟、热芯和飞散碎片各自积分，不共用同心轮廓。
    for i in range(18):
        seed=i*29
        age=t-i%5
        if age<0:
            continue
        u=age/22
        f=clamp(1-u*u)
        s=-1 if i%2 else 1
        dx=s*(11+noise(seed+3)*134)*(1-(1-clamp(u*2.3))**4)
        dy=(noise(seed+1)*116-78)*(1-(1-clamp(u*2.9))**3)
        cx=dx-34*u*u
        cy=y+dy-(55+noise(seed+7)*126)*u*u
        plane=g if i%3==0 else b
        for j in range(2):
            w=(12+noise(seed+j)*33)*(1+.55*u)
            h=(17+noise(seed+8+j)*42)*(1+.28*u)
            pts=[]
            for p,(x0,y0) in enumerate([(-.85,.15),(-.96,-.34),(-.43,-.58),(-.48,-.89),
                                       (-.08,-.82),(.18,-1.26),(.83,-.94),(.64,-.67),
                                       (1.32,-.38),(.95,-.02),(.35,.54),(-.32,.6)]):
                r=.62+.57*noise(23*i+29*j+p)
                pts.append((cx+s*w*(x0*r-.53*y0-.62*j),cy+h*(y0*r+.15*j)))
            plane.poly(("252526","51483E","363636","605042")[(i%2)*2+j],
                       (.88-.35*j)*f,pts,solo=True)
    # 短促热流沿车架断面向外喷出，中间露出被撕开的零件和黑色碎边。
    for i in range(31):
        seed=37*i
        age=t-i%4
        life=4+noise(seed+5)*9
        if not 0<=age<life:
            continue
        u=age/life
        s=1 if i%2 else -1
        theta=-1.43+noise(seed)*2.15
        a,beta=cos(theta)*s,sin(theta)
        dx,dy=s*noise(seed+4)*48,y+noise(seed+3)*38-15
        length=(42+noise(seed+1)*126)*(1-(1-u)**3*.74)
        cut=length*(.07+.62*u)
        tx,ty=dx+length*a,dy+length*beta-53*u*u
        x0,y0=dx+cut*a,dy+cut*beta-19*u*u
        w=(7+noise(seed+7)*14)*(1-u)
        mx,my=x0+(tx-x0)*.38,y0+(ty-y0)*.38
        g.poly("AF451B",.87*(1-u),[(x0-w*beta,y0+w*a),(mx-w*beta,my+w*a),
               (tx,ty),(mx+.4*w*beta,my-.4*w*a),(x0+w*beta,y0-w*a)],solo=True)
        g.dash("FF9328",.97*(1-u*u),x0,y0,tx,ty,1.21*w)
        g.dash("FFF2BB",clamp(1-1.46*u),x0,y0,mx+(tx-mx)*.53,my+(ty-my)*.53,.7*w)
    for i in range(26):
        age=t-i%4
        if not 0<=age<16:
            continue
        s=-1 if i%2 else 1
        x=s*(5+noise(i+2)*13)*(age+2)*(1-age*.016)
        h=min(0,y+age*(age*.78-noise(73+i)*23))
        f=clamp(1-age/16)
        angle=i+s*.37*t
        g.shard("161A1D",f,x,h,3+noise(i)*10,3,angle)
        g.shard("B2A392",.84*f,x-1,h-1,4,1.25,angle)
    embers(g,0,y,t,0,36,1.26)
    embers(g,-20,y+42,t-7,0,26)
    impact(g,b,0,t-2,1.22)


def spark(g,x,y,ex,ey,w,f,seed):
    """沿两个接点分段放电，首尾钉在接点。"""
    for i in range(1,10):
        if i==1:
            x0,y0=x,y
        j=i/9
        dx=0 if i==9 else (noise(i+seed)-.5)*w
        dy=0 if i==9 else (noise(17*i+seed)-.5)*w
        x1,y1=x+(ex-x)*j+dx,y+(ey-y)*j+dy
        g.dash("429BD3",.54*f,x0,y0,x1,y1,4.2,.94)
        g.dash("D1F8FF",f,x0,y0,x1,y1,1.7,.8)
        x0,y0=x1,y1


def nozzle(g,x,y,a,k,power,red=False):
    """把分股焰芯、撕开的焰缘和余烬投影到同一出气轴，根部不随焰长漂移。"""
    if power<=0:
        return
    ca,sa=cos(a),sin(a)
    def p(u,v):
        return x+ca*u-sa*v,y+sa*u+ca*v
    w=(14 if red else 8)*(.6+.4*power)
    extent=(156 if red else 96)*power
    g.light(x,y,w*4.1,w*3.2,"FF3921" if red else "FF8129",.85*power)
    for j in range(6):
        h=(j-2.5)*w*.32
        length=extent*(.57+.47*noise(j+2)+.19*sin(1.8*k+j))
        shear=sin(j*6+k*1.87)*w*.33
        g.poly("D22614" if red else "D66924",power*(.58 if j%2 else .38),[
            p(-4,h-w*.35),p(length*.32,h*.92-w*.28),p(length*.79,h+shear),
            p(length*.56,h+shear+w*.14),p(length,h+shear*1.76),p(length*.25,h+w*.4),
            p(0,h+w*.35)],solo=True)
        g.dash("FF5A19" if red else "FFA12A",power*.94,*p(0,h),*p(length,h+shear),w*.36)
    for j in [-1,1]:
        g.dash("FFCF67" if red else "6FD9FF",power,*p(0,j*w*.32),
               *p(extent*(.54+.09*cos(k+j)),j*2),w*.75)
    g.dash("FFF8DB",power,*p(-3,0),*p(extent*.45,0),w*.89)
    for i in range(13):
        dt=(k+i*3)%11
        dx=extent*(.34+.071*dt+noise(i)*.19)
        dy=(noise(i+21)*2-1)*w*(1+dt*.19)
        g.dash("FFD68B" if i%2 else "FF7433",power*(1-dt/12),
               *p(dx,dy),*p(dx-14-dt,dy*.81),1.2+i%3*.6)


def arrival(g,b,k,matrix):
    # 下坠前压、后轮触地、前叉触底、空转扬尘、重新抓地。
    x,y,a,u=matrix("chassis")
    q=atan2(u,a)
    tx,ty=x-141*a+116*u,y-141*u-116*a
    power=clamp((k-1)/4)*clamp((12-k)/4)+clamp((k-11)/3)*clamp((29-k)/9)
    nozzle(b,tx,ty,q+pi,k,power)
    if k<9:
        for part in ("wheel_front","wheel_rear"):
            x0,y0=matrix(part)[:2]
            for i in range(4):
                px=x0+(i-1.5)*23
                sy=y0-(12+noise(i+11)*30)
                g.dash("A5BEC3",.43,px,sy,px+5,sy-22-(k*23+i*11)%74,1.6)
    impact(g,b,-121,k-8,1.26,-1)
    impact(g,b,121,k-11,1.04,1)
    if 7<=k<19:
        for side in [-1,1]:
            b.light(121*side,-5,97,16,"FA913E",.64*clamp(1-abs(k-(8 if side<0 else 11))/4))
    for t in (10,14,18):
        plume(b,-134,0,k-t,14,-1,1.65)
        embers(g,-132,-3,k-t,-1,9,.78)
    if 13<=k<=27:
        for i in range(7):
            age=(k+i*4)%10
            u=-123-age*(9+i)
            v=-3-age*(2+i*.8-.5*age)
            if v<1:
                g.dash("BCA489",clamp((27-k)/7)*(1-age/11),u,v,u+16,v+3,3.1)


def jump_jet(g,b,k,matrix):
    if not 4<=k<19:
        return
    x,y,a,u=matrix("turret")
    # 喷口取机背原画的局部点，点火和熄火时也随装甲一起压低。
    if 8<=k<=17:
        tx,ty=matrix("pounce_trail")[:2]
    else:
        tx,ty=x-67*a+31*u,y-67*u-31*a
    f=clamp((k-3)/4)*clamp((19-k)/4)
    power=f*(.42 if k<8 else 1.04)
    q=atan2(u,a)+pi-.39*clamp((15-k)/7)
    nozzle(b,tx,ty,q,k,power,True)
    g.light(tx+4,ty,25,16,"FF421E",.81*f)
    g.dash("FFA55C",.95*f,tx-5,ty+6,tx+7,ty-9,4.7,.55)
    if k>=8:
        plume(b,-129,0,k-8,11,-1,1.28)
        embers(b,-138,-8,k-8,-1,13,.9)


def pulse(g,b,k,matrix):
    x,cy=matrix("chassis_core")[:2]
    if k<12:
        f=k/11
        b.light(x,cy,110,99,"298EDA",.93*f)
        b.light(0,-5,55+121*f,35,"48CAFF",.86*f*f)
        if k>=7:
            for side in (-1,1):
                spark(b,side*140,-4,side*(156+6*(k-7)),-(12+3*(k-7)),13,.84*f,5*k+side)
        for s in [-1,1]:
            px,py=matrix("leg_"+("front" if s>0 else "rear")+"_near_lower")[:2]
            g.light(px,py,22,22,"56D4FF",.84*f)
            spark(b,x,cy,px,py,15,f,13*k+s)
            spark(b,px,py,152*s,-5,18,f*f,k*8+s)
            g.dash("CFFBFF",f,px-6,py,px+6,py,2.5)
        return
    t=k-12
    if t<11:
        f=(1-t/11)**.82
        # 后半球在机甲后方迸发，前半波只扫过地表。强光不从胸甲穿到前腿。
        r=230
        h=147+54*clamp(t/2)-max(0,t-3)*7
        b.light(0,-44,r*1.1,h,"1579DA",.9*f)
        b.light(0,-4,r*1.3,54,"48CAFF",f)
        for i in range(18):
            a=pi*i/18
            u=pi*(i+1)/18
            x0,y0=r*cos(a),-h*sin(a)
            x1,y1=r*cos(u),-h*sin(u)
            width=(.75+.25*sin(k*1.41+i))*f
            # 分段的电离层与反射，第一拍覆盖技能宽度，然后破成分叉。
            if noise(i+5)>t*.071:
                b.poly("136BE0",.42*width,[(x0,y0),(x1,y1),(x1*.64,y1*.48),(x0*.64,y0*.48)])
                b.poly("60D9FF",.46*width,[(x0,y0),(x1,y1),(x1*.95,y1*.84),(x0*.97,y0*.89)])
                b.dash("B4F8FF",.87*width,x0,y0,x1,y1,4.3,.83)
            if i%3==0:
                spark(b,x0,y0,x1*.55,y1*.48,21,f,k+i)
            if (i+t)%2==0:
                spark(b,x0,y0,x1,y1,9,.86*f,i*31+k)
        for j in range(15):
            a=(j+.12*t)*pi/15
            y=3+26*sin(a)
            px=r*cos(a)
            if j%3!=t%3 or t<4:
                q=a+.18
                spark(g,px,y,r*cos(q),3+26*sin(q),6,f,j*31+k)
                g.dash("61D6FF",.74*f,px,y,r*cos(q),3+26*sin(q),5,.36)
            if abs(px)>176 and j%2==0:
                spark(b,px,y,px+11,-(15+noise(j)*86)*f,17,f,31*j+t)
        for s in [-1,1]:
            plume(b,137*s,0,t,12,s,.92)
            b.light(s*198,-6,72,48,"61CCFF",.93*f)
    for s in [-1,1]:
        plume(g,-47,-164,t-8,15,s,.66,True)


def plasma(g,b,k,matrix):
    # 借用老头重束的同轴渐变原则，蓄力、主芯、外晕、离膛残光分别计时。
    if 6<=k<21:
        x,y,a,u=matrix("gun_near")
        x,y=x+72*a-9*u,y+72*u+9*a
        f=(k-5)/15
        g.light(x,y,24+62*f,20+45*f,"3FABFD",.98*f)
        g.light(x,y,9+26*f,8+19*f,"B4F5FF",f)
        for i in range(15):
            phase=(i*7+k)%13
            angle=(i*TAU/15+.064*k)
            r=7+(12-phase)*7
            g.dash("AEDFFE",.32+.61*f,x+cos(angle)*r,y+sin(angle)*r*.78,
                   x+cos(angle)*(r+23),y+sin(angle)*(r+23)*.78,1.4+1.8*f)
        for sign in (-1,1):
            if k>9:
                spark(g,x,y,x-42,y+sign*16,18,f,k*8+sign)
            arc(g,x,y,44-23*f,.24*k+sign*pi*.5,1.73,3,f,"8EE6FF")
        g.light(x,y,46*f,8*f,"FFFFFF",1)
        g.dash("F7FFFF",f,x-9*f,y,x+13*f,y,12*f,1)
    if 21<=k<=33:
        x0,y0,a,u=matrix("plasma_beam",21)
        t=k-21
        f=clamp(1-t/13)
        power=(1,.87,1.07,.86,.72,.60,.46,.31,.21,.14,.08,.05,.03)[t]
        slope=u/a
        x=x0+max(0,t-5)*37
        y=y0+(x-x0)*slope
        length=x0+480*a-x
        ey=y+slope*length
        for width,color,density in ((53,"166ADC",.81),(32,"32BDFF",.96),(17,"96F1FF",1),(9,"FCFFFF",1)):
            g.light(x,y,length,width*power,color,density*clamp(1.6*f),True,slope)
        g.light(x,y,94*power,81*power,"5BD7FF",f)
        g.light(x,y,57*power,32*power,"F1FFFF",f)
        g.light(x+length-9*power,ey,17*power,19*power,"96EEFF",.73*f)
        g.dash("F8FFFF",clamp(2*f),x,y,x+length,ey,7*power,.88)
        for i in range(19):
            pos=(i*97+61*t)%500
            if pos>length-12:
                continue
            v=(-1 if i%2 else 1)*(8+noise(i+3)*23)*(.37+.63*power)
            g.dash("B5F5FF",.92*f,x+pos,y+v,min(x+length,x+pos+24+noise(i)*86),y+v*.8,2*f)
        if t<7:
            for sign in [-1,1]:
                spark(g,x+9,y,x+166,y+21*sign,20,f,41*k+sign)
            embers(g,x,y,t,-1,17,.89)
    plume(b,-59,0,k-21,14,-1,1.18)
    plume(g,-83,-154,k-31,16,-1,.84,True)


def claw(g,k,rear,matrix):
    """根据下肢原画逐帧计算爪尖位置，过去三帧的划痕随时间消散。"""
    first,last=(7,12) if rear else (17,20)
    if not first<=k<=last+3:
        return
    label="leg_rear_near_lower" if rear else "leg_front_near_lower"
    tx,ty=(-41.2,99.8) if rear else (22.2,103.8)
    def tip(frame):
        x,y,a,b=matrix(label,frame)
        return x+tx*a-ty*b,y+tx*b+ty*a
    for i in range(3):
        x0,y0=tip(k-i)
        x1,y1=tip(k-i-1)
        if hypot(x0-x1,y0-y1)<3:
            continue
        alpha=clamp(1-(k-last)*.27)*(1-i*.28)
        for offset,color,w in [(0,"E9D4AE",3.8),(6,"A8B8BE",2.5)]:
            sign=-1 if rear else 1
            x0a=x0+sign*offset
            x1a=x1+sign*offset
            xm=(x0a+x1a)*.5+sign*(4-i)
            ym=(y0+y1)*.5
            g.dash(color,.91*alpha,x0a,y0,xm,ym,w-i,.84)
            g.dash(color,.82*alpha,xm,ym,x1a,y1,(w-i)*.84,.56)
    if rear:
        embers(g,-173,-30,k-9,-1,9,.54)


def wheel_glint(g,x,y,a,b,power):
    # 原稿的模糊层与实体轮胎交叉淡化。实战保留实体胎壁，只让反光沿辐条旋转。
    angle=atan2(b,a)
    arc(g,x,y,26,angle,-1.48,7,.34*power,"1B2028")
    arc(g,x,y,31,angle+pi,-1.35,4,.51*power,"93A5AC")
    arc(g,x,y,41,angle+1.14,-.92,2,.71*power,"D4E1DC")


def draw(name,k,events,matrix,bike,glints):
    g,b=Ink(),Ink()
    for label,power in glints:
        wheel_glint(g,*matrix(label),power)
    if not bike and name in SKY_SHOTS:
        for e, lob in sky_events(name,events):
            age=k-e["frame"]
            if not -5<=age<=5:
                continue
            # 光晕跟原炮口逐帧移动，离膛焰取发射瞬间的关节位置与俯仰角。
            x,y,theta=e["muzzle"]
            c,s=cos(theta*pi/180),sin(theta*pi/180)
            px,py,a,u=matrix(e["gun"],e["frame"])
            ox,oy,v,w=matrix(e["gun"])
            den=a*a+u*u
            dx=((x-px)*a+(y-py)*u)/den
            dy=((y-py)*a-(x-px)*u)/den
            ox,oy=ox+v*dx-w*dy,oy+w*dx+v*dy
            f=1-abs(age)/6
            r=(27 if lob else 18)*f
            g.light(ox,oy,r*1.45,r,"238CFF",.88*f)
            g.light(ox,oy,r*.65,r*.49,"C2FAFF",f)
            if age<0:
                for i in range(6):
                    angle=TAU*i/6+k*.21
                    q=5-4*age
                    g.dash("88DCFF",f,ox+q*cos(angle),oy+q*sin(angle),
                           ox+(q+9)*cos(angle),oy+(q+9)*sin(angle),1.6)
            else:
                for i in range(7):
                    a=theta*pi/180+(noise(i+23)-.5)*.77
                    q=(24+noise(i+34)*52)*f
                    g.dash("DFFFFF" if i%2 else "64C9FF",.89*f,x+c*age*6,y+s*age*6,
                           x+c*age*6+cos(a)*q,y+s*age*6+sin(a)*q,5*f)
    elif name in ("平射","仰射"):
        if bike and name=="仰射" and k<8:
            x,y,a,u=matrix("chassis")
            g.light(x+106*a+126*u,y+106*u-126*a,19,14,"FA5434",k/7)
        for e in events:
            if e["type"]!="fire" or (name=="仰射" and (e["frame"]!=8 or e["gun"]!="gun_near")):
                continue
            x,y,a=e["muzzle"]
            release(g,x,y,a*pi/180,k-e["frame"])
    elif name=="爆裂死":
        t=k-(10 if bike else 11)
        y=-105 if bike else -132
        embers(g,6,y,k-1,0,18,.76)
        blast(g,b,y,t)
    elif bike:
        if name=="登场":
            arrival(g,b,k,matrix)
        elif name=="拾取":
            plume(b,-162,-115,k-2,23,-1,.62,True)
            embers(g,-163,-118,k-4,-1,10,.56)
        elif name=="近战":
            plume(b,-121,0,k-1,14,-1,.67)
            impact(g,b,121,k-14,1.43,1)
            if k<14:
                q,z,a,u=matrix("chassis")
                nozzle(b,q-141*a+116*u,z-141*u-116*a,atan2(u,a)+pi,k,clamp(k/6)*clamp((14-k)/5))
        elif name=="空手攻击":
            impact(g,b,-121,k-16,1.34,-1)
        elif name=="空手跳":
            # 快速掠地，无冲击波。喷口轨迹随真实车架旋转，接地帧只扬尘。
            q,z,a,u=matrix("chassis")
            nozzle(b,q-169*a+108*u,z-169*u-108*a,atan2(u,a)+pi,k,clamp((k-2)/5)*clamp((17-k)/6))
            plume(b,-121,0,k-3,9,-1,.68)
            for side in (-1,1):
                plume(b,side*121,0,k-19,10,-1,.62)
            embers(g,-116,-3,k-19,-1,7,.37)
        elif name=="旋轮突袭":
            for s in [-1,1]:
                impact(g,b,s*121,k-19,1.19,s)
        for part,first,last in {"旋轮突袭":[("rear",6,18),("front",6,18)],
                                "空手攻击":[("rear",8,15)],"近战":[("front",7,13)]}.get(name,()):
            if first<=k<=last:
                x,y,a,u=matrix("wheel_"+part)
                f=min(1,(k-first+1)/3,(last+1-k)/3)
                angle=atan2(y+132,x) if name=="旋轮突袭" else atan2(u,a)
                g.light(x,y,64,64,"F08B34",f*.41)
                arc(g,x,y,49,angle+.47,-1.2,5,f*.82,"FA8342")
                arc(g,x,y,53,angle+.61,-1.52,3.4,f*.87,"B7CECE")
                arc(g,x,y,57,angle+.39,-1.11,2.3,f*.76,"DDB789")
                arc(g,x,y,36,k*.94,-1.36,3,f*.8,"CFDADA")
    elif name=="登场":
        impact(g,b,-137,k-8,.94,-1)
        impact(g,b,102,k-8,.94,1)
        for side in (-1,1):
            plume(b,117*side,0,k-11,19,side,1.35)
            embers(g,122*side,-3,k-9,side,16,.92)
        if 22<=k<=31:
            x,y,a,u=matrix("turret")
            g.light(x+74*a+52*u,y+74*u-52*a,22,11,"FF4022",.86*sin((k-22)*pi/10))
    elif name=="静电停滞射线":
        if k<=10:
            x,y=matrix("charge_orb_1")[:2]
            g.light(x,y,24,17,"38A5EB",k/12)
            g.light(x,y,7,6,"E3FFFF",k/10)
            for i in range(4):
                a=k*.35+i*1.57
                r=48-3*k
                spark(g,x,y,x+r*cos(a),y+r*sin(a),7,.55,k*7+i)
        elif k<=27:
            x,y=matrix("stasis_beam")[:2]
            f=.78+.2*cos((k-11)*pi/2)
            g.dash("356FAE",.29,x,y,510,y,14*f,.8)
            g.dash("9EF1FF",.91,x,y,510,y,2.8*f,.7)
            for i in range(3):
                spark(g,x,y,510,y+16*(i-1)*sin(k*.9),26,f*.76,19*k+47*i)
            g.light(x,y,31,19,"77CEFF",f)
            g.light(x,y,12,8,"EBFFFF",f)
        else:
            plume(b,49,-125,k-28,11,1,.43,True)
    elif name=="电锯钻切":
        x,y=matrix("cutting_saw_b" if k%2 else "cutting_saw_a")[:2]
        # 依原稿锯轴旋转，锯齿和切口焊花分别跟随两条轨迹。
        g.light(x,y,46,45,"17212A",.94)
        for i in range(16):
            a=i*TAU/16+k*.58
            arc(g,x,y,38,a,.32,6,.92,"C2D1D4" if i%4 else "697781")
            g.dash("909EA3",.96,x+34*cos(a),y+34*sin(a),x+44*cos(a+.15),y+44*sin(a+.15),5)
        for r in (13,27,31):
            arc(g,x,y,r,k*.8,TAU-.08,2,.9,"7D9297")
        x,y=matrix("weld_sparks")[:2]
        g.light(x,y,25,16,"F49137",.7)
        embers(g,x,y,(k-1)%7,1,16,.86)
    elif name in ("连环急跃","躲闪","冲撞扑击"):
        for i in ([3,12,19] if name=="连环急跃" else [5,13]):
            plume(b,-114,0,k-i,10,-1,.77)
        if name=="冲撞扑击":
            embers(g,183,-19,k-12,1,10,.72)
    elif name in ("近战","空手攻击","潜伏暴起","空手跳"):
        for t in {"近战":[9,20],"空手攻击":[14],"潜伏暴起":[13],"空手跳":[20]}[name]:
            impact(g,b,129,k-t,.83,1)
            if name=="空手跳":
                impact(g,b,-123,k-t,.76,-1)
    elif name=="震地重压":
        for s in [-1,1]:
            plume(b,s*81,0,k-5,10,s,.61)
            impact(g,b,143 if s>0 else -167,k-21,1.22,s)
            impact(g,b,s*85,k-22,.71,s)
    elif name=="扑跃锁钳":
        jump_jet(g,b,k,matrix)
        plume(b,-91,0,k-6,11,-1,.84)
        claw(g,k,False,matrix)
        impact(g,b,190,k-18,.92,1)
    elif name=="扫尾甩击":
        claw(g,k,True,matrix)
        impact(g,b,-123,k-16,.66,-1)
    elif name=="电磁脉冲波":
        pulse(g,b,k,matrix)
    elif name=="蓄能重炮":
        plasma(g,b,k,matrix)
    elif name=="散热破绽":
        x,y=matrix("turret")[:2]
        x-=20
        y-=83
        for j in range(6):
            plume(g,x+j%2*17,y,k-1-j*7,19,1 if j%2 else -1,.86,True)
        for j in range(4):
            # 风口持续有压差，尾气断开时也能读到排气位置。
            f=clamp((VENT_FRAMES-k)/14)
            dx=x+6*j
            h=15+7*sin(.61*k+j)
            g.dash("D0D6D3",.56*f,dx,y,dx-7+(j-1)*4,y-h,3.4)
        for j in range(4):
            g.dash("FF9F4B",.87*(1-(k-1)/VENT_FRAMES),x+j*6,y,x+j*6+6,y+12,3,.68)
        embers(g,x,y,k-2,-1,14,.55)
        embers(g,x,y,k-24,1,9,.43)
    elif name=="破甲硬直":
        embers(g,-36,-171,k-5,0,32,.95)
        plume(g,-27,-178,k-6,16,-1,.81,True)
        impact(g,b,81,k-13,.64,1)
    return list(g.elements()),list(b.elements())


def xyab(m):
    return tuple(float(m.get(n,v)) for n,v in (("tx",0),("ty",0),("a",1),("b",0)))


def recover(frames):
    """单次抬头。按刚性旋转的短弧衔接两端，轮心和车架沿同一节奏回位。"""
    def pose(i):
        return frames[i-1].find(".//"+N+"Matrix")
    x,y,a,b=xyab(pose(10))
    x1,y1,c,d=xyab(pose(15))
    base=atan2(b,a)
    gap=(atan2(d,c)-base+pi)%TAU-pi
    for i in range(11,15):
        t=(i-10)/5
        t=t*t*(3-2*t)
        angle=base+t*gap
        vals=(x+(x1-x)*t,y+(y1-y)*t,cos(angle),sin(angle),-sin(angle),cos(angle))
        for n,v in zip(("tx","ty","a","b","c","d"),vals):
            pose(i).set(n,str(round(v,9)))


def bake(lib,prefix,actions,n,bike):
    from copy import deepcopy
    parts={}
    for name in MOTO if bike else SPIDER:
        action=actions[name]
        key=prefix+name
        clip=E.parse(str(lib/(action["symbol"]+".xml")),E.XMLParser(remove_blank_text=True)).getroot()
        clip.set("name",key)
        clip.set("itemID",n.item_id(key))
        layers=clip.find(".//"+N+"layers")
        size=action["frame_count"]
        total=VENT_FRAMES if name=="散热破绽" else size
        coords={}
        glints=defaultdict(list)
        for layer in list(layers):
            label=layer.get("name")
            frames=layer.find(N+"frames")
            assert len(frames)==size and all(int(f.get("index"))==i for i,f in enumerate(frames))
            # 散热仍使用原动作在原时刻的关节，以免改变与炮塔联动的受击盒。
            if total!=size:
                old=list(frames)
                frames.clear()
                for i in range(total):
                    frame=deepcopy(old[i*size//total])
                    frame.set("index",str(i))
                    frames.append(frame)
            if bike and name=="仰射" and label in ("wheel_front","wheel_rear","gun_far","gun_near","chassis"):
                recover(frames)
            for i,frame in enumerate(frames,1):
                for inst in frame.iter(N+"DOMSymbolInstance"):
                    key0=label
                    if bike and label in ("wheel_front","wheel_rear"):
                        color=inst.find(N+"color/"+N+"Color")
                        if color is not None and color.get("alphaMultiplier") is not None:
                            alpha=float(color.get("alphaMultiplier"))
                            glints[i].append((label,clamp((1-alpha)/.72)))
                            color.set("alphaMultiplier","1")
                    if label.startswith("VFX_"):
                        key0=inst.get("libraryItemName").split("/")[-1][4:]
                    mat=inst.find(N+"matrix/"+N+"Matrix")
                    if mat is not None:
                        coords[i,key0]=xyab(mat)
            if label.startswith(("VFX_","wheel_blur_")):
                layers.remove(layer)
        front,back=[],[]
        for i in range(1,total+1):
            # 死亡检测会将末帧贴在场景上，烟尘与火星应在这一帧前散尽。
            if name=="爆裂死" and i==total:
                g,b=[],[]
            else:
                g,b=draw(name,i,action["events"],lambda part,frame=i: coords[frame,part],
                         bike,glints[i])
            front.append(n.frame(i-1,elements=g))
            back.append(n.frame(i-1,elements=b))
        layers.insert(0,n.layer("CF7_接触",front))
        layers.append(n.layer("CF7_地面",back))
        parts[key]=clip
    return parts
