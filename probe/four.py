import sys,os,time,shutil,subprocess,tempfile
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from lib import *
dist=os.path.join(ROOT,'dist');real=os.environ.get('REAL','')
no=tempfile.mkdtemp()
for c in os.listdir(real):
    if c!='opencode':os.symlink(os.path.join(real,c),f'{no}/{c}')
def e(h,r=real):return {'PATH':f'{r}:/usr/bin:/bin:/usr/sbin:/sbin','HOME':h,'TERM':'xterm-256color','FAVO_PRICES_URL':'http://127.0.0.1:9/x'}
for a in(1,3,5):
    h=home(a);p=home(a);tui(f'{dist}/favo',e(h),window=30,quiet=3);tui(f'{dist}/favo-oc',e(p),window=30,quiet=3)
    R={'main':[], 'answers remembered':[], 'main, no opencode installed':[]}
    for i in range(3 if a==5 else 5):
        R['main'].append(tui(f'{dist}/favo',e(h),window=30,quiet=3));R['answers remembered'].append(tui(f'{dist}/favo-oc',e(p),window=30,quiet=3));R['main, no opencode installed'].append(tui(f'{dist}/favo',e(h,no),window=30,quiet=3))
    for n,r in R.items():
        x,c,d,u,m=zip(*r);print(f'{a} accounts {n:<30} n={len(r)} account={f(c)} settled={f(d)} cpu={f(u)}',flush=True)
if MAC:
    b=shutil.which('brew');subprocess.run([b,'install','--formula','jq'],capture_output=True)
    for l,v in(('auto-update as favo asks',{'HOMEBREW_AUTO_UPDATE_SECS':'0'}),('no auto-update',{'HOMEBREW_NO_AUTO_UPDATE':'1'})):
        q=dict(os.environ);q.pop('HOMEBREW_NO_AUTO_UPDATE',None);q.update(v);bench(f'brew upgrade, nothing new, {l}',[b,'upgrade','--formula','jq'],n=3,env=q)
