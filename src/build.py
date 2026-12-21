# Builds the offline (Home Screen) copy from ../index.html into ./dist
import os,re,hashlib,shutil
here=os.path.dirname(os.path.abspath(__file__));src=os.path.join(here,'app.html');out=os.path.join(here,'..')
os.makedirs(out,exist_ok=True)
s=open(src).read()
s=s.replace('<title>StageSheet</title>','''<title>StageSheet</title>
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="icon" href="icon-192.png">
<meta name="apple-mobile-web-app-title" content="StageSheet">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">''',1)
s=s.replace('</body>','''<script>if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');try{navigator.storage?.persist?.()}catch(e){}</script>
</body>''',1)
open(os.path.join(out,'index.html'),'w').write(s)
JS=['net.js','sources.js','parser.js','normalize.js','metadata.js','discovery.js','retrieval.js','userimport.js','analysis.js','transcribe.js']
ver=hashlib.sha1((s+''.join(open(os.path.join(here,f)).read() for f in JS)).encode()).hexdigest()[:10]
open(os.path.join(out,'sw.js'),'w').write(open(os.path.join(here,'sw.template.js')).read().replace('__VER__',ver).replace('__JS__',','.join("'./"+f+"'" for f in JS)))
for f in ['manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png']+JS:shutil.copy(os.path.join(here,f),out)
print('built',ver)
