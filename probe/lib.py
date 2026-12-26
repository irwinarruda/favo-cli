import sys,os,time,subprocess,statistics,pty,select,struct,fcntl,termios,signal,re,tempfile,shutil
MAC=sys.platform=='darwin'
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAKES=os.path.join(ROOT,'probe','fakes')
f=lambda x:f"{min(x):.0f}/{statistics.median(x):.0f}/{max(x):.0f}"
def once(c,env=None,stdin=None,out=None):
    s=time.perf_counter();p=subprocess.Popen(c,env=env,stdin=stdin if stdin is not None else subprocess.DEVNULL,stdout=out or subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    if stdin==subprocess.PIPE:p.stdin.close()
    _,st,ru=os.wait4(p.pid,0);p.returncode=0
    return (time.perf_counter()-s)*1e3,(ru.ru_utime+ru.ru_stime)*1e3,ru.ru_maxrss/(1048576 if MAC else 1024),os.waitstatus_to_exitcode(st)
def bench(label,c,n=11,**k):
    try:
        once(c,**k);r=[once(c,**k) for _ in range(n)]
    except Exception as e: print(f"{label:<44} FAILED {type(e).__name__}",flush=True);return
    w,u,m,x=zip(*r);print(f"{label:<44} n={n} wall={f(w)} cpu={f(u)} rss={f(m)} exit={x[-1]}",flush=True)
def env(home,**k):
    e={'PATH':f'{FAKES}:/usr/bin:/bin:/usr/sbin:/sbin','HOME':home,'TERM':'xterm-256color','COLORTERM':'truecolor','FAVO_PRICES_URL':'http://127.0.0.1:9/x'};e.update(k);return e
def home(n):
    h=tempfile.mkdtemp(prefix='h');mk=lambda p:os.makedirs(f'{h}/{p}',exist_ok=True)
    for p in('.claude','.codex','.gemini/antigravity-cli','.local/share/opencode','.config/opencode'):mk(p)
    for i in range(1,n):
        for p in('claude','codex','antigravity/.gemini/antigravity-cli','opencode'):mk(f'.favo/accounts/acct{i}/{p}')
    return h
def tui(b,e,window=6,quiet=1.2,keys=()):
    s=time.perf_counter();pid,fd=pty.fork()
    if pid==0:os.execve(b,[b],e)
    fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',50,160,0,0))
    buf=b'';first=name=last=None
    while time.perf_counter()-s<window:
        r,_,_=select.select([fd],[],[],0.05);t=time.perf_counter()-s
        if r:
            try:d=os.read(fd,65536)
            except OSError:break
            if not d:break
            buf+=d;first=first or t;last=t
            if b'\x1b[c' in d or b'\x1b[6n' in d:
                try:os.write(fd,b'\x1b[?62;c')
                except OSError:pass
            if name is None and b'personal' in re.sub(rb'\x1b\[[0-9;?]*[a-zA-Z]',b'',buf):name=t
        elif name and last and t-last>quiet:break
    os.kill(pid,signal.SIGKILL);_,_,ru=os.wait4(pid,0);os.close(fd)
    return (first or 99)*1e3,(name or 99)*1e3,(last or 99)*1e3,(ru.ru_utime+ru.ru_stime)*1e3,ru.ru_maxrss/(1048576 if MAC else 1024)
def btui(label,b,e,n=7,**k):
    r=[tui(b,e,**k) for _ in range(n)];a,c,d,u,m=zip(*r)
    print(f"{label:<44} n={n} first_byte={f(a)} account={f(c)} settled={f(d)} cpu={f(u)} rss={f(m)}",flush=True)
