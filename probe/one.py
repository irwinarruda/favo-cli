import sys,os,time,shutil,subprocess,tempfile
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from lib import *
dist=os.path.join(ROOT,'dist');bins=[(n,p) for n,p in(('now',f'{dist}/favo'),('fast64',f'{dist}/favo-fast'),('v021',f'{dist}/favo-021')) if os.path.exists(p)]
sh=lambda c:print('$',c,'\n',subprocess.run(c,shell=True,capture_output=True,text=True,timeout=40).stdout.strip()[:1500],flush=True)
if MAC:sh('sw_vers -productVersion; uname -m; sysctl -n hw.ncpu machdep.cpu.brand_string; csrutil status; spctl --status; ls -la /Applications | wc -l')
else:sh('uname -sm; nproc')
h=home(1);h3=home(3)
print('\n== warm starts')
bench('/usr/bin/true',['/usr/bin/true'],n=21);bench('sh -c :',['/bin/sh','-c',':'],n=21)
bench('bun stub (compiled)',[f'{dist}/stub'],n=15)
bench('node -e 0',[shutil.which('node'),'-e','0'])
for n,p in bins:
    bench(f'{n} --version',[p,'--version'],env=env(h));bench(f'{n} list 1 account',[p,'list'],env=env(h));bench(f'{n} list 3 accounts',[p,'list'],env=env(h3),n=7)
    bench(f'{n} serve, stdin closed',[p,'serve','--stdio'],env=env(h));bench(f'{n} hook, not favo',[p,'hook','claude'],env=env(h))
    bench(f'{n} hook report',[p,'hook','claude'],env=env(h,FAVO_ACCOUNT='personal'))
    bench(f'{n} theme',[p,'theme'],env=env(h))
print('\n== first run of a freshly written copy, then second and third (n=5)')
d=tempfile.mkdtemp()
for n,p in bins+[('stub',f'{dist}/stub')]:
    A=[]
    for i in range(5):
        q=f'{d}/{n}{i}'
        with open(p,'rb') as s,open(q,'wb') as o:shutil.copyfileobj(s,o,1<<20)
        os.chmod(q,0o755);A.append([once([q,'--version'],env=env(h))[0] for _ in range(3)]);os.unlink(q)
    print(f'{n:<10}',*[f'run{i+1}={f([a[i] for a in A])}' for i in range(3)],flush=True)
if MAC:
    print('\n== mac tools')
    pl='/System/Applications/Calculator.app/Contents/Info.plist'
    bench('plutil present',['plutil','-extract','CFBundleIdentifier','raw','-o','-',pl],n=15);bench('plutil missing file',['plutil','-extract','CFBundleIdentifier','raw','-o','-','/Applications/Nope.app/Contents/Info.plist'],n=15)
    bench('ps x',['ps','x','-o','pid=,args='],n=15);bench('codesign --display',['/usr/bin/codesign','--display','--requirements','-',bins[0][1]]);bench('codesign --verify favo',['/usr/bin/codesign','--verify',bins[0][1]])
    bench('xattr -p',['/usr/bin/xattr','-p','com.apple.quarantine',bins[0][1]]);bench('osascript',['osascript','-e','1']);bench('security find',['security','find-generic-password','-s','nope-nope'])
    bench('zsh -ilc :',['/bin/zsh','-ilc',':'],env=env(h))
print('\n== comb')
for n,p in bins:
    btui(f'{n} comb 1 account, instant CLIs',p,env(h));btui(f'{n} comb 3 accounts, instant CLIs',p,env(h3));btui(f'{n} comb 3 accounts, CLIs 0.2s',p,env(h3,T_START='0.2',T_NET='0.8'),n=3,window=12)
log=f'{d}/log';shim=f'{d}/shim';os.makedirs(shim)
for c in('plutil','ps','open','osascript','security','zsh','sw_vers','uname','tailscale','ssh','git','which','defaults','dscl','xcrun'):
    r=shutil.which(c)
    if r:open(f'{shim}/{c}','w').write(f'#!/bin/sh\necho "{c} $*" >> "{log}"\nexec {r} "$@"\n');os.chmod(f'{shim}/{c}',0o755)
e=env(h,FAKE_LOG=log);e['PATH']=f'{shim}:'+e['PATH'];open(log,'w').close();tui(bins[0][1],e)
print('processes started by one comb open, 1 account:');sh(f"sed 's/ .*Info.plist/ <plist>/' {log} | sort | uniq -c | sort -rn")
