"""Generate independent DXF controls or verify CAD Studio exports with ezdxf."""
import math
import os
import sys
from pathlib import Path
import ezdxf

out = Path(os.environ['CAD_OUTPUT_DIR']).resolve()
if out == Path.cwd() or Path.cwd() in out.parents:
    raise ValueError('CAD_OUTPUT_DIR must be outside the checkout')
out.mkdir(parents=True, exist_ok=True)
if '--check' in sys.argv:
    quarter, repeated = list(ezdxf.readfile(out / 'm49-export.dxf').modelspace())
    assert quarter.dxf.degree == 2 and list(quarter.knots) == [0, 0, 0, 1, 1, 1]
    assert all(abs(a-b) < 1e-14 for a, b in zip(quarter.weights, [1, math.sqrt(.5), 1]))
    midpoint = quarter.construction_tool().point(.5)
    assert abs(midpoint.x-math.sqrt(.5)) < 1e-14 and abs(midpoint.y-math.sqrt(.5)) < 1e-14
    assert list(repeated.knots) == [0, 0, 0, .25, .25, 1, 1, 1]
    for spline in ezdxf.readfile(out / 'm49-periodic.dxf').modelspace():
        knots = list(spline.knots)
        assert spline.dxf.degree == 3 and len(spline.control_points) == 7
        # ezdxf normalizes the entire expanded knot vector to [0, 1].
        first = (knots[3]-knots[0])/(knots[-1]-knots[0])
        last = (knots[-4]-knots[0])/(knots[-1]-knots[0])
        left = spline.construction_tool().derivative(first, 2)
        right = spline.construction_tool().derivative(last, 2)
        for a, b in zip(left, right):
            assert (a-b).magnitude < 1e-9, (a, b)
    edited_path = out / 'm50-edited.dxf'
    if '--m50' in sys.argv:
        edited = next(iter(ezdxf.readfile(edited_path).modelspace()))
        assert edited.dxf.degree == 4
        for parameter in [0, .1, .25, .5, .75, .9, 1]:
            point = edited.construction_tool().point(parameter)
            w = math.sqrt(.5); a = 1-parameter; denominator = a*a + 2*w*a*parameter + parameter*parameter
            x = (a*a + 2*w*a*parameter)/denominator; y = (2*w*a*parameter + parameter*parameter)/denominator
            assert abs(point.x-x) < 1e-12 and abs(point.y-y) < 1e-12
        print('PASS edited rational quarter via ezdxf')
    if '--m51' in sys.argv:
        fitted = next(iter(ezdxf.readfile(out / 'm51-edited.dxf').modelspace()))
        tool = fitted.construction_tool()
        for parameter, expected in [(0,(0,0)),(1/3,(2,3)),(2/3,(4,-1)),(1,(6,0))]:
            point = tool.point(parameter)
            assert math.hypot(point.x-expected[0],point.y-expected[1]) < 1e-9
        import runpy
        from decimal import Decimal, localcontext
        with localcontext() as context:
            context.prec = 80
            fit = {'points':[{'x':x,'y':y} for x,y in [(0,0),(2,3),(4,-1),(6,0)]],
                   'parameterization':'uniform','tolerance':0,'kinks':[1]}
            sites, coefficients = runpy.run_path('src/spline-fit.numeric.py')['polynomials'](fit,'open')
            def expected(span, local, order):
                values=[];step=sites[span+1]-sites[span]
                for axis in coefficients:
                    value=sum(axis[4*span+power] * Decimal(math.factorial(power)//math.factorial(power-order)) * local**(power-order) / step**order for power in range(order,4))
                    values.append(float(value))
                return values
            for span in range(3):
                for local in [Decimal('.2'),Decimal('.5'),Decimal('.8')]:
                    parameter=float(sites[span]+local*(sites[span+1]-sites[span]))
                    actual=tool.derivative(parameter,1)
                    for order in [0,1]:
                        x,y=expected(span,local,order)
                        assert math.hypot(actual[order].x-x,actual[order].y-y)<1e-8
            for span,local in [(0,Decimal('.99999999')),(1,Decimal('.00000001'))]:
                parameter=float(sites[span]+local*(sites[span+1]-sites[span]));actual=tool.derivative(parameter,1)[1]
                x,y=expected(span,local,1);assert math.hypot(actual.x-x,actual.y-y)<1e-7
        print('PASS edited kink fit interior and one-sided derivatives via ezdxf and Decimal')
    if '--m52' in sys.argv:
        item = next(iter(ezdxf.readfile(out / 'm52-converted.dxf').modelspace()))
        assert item.dxftype() == 'LWPOLYLINE'
        points = list(item.get_points('xyb'))
        assert len(points) >= 2 and any(abs(point[2]) > 0 for point in points)
        assert math.hypot(points[0][0]-1,points[0][1]) < 1e-9
        assert math.hypot(points[-1][0],points[-1][1]-1) < 1e-9
        for a,b in zip(points,points[1:]):
            dx,dy=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dy);bulge=a[2]
            if not bulge:
                for t in [.25,.5,.75]:
                    assert abs(math.hypot(a[0]+t*dx,a[1]+t*dy)-1)<.0011
                continue
            offset=length*(1-bulge*bulge)/(4*bulge)
            cx=(a[0]+b[0])/2-dy/length*offset;cy=(a[1]+b[1])/2+dx/length*offset
            radius=math.hypot(a[0]-cx,a[1]-cy);start=math.atan2(a[1]-cy,a[0]-cx);sweep=4*math.atan(bulge)
            for t in [.25,.5,.75]:
                x=cx+radius*math.cos(start+t*sweep);y=cy+radius*math.sin(start+t*sweep)
                assert abs(math.hypot(x,y)-1)<.0011 and x>=-1e-9 and y>=-1e-9
        print('PASS converted spline exports editable bulged polyline with quarter-circle locus')
    if '--m53' in sys.argv:
        periodic,clamped=list(ezdxf.readfile(out / 'm53-forms.dxf').modelspace())
        def parameter(entity, fraction):
            knots=list(entity.construction_tool().knots());degree=entity.dxf.degree
            return knots[degree]+fraction*(knots[-degree-1]-knots[degree])
        for fraction in [0,.05,.2,.4,.6,.8,.95,1]:
            a=periodic.construction_tool().point(parameter(periodic,fraction))
            b=clamped.construction_tool().point(parameter(clamped,fraction))
            assert (a-b).magnitude<1e-9,(fraction,a,b)
        print('PASS periodic and clamped rational DXF locus via ezdxf')
    if '--m54' in sys.argv:
        original,first,last=list(ezdxf.readfile(out / 'm54-break.dxf').modelspace())
        def mapped(entity, fraction):
            tool=entity.construction_tool(); knots=list(tool.knots());degree=entity.dxf.degree
            return tool.point(knots[degree]+fraction*(knots[-degree-1]-knots[degree]))
        for piece,start,end in [(first,0,.25),(last,.75,1)]:
            for fraction in [0,.1,.25,.5,.75,.9,1]:
                a=mapped(original,start+(end-start)*fraction);b=mapped(piece,fraction)
                assert (a-b).magnitude<1e-9,(fraction,a,b)
        print('PASS original-domain rational Break pieces via ezdxf')
    if '--m55' in sys.argv:
        spline,ellipse=list(ezdxf.readfile(out / 'm55-joined.dxf').modelspace())
        assert spline.dxftype()=='SPLINE' and ellipse.dxftype()=='ELLIPSE'
        curve=spline.construction_tool(); knots=list(curve.knots()); degree=spline.dxf.degree
        a,b=knots[degree],knots[-degree-1]
        q=curve.point(a+(b-a)*.25);r=curve.point(a+(b-a)*.75)
        assert math.hypot(q.x-math.sqrt(.5),q.y-math.sqrt(.5))<1e-9
        assert math.hypot(r.x+.5,r.y-1)<1e-9
        assert abs(ellipse.dxf.start_param)<1e-12 and abs(ellipse.dxf.end_param-1.5*math.pi)<1e-12
        print('PASS joined rational/line spline and extended ellipse via ezdxf')
    if '--m56' in sys.argv:
        first,last=list(ezdxf.readfile(out / 'm56-break.dxf').modelspace())
        assert first.dxftype()=='ELLIPSE' and last.dxftype()=='ELLIPSE'
        for entity,start,end in [(first,0,math.pi/6),(last,math.pi/3,math.pi/2)]:
            assert math.hypot(entity.dxf.major_axis.x-4,entity.dxf.major_axis.y)<1e-10
            assert abs(entity.dxf.ratio-.5)<1e-12
            assert abs(entity.dxf.start_param-start)<1e-8 and abs(entity.dxf.end_param-end)<1e-8
            for fraction in [0,.25,.5,.75,1]:
                angle=start+(end-start)*fraction
                point=next(entity.construction_tool().vertices([angle]))
                assert math.hypot(point.x-4*math.cos(angle),point.y-2*math.sin(angle))<1e-8
        print('PASS retained elliptical DXF intervals via ezdxf')
    if '--m57' in sys.argv:
        target, boundary = list(ezdxf.readfile(out / 'm57-trim.dxf').modelspace())
        assert target.dxftype() == boundary.dxftype() == 'ELLIPSE'
        assert abs(target.dxf.start_param - math.pi/3) < 1e-8
        assert abs((target.dxf.end_param - target.dxf.start_param) % (2*math.pi) - 4*math.pi/3) < 1e-8
        for fraction in [0,.25,.5,.75,1]:
            angle = math.pi/3 + fraction * 4*math.pi/3
            point = next(target.construction_tool().vertices([angle]))
            assert math.hypot(point.x-4*math.cos(angle),point.y-2*math.sin(angle)) < 1e-8
        print('PASS wrapped ellipse Trim original-space interval via ezdxf')
    if '--m58' in sys.argv:
        entities=list(ezdxf.readfile(out / 'm58-trim-extend.dxf').modelspace())
        assert len(entities)==4 and all(e.dxftype()=='SPLINE' for e in entities)
        original, first, last, extended = entities
        def point(e, f):
            curve=e.construction_tool(); knots=list(curve.knots()); degree=e.dxf.degree
            return curve.point(knots[degree]+f*(knots[-degree-1]-knots[degree]))
        for entity in [first,last]:
            for f in [0,.25,.5,.75,1]:
                q=point(entity,f);assert abs(q.x*q.x+q.y*q.y-1)<1e-8
        for f in [0,.1,.25,.4,.5]:
            a=point(original,2*f);b=point(extended,f);assert (a-b).magnitude<1e-8
        for f in [.5,.625,.75,.875,1]:
            q=point(extended,f);assert abs(q.y-1)<1e-8
        print('PASS rational Trim intervals and straight tangent Extend via ezdxf')
    if '--m59' in sys.argv:
        original, first, last, extended = list(ezdxf.readfile(out / 'm59-pair.dxf').modelspace())
        def point(e, f):
            curve=e.construction_tool(); knots=list(curve.knots()); degree=e.dxf.degree
            return curve.point(knots[degree]+f*(knots[-degree-1]-knots[degree]))
        for entity in [first,last]:
            for f in [0,.25,.5,.75,1]:
                q=point(entity,f);assert abs(q.x*q.x+q.y*q.y-1)<1e-8
        for f in [0,.1,.25,.4,.5]:
            assert (point(original,2*f)-point(extended,f)).magnitude<1e-8
        for f in [.5,.625,.75,.875,1]: assert abs(point(extended,f).y-1)<1e-8
        print('PASS spline-pair Trim and tangent Extend original-space via ezdxf')
    print('PASS ezdxf rational, repeated knots and weighted periodic C2 seam')
    sys.exit()
doc = ezdxf.new('R2010')
s = doc.modelspace().add_spline(); s.dxf.degree = 2; s.dxf.flags = 4
s.control_points = [(1,0,0),(1,1,0),(0,1,0)]; s.knots = [0,0,0,1,1,1]
s.weights = [1,math.sqrt(.5),1]; s.fit_points = [(1,0,0),(.7,.7,0),(0,1,0)]
doc.modelspace().add_line((0,0),(2,0))
doc.saveas(out / 'm49-independent.dxf')
doc = ezdxf.new('R2010'); doc.modelspace().add_spline(fit_points=[(0,0,0),(1,1,0),(2,0,0),(3,1,0)])
doc.saveas(out / 'm49-fit-only.dxf')
doc = ezdxf.new('R2010'); s = doc.modelspace().add_spline(); s.dxf.degree = 2
s.control_points = [(0,0,0),(1,1,1),(2,0,0)]; s.knots = [0,0,0,1,1,1]
doc.modelspace().add_line((0,0),(2,0)); doc.saveas(out / 'm49-nonplanar.dxf')
