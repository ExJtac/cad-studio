"""Independent finite spline pairs using exact Cox polynomials and SymPy.

Install the pinned acceptance requirements. Each eliminant root is checked
against the original specialized equations over a real algebraic field.
Common factors are partitioned at symbolic projection events; elimination
alone is never accepted as a finite real contact.
"""
from decimal import Decimal as D, localcontext
from fractions import Fraction as F
from pathlib import Path
import hashlib
import json
import math
import os
import runpy
import subprocess
import sys
import time
import sympy as S

ROOT=Path(__file__).resolve().parents[1]
edge=runpy.run_path(str(ROOT/'src/spline-edge.numeric.py'))
spans,definition,domain,rational,dec=[edge[k] for k in ['spans','definition','domain','rational','dec']]
p,spline,line,ellipse=[edge[k] for k in ['p','spline','line','ellipse']]
U,V=S.symbols('u v')
stats={'finitePairs':0,'rejectedProjectedRoots':0,'commonFactorCells':0}


def expression(poly,symbol):
    return S.Add(*[S.Rational(x.numerator,x.denominator)*symbol**i for i,x in enumerate(poly)])


def rational_value(x):
    if x.is_Rational:return F(int(x.p),int(x.q))
    return F(str(S.N(x,110)))


def unit_roots(poly,symbol):
    poly=S.Poly(poly,symbol)
    if poly.is_zero:return None
    return list(dict.fromkeys(r for r in poly.real_roots(radicals=False) if r>=0 and r<=1))


def finite_fiber(f,g,at):
    field=S.QQ if at.is_Rational else S.QQ.algebraic_field(at)
    root=field.from_sympy(at)
    def specialize(form):
        coefficients=[]
        for coefficient in S.Poly(form,V).all_coeffs():
            value=field.zero
            for c in S.Poly(coefficient,U).all_coeffs():value=value*root+field.from_sympy(c)
            coefficients.append(value)
        return S.Poly.from_list(coefficients,V,domain=field)
    a=specialize(f);b=specialize(g)
    common=S.gcd(a,b)
    return 1 if common.is_zero else common.count_roots(0,1)


def projection_events(h):
    content=S.Poly(h,V).primitive()[0]
    poly=S.Poly(h,V,domain=S.QQ.frac_field(U)).sqf_part()
    h=S.cancel(poly.as_expr());h=S.fraction(h)[0]
    forms=[content,h.subs(V,0),h.subs(V,1),S.Poly(h,V).LC(),S.discriminant(h,V)]
    roots=[S.Integer(0),S.Integer(1)]
    for form in forms:
        found=unit_roots(form,U)
        if found is not None:roots.extend(found)
    return h,sorted(set(roots))


def span_pairs(first,second):
    a0,a1,aa,aw=first;b0,b1,bb,bw=second
    ax,ay=[expression(a,U) for a in aa];wa=expression(aw,U)
    bx,by=[expression(b,V) for b in bb];wb=expression(bw,V)
    f=S.expand(ax*wb-bx*wa);g=S.expand(ay*wb-by*wa)
    eliminant=S.resultant(f,g,V)
    if eliminant!=0:candidates=unit_roots(eliminant,U)
    else:
        common=S.gcd(f,g)
        if not common:raise ValueError('two constant identical spans')
        h,candidates=projection_events(common)
        # Residual isolated components remain candidates even with common locus.
        residual=S.resultant(S.cancel(f/common),S.cancel(g/common),V)
        extra=unit_roots(residual,U)
        if extra:candidates=sorted(set([*candidates,*extra]))
        for left,right in zip(candidates,candidates[1:]):
            if left==right:continue
            sample=S.Rational(str(S.N((left+right)/2,90)))
            assert left<sample<right
            poly=S.Poly(h.subs(U,sample),V)
            stats['commonFactorCells']+=1
            if poly.is_zero or poly.count_roots(0,1)>0:raise ValueError('positive overlap')
    result=[]
    for at in candidates:
        count=finite_fiber(f,g,at)
        if count:
            stats['finitePairs']+=int(count)
            result.append(S.Rational(a0.numerator,a0.denominator)+(S.Rational((a1-a0).numerator,(a1-a0).denominator))*at)
        else:stats['rejectedProjectedRoots']+=1
    return result


def paired_cuts(source,boundaries):
    found=[]
    for boundary in boundaries:
        if boundary['kind']!='spline':
            found.extend(S.Rational(u.numerator,u.denominator) for u,_ in edge['contacts'](source,[boundary]));continue
        for a in spans(definition(source)):
            for b in spans(definition(boundary)):found.extend(span_pairs(a,b))
    # SymPy's exact algebraic comparisons establish order. All values are
    # subsequently evaluated at110 digits only for Decimal locus probes.
    unique=[]
    for value in sorted(found):
        if not unique or value!=unique[-1]:unique.append(value)
    return [rational_value(v) for v in unique]


def ray_contact(source,boundaries,endpoint):
    origin,direction,order=edge['endpoint_ray'](source,endpoint);found=[]
    for boundary in boundaries:
        if boundary['kind']!='spline':
            _,_,point,_=edge['extended_contact'](source,[boundary],endpoint)
            axis=0 if direction[0] else 1;found.append(((point[axis]-origin[axis])/direction[axis],point));continue
        for lo,hi,axes,w in spans(definition(boundary)):
            x,y=[expression(a,V)-S.Rational(q.numerator,q.denominator)*expression(w,V) for a,q in zip(axes,origin)]
            equation=S.expand(x*S.Rational(direction[1])-y*S.Rational(direction[0]))
            roots=unit_roots(equation,V)
            if roots is None:raise ValueError('ray overlap')
            for t in roots:
                point=tuple(S.cancel(expression(a,V)/expression(w,V)).subs(V,t) for a in axes)
                axis=0 if direction[0] else 1;station=S.cancel((point[axis]-S.Rational(origin[axis]))/S.Rational(direction[axis]))
                if station>0:found.append((rational_value(station),tuple(rational_value(q) for q in point)))
    if not found:raise ValueError('no-contact')
    return origin,direction,min(found)[1],order


def polynomial_curve(x,y,degree):
    axes=[[F(S.Poly(poly,U).nth(i)) for i in range(degree+1)] for poly in [x,y]]
    points=[]
    for k in range(degree+1):
        point=[sum(a[j]*F(math.comb(k,j),math.comb(degree,j)) for j in range(k+1)) for a in axes]
        assert all(F(float(z))==z for z in point),('non-native fixture',point)
        points.append(p(*map(float,point)))
    return spline(points,degree)


def cases():
    out=[]
    def case(name,target,boundaries,pick=None,endpoint=None,error=None):
        out.append({'id':name,'target':{'id':'target','layerId':'0',**target},'boundaries':[{'id':f'b{i}','layerId':'0',**b} for i,b in enumerate(boundaries)],'mode':'extend' if endpoint else 'trim',**({'endpoint':endpoint} if endpoint else {'pick':pick}),**({'error':error} if error else {})})
    parabola=polynomial_curve(2*U,2*U**2,2)
    vertical=lambda x:spline([p(x,-3),p(x,0),p(x,3)])
    horizontal=lambda y:spline([p(-3,y),p(0,y),p(3,y)])
    case('parabola-spline-prefix',parabola,[vertical(1)],p(0,0))
    case('parabola-spline-middle',parabola,[vertical(.5),vertical(1.5)],p(1,.5))
    quarter=spline([p(1,0),p(1,1),p(0,1)],weights=[1.,1.,2.])
    case('rational-quarter-line',quarter,[horizontal(.5)],p(1,0))
    case('rational-quarter-support-outside-domains',quarter,[spline([p(.5,0),p(.5,1),p(-.5,1)],weights=[1.,1.,2.])],p(1,0),error='no-contact')
    case('rational-quarter-pair',quarter,[spline([p(.5,1),p(-.5,1),p(-.5,0)],weights=[1.,1.,2.])],p(1,0))
    arch=polynomial_curve(2*U,2*U*(1-U),2)
    case('quadratic-tangency',arch,[horizontal(.5)],p(0,0))
    case('quadratic-near-secant',arch,[horizontal(.5-2**-30)],p(1,.5))
    case('quadratic-near-miss',arch,[horizontal(.5+2**-30)],p(1,.5),error='no-contact')
    case('finite-endpoint',parabola,[spline([p(1,.5),p(1,1),p(1,1.5)])],p(0,0))
    case('finite-endpoint-real-gap',parabola,[spline([p(1,.5+2**-30),p(1,1),p(1,1.5)])],p(0,0),error='no-contact')
    # The eliminant contains real target stations whose boundary parameters
    # are outside its finite domain; they must not cut the source.
    case('finite-pair-excludes-extension',parabola,[spline([p(1,2),p(1,3),p(1,4)])],p(0,0),error='no-contact')
    cubic=polynomial_curve(3*U,12*U*(U-S.Rational(1,2))*(U-1),3)
    case('cubic-three-crossings',cubic,[horizontal(0)],p(1,0))
    case('mixed-native-spline-duplicates',parabola,[vertical(1),line(p(1,-2),p(1,3))],p(0,0))
    case('duplicate-spline-boundaries',parabola,[vertical(1),vertical(1)],p(0,0))
    reversed_boundary={**vertical(1),'controlPoints':vertical(1)['controlPoints'][::-1]}
    case('reversed-spline-boundary',parabola,[vertical(1),reversed_boundary],p(0,0))
    for endpoint in ['start','end']:
        case('spline-tangent-extend-'+endpoint,quarter,[vertical(-2),horizontal(-2)],endpoint=endpoint)
    cutter=spline([p(2,1),p(3,-2),p(4,1)])
    case('nearest-two-ray-hits',spline([p(0,0),p(.5,0),p(1,0)]),[cutter],endpoint='end')
    case('coincident-positive-overlap',parabola,[polynomial_curve(1+U,(1+U)**2/2,2)],p(0,0),error='overlap')
    case('coincident-disjoint',parabola,[polynomial_curve(3+U,(3+U)**2/2,2)],p(0,0),error='no-contact')
    case('coincident-endpoint-only',parabola,[polynomial_curve(2+U,(2+U)**2/2,2)],p(0,0),error='no-contact')
    x=20*(U-S.Rational(1,2))**2*(U-2)
    touch=polynomial_curve(x,x*x,6);positive=polynomial_curve(U,U*U,2)
    case('common-locus-isolated-interior-touch',touch,[positive],p(-10,100))
    case('common-locus-touch-overlap-control',touch,[polynomial_curve(-1+2*U,(-1+2*U)**2,2)],p(-10,100),error='overlap')
    case('complex-boundary-fiber',parabola,[spline([p(1,2.25),p(1,1.75),p(1,2.25)])],p(0,0),error='no-contact')
    case('two-boundary-preimages-one-cut',parabola,[spline([p(1,-1),p(1,5),p(1,-1)])],p(0,0))
    cusp=polynomial_curve(1+3*(U-S.Rational(1,2))**2,S.Rational(1,2)+3*(U-S.Rational(1,2))**3,3)
    case('singular-finite-fiber',parabola,[cusp],p(0,0))
    case('algebraic-target-singular-fiber',polynomial_curve(6*U**2,18*U**4,4),[cusp],p(0,0))
    elevated=polynomial_curve(1+0*U,-5+10*U,5)
    case('degree-elevated-boundary-duplicate',parabola,[vertical(1),elevated],p(0,0))
    subdivided=spline([p(1,-3),p(1,-1.5),p(1,0),p(1,0),p(1,1.5),p(1,3)],2,knots=[0.,0.,0.,.5,.5,.5,1.,1.,1.])
    case('subdivided-boundary-duplicate',parabola,[vertical(1),subdivided],p(0,0))
    exact_source=polynomial_curve(3*U,3*U**2,2)
    case('degree-elevated-common-overlap',exact_source,[polynomial_curve(3*U,3*U**2,3)],p(0,0),error='overlap')
    case('degree-elevated-common-endpoint',exact_source,[polynomial_curve(3+3*U,3*(1+U)**2,3)],p(0,0),error='no-contact')
    high_a=spline([p(i,(i%5)-2) for i in range(26)],25)
    high_b=spline([p(i,(i%5)-2+(-1)**i) for i in range(26)],25)
    case('degree25-order25-contact',high_a,[high_b],p(0,-2))
    generic_a=spline([p(-2,-1),p(-1,3),p(1,-3),p(2,1)],3,weights=[1.,1.5,.75,2.])
    generic_b=spline([p(-2,1),p(1,2),p(-1,-2),p(2,-1)],3,weights=[1.,2.,1.,1.5])
    case('generic-weighted-cubic-pair',generic_a,[generic_b],p(-2,-1))
    return out


def main():
    names=sorted(str(p.relative_to(ROOT)) for p in (ROOT/'src').glob('*.ts') if p.name.startswith(('spline','ellipse','polyline','bernstein','polynomial','algebraic')) and not p.name.endswith(('.test.ts','.render.ts')))
    hashes=lambda:{n:hashlib.sha256((ROOT/n).read_bytes()).hexdigest() for n in names}
    before=hashes();inputs=cases()
    if len(sys.argv)>1:
        requested=set(sys.argv[1:]);inputs=[case for case in inputs if case['id'] in requested]
        assert {case['id'] for case in inputs}==requested,'unknown case selection'
    started=time.monotonic();print('producer start',file=sys.stderr,flush=True)
    run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',edge['JS']],cwd=ROOT,input=json.dumps(inputs),capture_output=True,text=True,check=True,timeout=45)
    print(f'producer completed {time.monotonic()-started:.3f}s',file=sys.stderr,flush=True)
    outputs=json.loads(run.stdout);counts={'cases':0,'coordinates':0,'derivatives':0,'intervals':0,'extensions':0,'refusals':0};failures=[]
    for s,o in zip(inputs,outputs,strict=True):
        print('oracle '+s['id'],file=sys.stderr,flush=True)
        try:
            expected_error=None
            try:
                if s['mode']=='trim':expected=edge['trim_intervals'](s['target'],s['boundaries'],s['pick'],paired_cuts(s['target'],s['boundaries']))
                else:ray=ray_contact(s['target'],s['boundaries'],s['endpoint'])
            except ValueError as error:expected_error=str(error)
            if s.get('error'):
                assert expected_error and (s['error']=='overlap')==('overlap' in expected_error),(s['error'],expected_error)
                assert 'error' in o and o['unchanged'],o
                message=o['error'].lower();assert not any(word in message for word in ['not implemented','not supported','only lines']),o
                assert any(word in message for word in (['overlap','coincident'] if s['error']=='overlap' else ['no ','do not cut','does not cut'])),o
                counts['refusals']+=1;counts['cases']+=1;continue
            assert not expected_error,expected_error
            assert 'error' not in o,o
            if s['mode']=='trim':
                assert len(expected)==len(o['pieces']),(expected,o)
                for shape,mappings,wanted in zip(o['pieces'],o['plan']['intervals'],expected,strict=True):
                    assert shape['degree']==s['target']['degree'];assert len(mappings)==len(wanted)
                    period=domain(definition(s['target']))[1]-domain(definition(s['target']))[0]
                    for mapping,(lo,hi) in zip(mappings,wanted,strict=True):
                        assert abs(F(mapping['source'][0])-lo)<=period/F(10**10) and abs(F(mapping['source'][1])-hi)<=period/F(10**10)
                        edge['check_mapping'](s['target'],shape,mapping,counts)
            else:
                shape=o['pieces'][0];plan=o['plan'];assert len(o['pieces'])==1
                for mapping in plan['intervals']:edge['check_mapping'](s['target'],shape,mapping,counts)
                origin,direction,endpoint,order=ray;lo,hi=map(F,plan['extension']);assert lo<hi
                a,b=(endpoint,origin) if s['endpoint']=='start' else (origin,endpoint);length=sum((x-y)**2 for x,y in zip(a,b));last=D(-1)
                for i in range(17):
                    at=lo+(hi-lo)*F(i,16);got=rational(definition(shape),dec(at),'left' if i==16 else 'right')[0]
                    delta=[dec(b[j]-a[j]) for j in range(2)];offset=[got[j]-dec(a[j]) for j in range(2)];station=sum(x*y for x,y in zip(offset,delta))/dec(length)
                    assert D('-1e-10')<=station<=D('1.0000000001') and station+D('1e-10')>=last
                    assert abs(offset[0]*delta[1]-offset[1]*delta[0])<=dec(length)*D('1e-9')
                    if i in [0,16]:assert abs(station-D(i//16))<D('1e-9')
                    last=station;counts['coordinates']+=2
                counts['extensions']+=1
            counts['cases']+=1
        except Exception as error:failures.append({'id':s['id'],'error':repr(error)})
    stable=before==hashes();print(json.dumps({'cases':len(inputs),'passed':counts,'symbolic':stats,'sympyVersion':S.__version__,'sourceStable':stable,'sourceFiles':before,'failures':failures},indent=2));return bool(failures) or not stable


if __name__=='__main__':
    with localcontext() as ctx:
        ctx.prec=150
        raise SystemExit(main())
