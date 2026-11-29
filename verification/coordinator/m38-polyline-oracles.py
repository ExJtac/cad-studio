"""Independent Fraction/Decimal120 explicit-direction and endpoint-radius controls.
Known dyadic circle families and additional irrational-radius cases are transformed
before deriving expectations from the actual supplied binary64 inputs.
"""
from decimal import Decimal, localcontext
from fractions import Fraction as F
from pathlib import Path
import json, runpy

helpers = runpy.run_path('verification/coordinator/m37-polyline-oracles.py')
geometry, df, fp, pt = [helpers[k] for k in ['geometry', 'df', 'fp', 'pt']]
D = Decimal.from_float

def direction_bulge(start, direction, end):
    s, d, e = fp(start), fp(direction), fp(end)
    v = d[0]-s[0], d[1]-s[1]
    w = e[0]-s[0], e[1]-s[1]
    q, c = df(v[0]*w[0]+v[1]*w[1]), df(v[0]*w[1]-v[1]*w[0])
    root = (q*q+c*c).sqrt()
    magnitude = abs(c)/(root+q) if q >= 0 else (root-q)/abs(c)
    return -magnitude if c < 0 else magnitude

def radius_bulge(start, end, radius, clockwise):
    s, e = fp(start), fp(end)
    exact_length2 = (e[0]-s[0])**2+(e[1]-s[1])**2
    length2 = df(exact_length2)
    r = abs(D(radius))
    b = length2.sqrt()/(2*r+df(4*F(radius)**2-exact_length2).sqrt())
    if radius < 0: b = 1/b
    return -b if clockwise else b

def main():
    cases = []
    with localcontext() as ctx:
        ctx.prec = 120
        for tag, scale, ox, oy in [('unit',1.,0.,0.),('small',2.**-200,0.,0.),('large',2.**200,0.,0.),('translated',1.,1e6,-2e6)]:
            for vi,(vx,vy,length) in enumerate([(8,0,8),(0,8,8),(6,8,10),(-8,6,10)]):
                start,end = pt(ox+scale,oy-2*scale),pt(ox+(1+vx)*scale,oy+(-2+vy)*scale)
                s,e=fp(start),fp(end); dx,dy=e[0]-s[0],e[1]-s[1]
                for nominal in [.0625,.125,.25,.5,1,2,4,8,16]:
                    # The known circle's radius is exactly dyadic for these chords/bulges.
                    signed_radius = length*(1+nominal*nominal)/(4*nominal)*scale*(-1 if nominal>1 else 1)
                    for sign in [1,-1]:
                        b=F(nominal*sign)
                        direction=pt(s[0]+(1-b*b)*dx+2*b*dy,s[1]+(1-b*b)*dy-2*b*dx)
                        definition={'kind':'direction','start':start,'directionPoint':direction,'end':end}
                        cases.append({'id':f'direction_{tag}_{vi}_{nominal}_{sign}','input':definition,'expected':geometry(start,end,direction_bulge(start,direction,end))})
                        definition={'kind':'radius','start':start,'end':end,'radius':signed_radius,'clockwise':sign<0}
                        cases.append({'id':f'radius_{tag}_{vi}_{nominal}_{sign}','input':definition,'expected':geometry(start,end,radius_bulge(start,end,signed_radius,sign<0))})
                # Non-square chord and irrational bulges exercise true root rounding.
                end=pt(ox+4*scale,oy+5*scale)
                for radius in [4.,7.,13.,-4.,-7.,-13.]:
                    for clockwise in [False,True]:
                        value=radius*scale
                        definition={'kind':'radius','start':start,'end':end,'radius':value,'clockwise':clockwise}
                        cases.append({'id':f'irrational_{tag}_{vi}_{radius}_{clockwise}','input':definition,'expected':geometry(start,end,radius_bulge(start,end,value,clockwise))})
    # Four chord loops deliberately share the irrational case; retain one per transformed input.
    unique={json.dumps(case['input'],sort_keys=True):case for case in cases};cases=list(unique.values())
    path=Path('verification/coordinator/m38-polyline-oracles.json')
    path.write_text('{\n  "schemaVersion":1,\n  "method":'+json.dumps(__doc__)+',\n  "cases":[\n'+',\n'.join('    '+json.dumps(c,separators=(',',':')) for c in cases)+'\n  ]\n}\n')
    print(json.dumps({'cases':len(cases),'direction':sum(c['input']['kind']=='direction' for c in cases),'radius':sum(c['input']['kind']=='radius' for c in cases)}))

if __name__ == '__main__': main()
