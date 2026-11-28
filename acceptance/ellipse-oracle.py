# Independent composite-Simpson arc-length integration and bisection.
import math

def integrate(start,end,ratio,n):
    h=(end-start)/n
    def speed(t): return math.hypot(10*math.sin(t),10*ratio*math.cos(t))
    return h/3*(speed(start)+speed(end)+4*sum(speed(start+i*h) for i in range(1,n,2))+2*sum(speed(start+i*h) for i in range(2,n,2)))
def midpoint(start,sweep,ratio,n):
    target=integrate(start,start+sweep,ratio,n)/2;lo,hi=start,start+sweep
    for _ in range(48):
        middle=(lo+hi)/2
        if integrate(start,middle,ratio,n)<target:lo=middle
        else:hi=middle
    return (lo+hi)/2
for name,start,sweep,ratio in [('quarter',0,math.pi/2,.5),('wrapped',5.5,2*math.pi-5.5+.8,.5),('extreme',0,math.pi/2,1e-6)]:
    points=[]
    for n in [4096,8192]:
        t=midpoint(start,sweep,ratio,n)
        x,y=(2+6*math.cos(t)-4*math.sin(t),3+8*math.cos(t)+3*math.sin(t)) if name=='wrapped' else (10*math.cos(t),10*ratio*math.sin(t))
        points.append((x,y));print(f'{name} panels={n} t={t:.15g} x={x:.15g} y={y:.15g}')
    assert math.dist(*points)<2e-9
