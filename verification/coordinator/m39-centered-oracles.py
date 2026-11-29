"""Independent original-input centered-circle expectations using exact Fraction
classification and Decimal120 transcendental/radical geometry.
"""
from decimal import Decimal,localcontext
from fractions import Fraction as F
from pathlib import Path
import json,runpy
h=runpy.run_path('verification/coordinator/m37-polyline-oracles.py')
atan,trig,PI,df,fp,pt=[h[k] for k in ['atan','trig','PI','df','fp','pt']]
D=Decimal.from_float

def turn(a,b,clockwise):
    q=a[0]*b[0]+a[1]*b[1];c=a[0]*b[1]-a[1]*b[0]
    if not c:
        if q>0:return Decimal(0)
        return -PI if clockwise else PI
    absolute=PI/2 if not q else atan(df(abs(c/q)))
    if q<0:absolute=PI-absolute
    positive=absolute if c>0 else 2*PI-absolute
    return positive-2*PI if clockwise else positive

def expected(definition):
    start,center=definition['start'],definition['center'];s,c=fp(start),fp(center);a=s[0]-c[0],s[1]-c[1]
    r2=a[0]*a[0]+a[1]*a[1];r=df(r2).sqrt()
    if definition['kind']=='ray':
        d=fp(definition['endDirection']);v=d[0]-c[0],d[1]-c[1];theta=turn(a,v,definition['clockwise'])
        if not theta:return None
        factor=(df(r2)/df(v[0]*v[0]+v[1]*v[1])).sqrt()
        end=pt(df(c[0])+df(v[0])*factor,df(c[1])+df(v[1])*factor)
    elif definition['kind']=='angle':
        theta=D(definition['angle'])*PI/180;co,si=trig(D(definition['angle']))
        end=pt(df(c[0])+df(a[0])*co-df(a[1])*si,df(c[1])+df(a[0])*si+df(a[1])*co)
    else:
        length=F(abs(definition['chord']));rem=4*r2-length*length
        if rem<0:return None
        co=1-df(length*length/(2*r2));si=df(length)*df(rem).sqrt()/(2*df(r2))
        theta=PI if rem==0 else 2*atan(df(length)/df(rem).sqrt())
        if definition['chord']<0:theta=2*PI-theta;si=-si
        if definition['clockwise']:theta=-theta;si=-si
        end=pt(df(c[0])+df(a[0])*co-df(a[1])*si,df(c[1])+df(a[0])*si+df(a[1])*co)
    co,si=trig(theta*45/PI);b=si/co;points=[]
    for t in [Decimal(0),Decimal('.25'),Decimal('.5'),Decimal('.75'),Decimal(1)]:
        co,si=trig(theta*t*180/PI)
        points.append(pt(df(c[0])+df(a[0])*co-df(a[1])*si,df(c[1])+df(a[0])*si+df(a[1])*co))
    return {'center':center,'radius':float(r),'radiusSquaredExact':str(r2),'end':end,'signedDegrees':float(theta*180/PI),'bulge':float(b),'points':points}

def main():
    cases=[]
    with localcontext() as ctx:
        ctx.prec=120
        for tag,scale,ox,oy in [('unit',1.,0.,0.),('small',2.**-200,0.,0.),('large',2.**200,0.,0.),('translated',1.,1e6,-2e6)]:
            center=pt(ox+3*scale,oy-2*scale)
            for ri,(rx,ry) in enumerate([(10,0),(0,10),(-6,8),(-8,-6),(8,-6),(3,7)]):
                start=pt(center['x']+rx*scale,center['y']+ry*scale)
                for di,(dx,dy) in enumerate([(1,0),(0,1),(-1,0),(0,-1),(3,4),(-4,3),(2,1),(-3,-7)]):
                    ray=pt(center['x']+17*dx*scale,center['y']+17*dy*scale)
                    for clockwise in [False,True]:
                        definition={'kind':'ray','start':start,'center':center,'endDirection':ray,'clockwise':clockwise};oracle=expected(definition)
                        if oracle:cases.append({'id':f'ray_{tag}_{ri}_{di}_{clockwise}','input':definition,'expected':oracle})
                for angle in [30,90,180,270,350,359,-30,-90,-180,-270,-350,-359]:
                    definition={'kind':'angle','start':start,'center':center,'angle':angle}
                    cases.append({'id':f'angle_{tag}_{ri}_{angle}','input':definition,'expected':expected(definition)})
                for chord in [6,12,16,20,-6,-12,-16,-20]:
                    for clockwise in [False,True]:
                        definition={'kind':'chord','start':start,'center':center,'chord':chord*scale,'clockwise':clockwise};oracle=expected(definition)
                        if oracle:cases.append({'id':f'chord_{tag}_{ri}_{chord}_{clockwise}','input':definition,'expected':oracle})
    path=Path('verification/coordinator/m39-centered-oracles.json')
    path.write_text('{\n  "schemaVersion":1,\n  "method":'+json.dumps(__doc__)+',\n  "cases":[\n'+',\n'.join('    '+json.dumps(c,separators=(',',':')) for c in cases)+'\n  ]\n}\n')
    print(json.dumps({'cases':len(cases),**{kind:sum(c['input']['kind']==kind for c in cases) for kind in ['ray','angle','chord']}}))

if __name__=='__main__':main()
