#!/usr/bin/env python3
"""Recover two exact PCM sources from the historical carrier; never writes SWF.

The canonical WAV sources are ordinary editable PCM. Historical extraction is a
provenance/recovery command, not a dependency of normal source compilation.
"""
from pathlib import Path
import argparse, hashlib, io, json, struct, subprocess, sys, wave
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/swf-audit"))
from swfscan import avm1_unpacked, Bits
from hurtbox_swf import _tags
REF = "97abd7f3f5e96d49eb0485c3469dc61ae9096ddb"
CARRIER = "sounds/cfx/charge.swf"
SOUNDS = {1001: ("Sam4_Cannon_Charge_Full.wav", "Sam4CannonChargeFull"),
          1002: ("Sam4_Cannon_Roll_Loop.wav", "Sam4CannonRollLoop")}
def extract(raw):
    data = avm1_unpacked(raw)[3]
    bits = Bits(data); n = bits.u(5)
    for _ in range(4): bits.s(n)
    bits.align()
    result = {}
    for code, pos, end, offset in _tags(data, bits.byte + 4, len(data)):
        if code != 14: continue
        sid, flags, samples = struct.unpack_from("<HBI", data, pos)
        if sid not in SOUNDS: continue
        if sid in result or flags != 0x3e: raise ValueError("Expected unique little-endian mono PCM16/44100")
        pcm = data[pos+7:end]
        if len(pcm) != samples * 2: raise ValueError("PCM sample count mismatch")
        buf = io.BytesIO()
        with wave.open(buf, "wb") as out:
            out.setnchannels(1); out.setsampwidth(2); out.setframerate(44100); out.writeframes(pcm)
        result[sid] = (buf.getvalue(), pcm, samples)
    if set(result) != set(SOUNDS): raise ValueError("Missing recovered sound")
    return result

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--source-only", action="store_true", help="verify checked-in PCM manifest without historical Git objects")
    args = ap.parse_args()
    manifest_path = ROOT / "tools/issue541/audio-provenance.json"
    if args.source_only:
        m = json.loads(manifest_path.read_text())
        for row in m["sounds"]:
            raw = (ROOT / row["path"]).read_bytes()
            assert hashlib.sha256(raw).hexdigest() == row["wavSha256"], row["path"]
            with wave.open(io.BytesIO(raw), "rb") as w:
                assert (w.getnchannels(),w.getsampwidth(),w.getframerate(),w.getnframes()) == (1,2,44100,row["samples"])
                assert hashlib.sha256(w.readframes(w.getnframes())).hexdigest() == row["pcmSha256"]
        print(json.dumps({"status":"PASS","exactPcmSources":len(m["sounds"]),"native":"NOT_RUN"})); return
    raw = subprocess.check_output(["git","show",REF+":"+CARRIER], cwd=ROOT)
    records = []
    for sid, (wav, pcm, samples) in extract(raw).items():
        filename, linkage = SOUNDS[sid]; path = "sounds/export/武器/" + filename
        target = ROOT / path
        if args.check:
            if target.read_bytes() != wav: raise ValueError("source drift: " + path)
        else:
            target.parent.mkdir(parents=True,exist_ok=True); target.write_bytes(wav)
        records.append({"path":path,"linkage":linkage,"characterId":sid,"samples":samples,
                        "channels":1,"sampleBits":16,"rate":44100,"seconds":samples/44100,
                        "wavSha256":hashlib.sha256(wav).hexdigest(),"pcmSha256":hashlib.sha256(pcm).hexdigest()})
    result={"schema":"cfn541-audio-source.v1","sourceCommit":REF,"sourceCarrier":CARRIER,
            "sourceCarrierSha256":hashlib.sha256(raw).hexdigest(),"method":"DefineSound PCM format3 exact sample extraction; RIFF writer only",
            "owner":"flashswf/arts/new/Antigravity专用素材","sourceAssembly":"tools/issue541/assemble-audio.py",
            "xflSoundData":"raw PCM layout independently observed in FFDec 21.1.1 CS6 XFL export",
            "nativeStatus":"NOT_RUN","sounds":records}
    if args.check:
        assert json.loads(manifest_path.read_text()) == result, "manifest drift"
    else: manifest_path.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n")
    print(json.dumps({"status":"PASS","recovered":len(records),"native":"NOT_RUN"}))
if __name__ == "__main__": main()
