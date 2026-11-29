"""Independent triple-tangency oracle: Fraction topology, Decimal300 realization.
This corpus deliberately uses rational source-line lengths, so every matrix,
rank, quadratic discriminant and radius/coincidence predicate is exact Fraction.
No application or OCCT imports. Decimal is used only after exact root admission.
"""
from fractions import Fraction as F
from decimal import Decimal as D, getcontext
from itertools import product
from math import isqrt
from pathlib import Path
import json
getcontext().prec=300

def f(x):return F.from_float(float(x))
def dec(x):return D(x.numerator)/D(x.denominator)
def p(x,y):return {'x':float(x),'y':float(y)}
def line(a,b):return {'kind':'line','start':p(*a),'end':p(*b)}
def circle(o,r):return {'kind':'circle','center':p(*o),'radius':float(r)}
def rational_sqrt(x):
 a=isqrt(x.numerator);b=isqrt(x.denominator)
 assert a*a==x.numerator and b*b==x.denominator,'Corpus line length is not rational'
 return F(a,b)
def dot(a,b):return sum(x*y for x,y in zip(a,b))
def cross(a,b):return (a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0])
def determinant(rows):return dot(rows[0],cross(rows[1],rows[2]))
def sign(x):return (x>0)-(x<0)
def radical_sign(x,y,d):
 if not y or not d:return sign(x)
 if not x:return sign(y)
 if sign(x)==sign(y):return sign(x)
 return sign(x)*sign(x*x-y*y*d)
def exact_affine_sign(a,b,root):
 x,y,d=root;return radical_sign(a+b*x,b*y,d)
def value(a,b,root):
 x,y,d=root;return dec(a+b*x)+dec(b*y)*dec(d).sqrt()
def roots(a,b,c):
 if not a:
  return [] if not b else [(-c/b,F(0),F(0))]
 d=b*b-4*a*c
 if d<0:return []
 return [(-b/(2*a),F(k)/(2*a),d) for k in ([0] if not d else [-1,1])]
def contacts(sources,signs,center,radius):
 out=[]
 for source,s in zip(sources,signs):
  if source['kind']=='line':
   start=[dec(f(source['start'][k])) for k in ['x','y']]
   vector=[dec(f(source['end'][k])-f(source['start'][k])) for k in ['x','y']]
   t=dot([center[i]-start[i] for i in range(2)],vector)/dot(vector,vector)
   out.append([start[i]+t*vector[i] for i in range(2)])
  else:
   origin=[dec(f(source['center'][k])) for k in ['x','y']];sr=dec(f(source['radius']))
   out.append([origin[i]+s*sr*(center[i]-origin[i])/(radius+s*sr) for i in range(2)])
 return out

def solutions(sources):
 result=[]
 for signs in product([-1,1],repeat=3):
  rows=[];rhs=[];circles=[]
  for source,s in zip(sources,signs):
   if source['kind']=='line':
    x,y=[f(source['start'][k]) for k in ['x','y']]
    dx=f(source['end']['x'])-x;dy=f(source['end']['y'])-y
    rows.append([-dy,dx,-s*rational_sqrt(dx*dx+dy*dy)]);rhs.append(-dy*x+dx*y)
   else:circles.append((source,s))
  if not circles:
   det=determinant(rows)
   if not det:continue  # Explicit degenerate controls are separate from this corpus.
   origin=[]
   for i in range(3):
    matrix=[[rhs[j] if k==i else rows[j][k] for k in range(3)] for j in range(3)]
    origin.append(determinant(matrix)/det)
   direction=[F(0)]*3;candidate_roots=[(F(0),F(0),F(0))]
  else:
   ref,refsign=circles[0];ox,oy=[f(ref['center'][k]) for k in ['x','y']];sr=f(ref['radius'])
   for source,s in circles[1:]:
    x,y=[f(source['center'][k]) for k in ['x','y']];r=f(source['radius'])
    rows.append([2*(x-ox),2*(y-oy),2*(s*r-refsign*sr)])
    rhs.append(x*x+y*y-r*r-ox*ox-oy*oy+sr*sr)
   direction=list(cross(*rows))
   if not any(direction):continue  # Lower-rank families are separate exact fixtures.
   free=max(range(3),key=lambda i:abs(direction[i]));i,j=[k for k in range(3) if k!=free]
   det=rows[0][i]*rows[1][j]-rows[0][j]*rows[1][i]
   origin=[F(0)]*3
   origin[i]=(rhs[0]*rows[1][j]-rows[0][j]*rhs[1])/det
   origin[j]=(rows[0][i]*rhs[1]-rhs[0]*rows[1][i])/det
   delta=[origin[0]-ox,origin[1]-oy,origin[2]+refsign*sr]
   a=direction[0]**2+direction[1]**2-direction[2]**2
   b=2*(direction[0]*delta[0]+direction[1]*delta[1]-direction[2]*delta[2])
   c=delta[0]**2+delta[1]**2-delta[2]**2
   candidate_roots=roots(a,b,c)
  for root in candidate_roots:
   if exact_affine_sign(origin[2],direction[2],root)<=0:continue
   same=False
   for source,_ in circles:
    if all(exact_affine_sign(origin[i]-f(source['center'][k]),direction[i],root)==0 for i,k in enumerate(['x','y'])) and exact_affine_sign(origin[2]-f(source['radius']),direction[2],root)==0:same=True
   if same:continue
   actual=[value(origin[i],direction[i],root) for i in range(3)]
   center=actual[:2];radius=actual[2];touches=contacts(sources,signs,center,radius)
   result.append({'center':center,'radius':radius,'contacts':touches,'signs':signs})
 return result

def xy(a):return p(*a)
bases=[
 ('lll-345',[line((0,0),(0,10)),line((0,0),(10,0)),line((4,0),(0,3))]),
 ('lll-oblique',[line((-10,0),(10,0)),line((0,5),(3,9)),line((10,0),(10,10))]),
 ('lll-parallel',[line((-10,0),(10,0)),line((-10,4),(10,4)),line((0,-10),(0,10))]),
 ('llc-known',[line((0,-10),(0,10)),line((-10,0),(10,0)),circle((2,5),1)]),
 ('llc-irrational-radius',[line((0,-10),(0,10)),line((-10,0),(10,0)),circle((0,4),1)]),
 ('llc-parallel',[line((-10,0),(10,0)),line((-10,4),(10,4)),circle((10,2),1)]),
 ('lcc-known',[line((-10,0),(10,0)),circle((-3,2),1),circle((3,2),1)]),
 ('lcc-on-line',[line((-10,0),(10,0)),circle((-3,0),1),circle((3,0),1)]),
 ('ccc-eight',[circle((-3,0),1),circle((3,0),1),circle((0,4),1)]),
 ('ccc-symmetric',[circle((3,0),1),circle((-3,0),1),circle((0,3),1)]),
 ('ccc-unequal',[circle((0,0),1),circle((6,0),2),circle((0,8),3)]),
 ('ccc-concentric-pair',[circle((0,0),1),circle((0,0),3),circle((3,0),1)]),
]
records=[];counts={}
for label,scale,offset in [('base',1,0),('translated',.125,1e6),('large-translated',1024,1e9),('small-binary',2**-200,0),('large-binary',2**200,0)]:
 def transform(p):return {'x':offset+p['x']*scale,'y':-offset+p['y']*scale}
 def shape(s):return {'kind':'line','start':transform(s['start']),'end':transform(s['end'])} if s['kind']=='line' else {'kind':'circle','center':transform(s['center']),'radius':s['radius']*scale}
 for name,base in bases:
  sources=list(map(shape,base));found=solutions(sources);counts[name+'-'+label]=len(found)
  assert found,(name,label)
  for i,c in enumerate(found):
   picks=list(map(xy,c['contacts']))
   # Rounded picks must still prefer this exact candidate in the fixture.
   def score(candidate):return sum(sum((touch[j]-dec(f(pick[k])))**2 for j,k in enumerate(['x','y'])) for touch,pick in zip(candidate['contacts'],picks))
   assert min(found,key=score) is c,(name,i,label)
   records.append({'id':name+'-'+str(i)+'-'+label,'operands':[{'source':s,'pick':p} for s,p in zip(sources,picks)],'expected':{'center':xy(c['center']),'radius':float(c['radius']),'contacts':list(map(xy,c['contacts']))},'exactSigns':c['signs']})
report={'schemaVersion':1,'oracle':'Exact Fraction matrix/quadratic/admissibility predicates with rational-length line fixtures; Decimal300 realization and rounded-pick ranking. No application imports. Lower-rank cases require separate controls.','candidateCounts':counts,'cases':records}
Path(__file__).with_suffix('.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps({'cases':len(records),'baseCounts':{k:v for k,v in counts.items() if k.endswith('-base')}}))
