"""Independent Decimal120 radius/included-angle/chord-direction expectations
from original binary64 inputs, with Fraction direction subtraction.
"""
from decimal import Decimal,localcontext
from fractions import Fraction as F
from pathlib import Path
import os
output=Path(os.environ["CAD_VERIFICATION_OUTPUT_DIR"]).resolve()
if not Path(os.environ["CAD_VERIFICATION_OUTPUT_DIR"]).is_absolute() or output.is_relative_to(Path.cwd()):
 raise ValueError("CAD_VERIFICATION_OUTPUT_DIR must name an existing temporary directory outside the checkout")
import json,runpy
h=runpy.run_path('verification/coordinator/m37-polyline-oracles.py')
trig,PI,df,fp,pt=[h[k] for k in ['trig','PI','df','fp','pt']]
D=Decimal.from_float

def expected(definition):
    start=definition['start'];s,d=fp(start),fp(definition['directionPoint']);v=d[0]-s[0],d[1]-s[1]
    length=df(v[0]*v[0]+v[1]*v[1]).sqrt();radius=D(definition['radius']);angle=D(definition['angle'])
    _,sine=trig(min(abs(angle),360-abs(angle))/2);chord=2*radius*sine
    dx,dy=chord*df(v[0])/length,chord*df(v[1])/length
    ex,ey=df(s[0])+dx,df(s[1])+dy;co,si=trig(angle/4);b=si/co
    cx,cy=(df(s[0])+ex)/2-dy*(1-b*b)/(4*b),(df(s[1])+ey)/2+dx*(1-b*b)/(4*b)
    rx,ry=df(s[0])-cx,df(s[1])-cy;points=[]
    for t in [Decimal(0),Decimal('.25'),Decimal('.5'),Decimal('.75'),Decimal(1)]:
        co,si=trig(angle*t);points.append(pt(cx+rx*co-ry*si,cy+rx*si+ry*co))
    return {'end':pt(ex,ey),'center':pt(cx,cy),'radius':float(radius),'bulge':float(b),'signedDegrees':float(angle),'chordLength':float(chord),'points':points}

def main():
    cases=[]
    with localcontext() as ctx:
        ctx.prec=120
        for tag,scale,ox,oy in [('unit',1.,0.,0.),('small',2.**-200,0.,0.),('large',2.**200,0.,0.),('translated',1.,1e6,-2e6)]:
            start=pt(ox+3*scale,oy-2*scale)
            for di,(dx,dy) in enumerate([(1,0),(0,1),(-3,4),(6,8),(3,-7),(-2,-5)]):
                direction=pt(start['x']+13*dx*scale,start['y']+13*dy*scale)
                for radius in [2,10,64]:
                    for angle in [30,90,180,270,350,359,-30,-90,-180,-270,-350,-359]:
                        definition={'start':start,'radius':radius*scale,'angle':angle,'directionPoint':direction}
                        cases.append({'id':f'{tag}_{di}_{radius}_{angle}','input':definition,'expected':expected(definition)})
    path=(output / 'm40-radius-angle-oracles.json')
    path.write_text('{\n  "schemaVersion":1,\n  "method":'+json.dumps(__doc__)+',\n  "cases":[\n'+',\n'.join('    '+json.dumps(c,separators=(',',':')) for c in cases)+'\n  ]\n}\n')
    print(json.dumps({'cases':len(cases)}))

if __name__=='__main__':main()
