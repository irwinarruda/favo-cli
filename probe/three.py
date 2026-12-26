import sys,os,time,shutil,subprocess,tempfile,glob,random
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from lib import *
dist=os.path.join(ROOT,'dist');favo=f'{dist}/favo'
v=lambda *a:float(subprocess.run(['bun','probe/lib-steps.ts',*a],capture_output=True,text=True,cwd=ROOT).stdout.strip() or -1)
print('== one library step in its own process, ms')
for m in('fresh','again','touched','read'):print(m,f'n=9 {f([v(m) for _ in range(9)])}',flush=True)
k=f'{tempfile.mkdtemp()}/keep.dylib';subprocess.run(['bun','probe/lib-steps.ts','keep',k],cwd=ROOT)
print('kept file, next processes: first',v('kept',k),f'then n=9 {f([v("kept",k) for _ in range(9)])}',flush=True)
def touched():os.utime(k);return v('kept',k)
print(f'kept file, touched before each: n=9 {f([touched() for _ in range(9)])}',flush=True)
print('== comb, interleaved, n=15 each')
h=home(1);tui(favo,env(h));lib=[p for p in glob.glob(f'{h}/.favo/**/*opentui*',recursive=True) if os.path.isfile(p)]
print('kept library found',len(lib))
V={'v021':(f'{dist}/favo-021',env(h)),'now':(favo,env(h)),'now, library named by env':(favo,env(h,OPENTUI_LIB_PATH=lib[0])),'fast64':(f'{dist}/favo-fast',env(h)),'plutil patch':(f'{dist}/favo-plutil',env(h))}
R={n:[] for n in V}
for i in range(15):
    o=list(V);random.Random(i).shuffle(o)
    for n in o:R[n].append(tui(*V[n],quiet=.7))
for n,r in R.items():
    a,c,d,u,m=zip(*r);print(f'{n:<28} first_byte={f(a)} account={f(c)} settled={f(d)} cpu={f(u)}',flush=True)
print('== desktop.list over serve, comb of processes')
h5=home(5);real=os.environ.get('REAL','')
base={'PATH':f'{real}:/usr/bin:/bin:/usr/sbin:/sbin','TERM':'xterm-256color','FAVO_PRICES_URL':'http://127.0.0.1:9/x'}
btui('comb 5 accounts, real CLIs',favo,dict(base,HOME=h5),n=3,window=40,quiet=3)
