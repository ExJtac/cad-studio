"""Exact diameter-boundary signs from original binary64 coordinates."""
from fractions import Fraction as F
from pathlib import Path
import math,json

x=math.nextafter(10.,0);upper=1.884864366154897e-7;lower=math.nextafter(upper,0)
cases=[]
for name,a,b in [('adjacent_inside',x,lower),('adjacent_outside',x,upper),('hypot_hidden_outside',10.,2.**-30),('hypot_hidden_working',x,2.**-30)]:
    q=100-F(a)**2-F(b)**2
    cases.append({'id':name,'end':{'x':a,'y':b},'radius':5,'exactDiameterRemainder':str(q),'sign':1 if q>0 else -1 if q<0 else 0,'roundedHypot':math.hypot(a,b)})
assert [c['sign'] for c in cases]==[1,-1,-1,1]
Path('verification/coordinator/m38-boundary-fractions.json').write_text(json.dumps({'method':'Independent exact Python Fraction arithmetic on original binary64 endpoints; 4R²−dx²−dy².','cases':cases},indent=2)+'\n')
