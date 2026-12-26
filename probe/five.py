import sys,os,time,subprocess
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from lib import *
favo=os.path.join(ROOT,'dist','favo')
def cpu(pid):
    p=subprocess.run(['ps','-o','time=','-p',str(pid)],capture_output=True,text=True).stdout.strip().replace('-',':').split(':');return sum(float(x)*m for x,m in zip(reversed(p),(1,60,3600)))
def drain(fd,s):
    n=0;end=time.perf_counter()+s
    while time.perf_counter()<end:
        r,_,_=select.select([fd],[],[],.2)
        if r:n+=len(os.read(fd,65536))
    return n
pid,fd=pty.fork()
if pid==0:os.execve(favo,[favo],env(home(3)))
fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',50,160,0,0))
drain(fd,5)
for i in range(6):
    a=cpu(pid);n=drain(fd,15);print(f'idle window {i+1}: {cpu(pid)-a:.2f} s cpu in 15 s, {n} bytes',flush=True)
if MAC:
    q=subprocess.Popen(['top','-l','2','-s','10','-pid',str(pid),'-stats','pid,cpu,idlew,csw,threads'],stdout=subprocess.PIPE,text=True);drain(fd,12);print('\n'.join(l for l in q.communicate()[0].splitlines() if l.strip().startswith((str(pid),'PID'))))
    q=subprocess.Popen(['sample',str(pid),'5','-mayDie'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True);drain(fd,9);o=q.communicate()[0];k=o.find('Sort by top of stack');print(o[k:k+1500])
os.kill(pid,9);os.wait4(pid,0)

print('== favo left waiting behind a provider session (fake provider that only sleeps)')
d=tempfile.mkdtemp();open(f'{d}/claude','w').write('#!/bin/sh\ncase "$1" in auth) echo \'{"loggedIn":true,"email":"bee@hive.dev"}\';; --version) echo "2.1.316 (Claude Code)";; -p) ;; *) exec sleep 300;; esac\n');os.chmod(f'{d}/claude',0o755)
def behind(label,args,keys):
    e=env(home(2),PATH=f'{d}:/usr/bin:/bin:/usr/sbin:/sbin');pid,fd=pty.fork()
    if pid==0:os.chdir('/tmp');os.execve(favo,[favo,*args],e)
    fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',50,160,0,0));drain(fd,4)
    if keys:os.write(fd,keys);drain(fd,4)
    kids=subprocess.run(['pgrep','-lP',str(pid)],capture_output=True,text=True).stdout.split()
    a=cpu(pid);drain(fd,10);u=cpu(pid)-a;rss=int(subprocess.run(['ps','-o','rss=','-p',str(pid)],capture_output=True,text=True).stdout or 0)/1024
    foot=''
    if MAC:
        o=subprocess.run(['vmmap','--summary',str(pid)],capture_output=True,text=True).stdout;foot=' '.join(l.strip() for l in o.splitlines() if 'Physical footprint:' in l)
    else:foot=''.join(l for l in open(f'/proc/{pid}/smaps_rollup') if l.startswith(('Pss:','Private_Dirty'))).replace('\n',' ')
    print(f'{label}: child={kids[1:2]} rss={rss:.0f} MB {foot} cpu {u:.2f} s in 10 s',flush=True)
    subprocess.run(['pkill','-P',str(pid)]);os.kill(pid,9);os.wait4(pid,0);os.close(fd)
for i in range(3):behind('favo claude',['claude'],b'');behind('comb, Enter on the first seat',[],b'\r')
