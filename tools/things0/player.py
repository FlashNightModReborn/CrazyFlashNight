"""Exercise the compiled consumer in the project's FP20 projector on a loopback-only origin."""
from __future__ import annotations
import argparse
import http.server
import json
import os
from pathlib import Path
import secrets
import subprocess
import threading
import time
from urllib.parse import urlsplit, unquote, parse_qs, urlencode

from .host import imports
from .layout import ROOT, BASE, PARENT, MODULES
from .xfl import sha


def inputs(stage, movie, parent):
    """Serve only SWFs reachable by the selected test host, never its containing directory."""
    files = {"Things0Check.swf":movie}
    todo = list(files)
    while todo:
        name = todo.pop()
        for uri,_ in imports(files[name].read_bytes()):
            src = (stage/uri).resolve()
            if not (uri.startswith("flashswf/") and src.is_relative_to(stage) and src.suffix.lower()=='.swf'):
                raise ValueError('Bad test URI '+uri)
            if uri not in files:
                files[uri] = parent if parent and uri == PARENT+'.swf' else src
                todo.append(uri)
    return files


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 256
    daemon_threads = True


class Fixture(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def reply(self,data,kind="application/x-www-form-urlencoded"):
        self.send_response(200)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        service=self.server
        uri=unquote(urlsplit(self.path).path).lstrip('/').replace('\\','/')
        if uri=='t0args.txt':
            self.reply(urlencode({'run':service.nonce,'mode':service.mode,'cases':service.cases}).encode())
            return
        if uri not in service.inputs:
            service.missing.append(uri)
            self.send_error(404)
            return
        data=service.inputs[uri].read_bytes()
        service.sent[uri]=sha(data)
        self.reply(data,'text/xml; charset=utf-8' if uri.endswith('.xml') else 'application/x-shockwave-flash')

    def do_POST(self):
        length=int(self.headers.get('Content-Length','0'))
        if self.path!='/result' or length < 1 or length > 65536:
            self.send_error(400)
            return
        msg={k:v[0] for k,v in parse_qs(self.rfile.read(length).decode('utf-8'),keep_blank_values=True).items()}
        if msg.get('run')!=self.server.nonce:
            self.send_error(400)
            return
        self.server.results.append(msg)
        self.reply(b'ack=1')
        self.server.finished.set()


def run(stage, movie, output, mode, parent=None, cases='', old_actions=None):
    if old_actions and mode!='rock':
        raise ValueError('Only the legacy RockQueen control substitutes a local action SWF')
    if mode=='negative' and not parent:
        raise ValueError("The negative control must specify the original aggregator.")
    if mode!='negative' and parent:
        raise ValueError('Only the negative control substitutes the parent.')
    if mode=='rock':
        start='scripts/RockQueenNativeHost.swf'
        extra=('scripts/asLoader.swf','scripts/asLoaderShared.swf',
               'data/items/武器_刀_直剑.xml','data/items/武器_刀_镰刀.xml','data/items/武器_长枪_特殊.xml')
        files={start:movie,**{n:ROOT/n for n in extra}}
        # The resident's relative config lookups are scoped to the loaded SWF.
        # The fixture has no Launcher connection. Supply no real connection details.
        ports=ROOT/'scripts/test-runners/rock-queen/standalone-ports.json'
        files['scripts/asLoaderShared.swf/launcher_ports.json']=ports
        files['scripts/asLoaderShared.swf/data/items/bullets_cases.xml']=ROOT/'data/items/bullets_cases.xml'
        for uri,_ in imports(movie.read_bytes()):
            path=(ROOT/'scripts'/uri).resolve()
            if not path.is_relative_to(ROOT/'flashswf') or path.suffix!='.swf':
                raise ValueError('Unexpected action test import '+uri)
            files[path.relative_to(ROOT).as_posix()]=path
        if old_actions:
            files[MODULES['codex']['path']+'.swf']=old_actions
            # Imports in the original monolith resolve against the scripts/ host.
            for uri,_ in imports(old_actions.read_bytes()):
                if uri!='flashswf/arts/新版人物文字信息.swf':
                    raise ValueError('Unexpected baseline dependency '+uri)
                files['scripts/'+uri]=ROOT/uri
    else:
        start='Things0Check.swf'
        files=inputs(stage, movie, parent)
    fixed={name:sha(path.read_bytes()) for name,path in files.items()}
    player=ROOT/'Adobe Flash Player 20.exe'
    with Server(('127.0.0.1',0),Fixture) as service:
        service.nonce=secrets.token_hex(16)
        service.inputs=files
        service.mode=mode
        service.cases=cases
        service.sent={}
        service.missing=[]
        service.results=[]
        service.finished=threading.Event()
        worker=threading.Thread(target=service.serve_forever,daemon=True)
        worker.start()
        url=f'http://127.0.0.1:{service.server_port}/{start}'
        if mode=='rock':
            url+='?__rockRun='+service.nonce
        si=subprocess.STARTUPINFO()
        si.dwFlags|=subprocess.STARTF_USESHOWWINDOW
        # Projector timeline tests require an unminimized movie. Do not steal input focus.
        si.wShowWindow=4
        timeout=1200 if mode=='rock' else 180 if cases else 75
        start=time.monotonic()
        proc=subprocess.Popen([str(player),url],cwd=ROOT,startupinfo=si)
        try:
            while time.monotonic()-start<timeout and proc.poll() is None:
                if service.finished.wait(.25):
                    try:
                        proc.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        pass
                    break
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=6)
            service.shutdown()
            worker.join()
        data=dict(mode=mode,pid=proc.pid,nonce=service.nonce,seconds=round(time.monotonic()-start,3),
                  player=sha(player.read_bytes()),sent=service.sent,missing=service.missing,results=service.results)
    output.parent.mkdir(exist_ok=True,parents=True)
    output.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(mode, 'FP20 received',len(data['sent']),'of',len(files), 'missing',data['missing'][:12],
          'result',str(data['results'])[:480],'seconds',data['seconds'],flush=True)
    if len(data['results'])!=1:
        raise ValueError("No unique FP20 result. Inspect "+str(output))
    msg=data['results'][0]
    thresholds = {'negative':13, 'base':78, 'full':78, 'pilot':71, 'rock':2027}
    minimum = thresholds.get(mode, len(cases.split(';')) if cases else 71)
    if (not msg.get('version','').startswith('WIN 20,') or msg.get('terminal')!='complete' or
            msg.get('mode')!=mode or msg.get('failed')!='0' or int(msg['passed']) < minimum):
        raise ValueError('Native FP20 assertions failed')
    if mode=='rock' and (msg.get('cases')!='31' or msg.get('details')):
        raise ValueError('Expected all 31 native RockQueen scenarios')
    if data['sent'] != fixed or data['missing']:
        raise ValueError('Projector did not consume the exact SWF set: '+str(sorted(fixed.keys()-data['sent'].keys())))
    for key,path in files.items():
        if fixed[key]!=sha(path.read_bytes()):
            raise ValueError("Input changed during test: "+key)
    return msg


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage',type=Path,required=True)
    parser.add_argument('--movie',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--mode',choices=('base','pilot','full','negative','rock'),required=True)
    parser.add_argument('--old-parent',type=Path)
    parser.add_argument('--old-actions',type=Path,help='Test the identical RockQueen fixture against a pre-split things0 SWF')
    args=parser.parse_args()
    run(args.stage.resolve(),args.movie.resolve(),args.output,args.mode,args.old_parent,old_actions=args.old_actions)
