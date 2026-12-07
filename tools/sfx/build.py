import subprocess, numpy as np, os, json
from scipy.io import wavfile
from scipy.signal import butter, sosfilt
from scipy.ndimage import minimum_filter1d, uniform_filter1d
FF=os.environ.get('FFMPEG','ffmpeg')   # npm i ffmpeg-static -> FFMPEG=node_modules/ffmpeg-static/ffmpeg
SRC=os.environ.get('SFX_SRC','sfx-src'); OUT=os.environ.get('SFX_OUT','public/audio/sfx'); os.makedirs(OUT,exist_ok=True)
TARGET_RMS=-21.0   # dBFS, среднее по "звучащим" кадрам
PEAK=-1.5          # dBFS

# id: (исходник, начало, длительность|None, fade_in, fade_out, sr, quality, highpass, trim_silence)
S={
 # бой
 'attack':   ('attack',0,None,0.01,0.25,44100,3,60,True),
 'mah':      ('mah',0,None,0.003,0.12,44100,3,60,True),
 'mah2':     ('mah2',0,None,0.003,0.04,44100,3,60,True),
 'mah_bog':  ('mah_bog',0,None,0.003,0.15,44100,3,50,True),
 'kope':     ('kope',0,None,0.003,0.1,44100,3,60,True),
 'strela':   ('strela',0,None,0.003,0.12,44100,3,60,True),
 'swords':   ('swords',0,None,0.003,0.12,44100,3,60,True),
 # стройка
 'stroika_a':('stroika',13.70,6.05,0.02,0.02,32000,5,60,False),
 'stroika_b':('stroika',20.20,4.90,0.02,0.02,32000,5,60,False),
 'stroika_sel':('stroika',13.70,1.8,0.01,0.25,32000,5,60,False),
 'knock':    ('stroika',20.20,0.79,0.005,0.05,32000,5,60,False),
 'tap':      ('stroika',20.20,0.11,0.002,0.05,32000,5,300,True),
 # время суток
 'rooster':  ('petuh_-petuh',2.10,3.4,0.04,1.0,32000,4,110,False),
 'wolf':     ('wolf-howl-sound',0.0,None,0.02,1.2,32000,4,70,True),
 # здания
 'izba':     ('izba',0,None,0.005,0.12,32000,4,60,True),
 'craft':    ('plotnik',25.0,4.5,0.02,1.4,32000,5,60,False),
 'tower':    ('plotnik',61.0,4.5,0.02,1.4,32000,5,60,False),
 'farm':     ('ferma',1.0,4.6,0.03,1.5,32000,5,60,False),
 'lodge':    ('ohotnik',0.0,5.0,0.03,1.6,32000,5,60,False),
 'sawmill':  ('pila',1.0,3.6,0.03,1.2,32000,5,60,False),
 'pier':     ('ribalka',0.0,2.6,0.03,0.9,32000,5,60,True),
 'kirka':    ('kirka',0,None,0.003,0.15,32000,4,60,True),
 'mine':     ('metal',0.0,4.5,0.02,1.4,32000,5,60,False),
 'armory':   ('metal',7.5,4.5,0.02,1.4,32000,5,60,False),
 'apiary':   ('paseka',3.0,5.0,0.4,1.8,32000,6,60,False),
 'market':   ('rinok',2.0,5.0,0.03,1.6,32000,5,60,False),
 'barracks': ('soldat',4.0,5.0,0.03,1.6,32000,5,60,False),
 'stable':   ('soldat',20.0,4.5,0.03,1.6,32000,5,60,False),
 'idol':     ('kapishe',0.0,6.0,0.03,2.2,32000,5,40,False),
 'shrine':   ('festival',0.0,6.0,0.03,2.2,32000,5,40,False),
 'volkhv':   ('shaman',0.4,6.5,0.2,2.2,32000,5,40,False),
}
def load(name,sr,start,dur):
    cmd=[FF,'-v','error','-ss',str(start)]
    if dur: cmd+=['-t',str(dur)]
    cmd+=['-i',f'{SRC}/{name}.mp3','-ac','1','-ar',str(sr),'-f','f32le','-']
    return np.frombuffer(subprocess.run(cmd,capture_output=True).stdout,dtype=np.float32).copy()
def loudest(name,a,b,sr=32000):
    x=load(name,sr,a,b-a); w=int(0.01*sr); m=len(x)//w
    e=np.sqrt((x[:m*w].reshape(m,w)**2).mean(1)); i=int(np.argmax(e)); return a+i*0.01
T0=loudest('stroika',13.7,19.75); print('loudest hit at',T0)
S['tap']=('stroika',T0-0.004,0.1,0.001,0.045,32000,5,300,False)
S['knock']=('stroika',T0-0.05,0.79,0.005,0.05,32000,5,60,False)
rep={}
for k,(name,st,du,fi,fo,sr,q,hp,trim) in S.items():
    x=load(name,sr,st,du)
    if hp>0: x=sosfilt(butter(2,hp,'hp',fs=sr,output='sos'),x).astype(np.float32)
    if trim:
        a=np.abs(x); thr=a.max()*10**(-42/20)
        idx=np.where(a>thr)[0]; i0=max(0,idx[0]-int(0.004*sr)); i1=idx[-1]+int(0.02*sr)
        x=x[i0:min(len(x),i1)]
    n=len(x); nfi=min(n//2,int(fi*sr)); nfo=min(n//2,int(fo*sr))
    if nfi: x[:nfi]*=np.linspace(0,1,nfi)**1.5
    if nfo: x[n-nfo:]*=np.cos(np.linspace(0,np.pi/2,nfo))**2   # плавное затухание
    # активный RMS
    fr=int(0.02*sr); m=n//fr
    p=(x[:m*fr].reshape(m,fr)**2).mean(1)+1e-12
    act=p>p.max()*10**(-3.5)
    rms=10*np.log10(p[act].mean())
    g_rms=10**((TARGET_RMS-rms)/20); g_pk=10**(PEAK/20)/max(1e-6,np.abs(x).max())
    g=min(g_rms,10**(14/20)); x=x*g
    # лимитер с упреждением: плавно прижимает пики к потолку (без искажений)
    ceil=10**(PEAK/20); gl=np.minimum(1,ceil/(np.abs(x)+1e-9))
    la=max(3,int(0.004*sr)); gl=minimum_filter1d(gl,2*la+1); gl=uniform_filter1d(gl,2*la+1); x=x*gl
    g=g*float(gl.min())
    wavfile.write(f'/tmp/{k}.wav',sr,(np.clip(x,-1,1)*32767).astype(np.int16))
    subprocess.run([FF,'-y','-v','error','-i',f'/tmp/{k}.wav','-ac','1','-ar',str(sr),'-c:a','libmp3lame','-q:a',str(q),f'{OUT}/{k}.mp3'],check=True)
    sz=os.path.getsize(f'{OUT}/{k}.mp3')
    rep[k]=dict(dur=round(n/sr,3),gain_db=round(float(20*np.log10(g)),1),bytes=sz,limited=('lim%.1f'%(-20*np.log10(float(gl.min())))))
    print(f'{k:12s} {n/sr:6.2f}s  gain {20*np.log10(g):+5.1f} dB  {sz/1024:6.1f} KB  {rep[k]["limited"]}')
print('TOTAL KB',sum(v['bytes'] for v in rep.values())/1024)
json.dump(rep,open('/tmp/work/report.json','w'),indent=1)
