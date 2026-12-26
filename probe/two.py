import sys,os,time,shutil,subprocess,tempfile
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from lib import *
dist=os.path.join(ROOT,'dist');favo=f'{dist}/favo';fast=f'{dist}/favo-fast'
real=os.environ.get('REAL','')
h=home(1)
print('== real CLIs, signed out, throwaway HOME')
base={'PATH':f'{real}:/usr/bin:/bin:/usr/sbin:/sbin','HOME':h,'TERM':'xterm-256color'}
for c in(['claude','auth','status'],['claude','--version'],['codex','login','status'],['codex','--version'],['opencode','auth','list'],['opencode','--help'],['opencode','--version'],['agy','--version']):
    b=shutil.which(c[0],path=base['PATH'])
    if not b:print(c[0],'missing');continue
    r=once([b]+c[1:],env=base);print('  first ever',' '.join(c),f'{r[0]:.0f} ms',end='   ',flush=True)
    bench(' '.join(c),[b]+c[1:],n=7,env=base)
print('== comb with real CLIs')
btui('comb 1 account, real CLIs',favo,dict(base,FAVO_PRICES_URL='http://127.0.0.1:9/x'),n=5,window=15,quiet=2)
print('== token count')
def fixture(name,*a):
    d=f'{tempfile.mkdtemp()}/{name}';print(subprocess.run(['bun',f'{ROOT}/probe/gen-fixture.ts',d,*map(str,a)],capture_output=True,text=True).stdout.strip());return d
t=fixture('typical',30,20,2000,2);v=fixture('heavy',300,180,20000,3)
time.sleep(3)
for n,p in(('typical',t),('heavy',v)):
    e=env(p)
    for f0 in('.favo',):pass
    w=[]
    for i in range(5):
        subprocess.run(f'find {p}/.favo -name "token*" -maxdepth 3 -not -path "*/accounts/*" -exec rm -rf {{}} +',shell=True);w.append(once([favo,'usage','--tokens'],env=e)[:2])
    a,b=zip(*w);print(f'{n} tokens, nothing remembered n=5 wall={f(a)} cpu={f(b)}')
    bench(f'{n} tokens, remembered',[favo,'usage','--tokens'],env=e,n=7)
print('== idle comb, 10 s after settling')
def idle(b,e,label):
    pid,fd=pty.fork()
    if pid==0:os.execve(b,[b],e)
    fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',50,160,0,0))
    def cpu():
        o=subprocess.run(['ps','-o','time=','-p',str(pid)],capture_output=True,text=True).stdout.strip();p=o.replace('-',':').split(':');return sum(float(x)*m for x,m in zip(reversed(p),(1,60,3600)))
    def drain(s):
        n=0;end=time.perf_counter()+s
        while time.perf_counter()<end:
            r,_,_=select.select([fd],[],[],.05)
            if r:n+=len(os.read(fd,65536))
        return n
    drain(4);a=cpu();n=drain(10);print(label,f'cpu {cpu()-a:.2f} s in 10 s, {n} bytes drawn');os.kill(pid,9);os.wait4(pid,0);os.close(fd)
idle(favo,env(h),'idle comb');idle(favo,env(h,T_START='30'),'comb while CLIs hang (spinner)')
if MAC:
    print('== brew');b=shutil.which('brew')
    if b:bench('brew list --pinned',[b,'list','--pinned'],n=5,env=dict(os.environ));bench('readlink pinned folder',['/bin/ls',os.path.join(os.path.dirname(os.path.dirname(b)),'var/homebrew/pinned')],n=5)
    r=shutil.which('claude',path=base['PATH'])
    if r:bench('codesign --verify real claude',['/usr/bin/codesign','--verify',os.path.realpath(r)],n=5);print('claude MB',os.path.getsize(os.path.realpath(r))>>20)
