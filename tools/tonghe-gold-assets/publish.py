"""Publish the original glyph subsets under the shared CS6 host lease."""
import os
import subprocess
from pathlib import Path


if __name__ == "__main__":
    wrapper = Path(__file__).with_suffix(".ps1")
    environment = {k: v for k, v in os.environ.items() if k.casefold() != "psmodulepath"}
    raise SystemExit(subprocess.call(["powershell.exe", "-NoProfile", "-NonInteractive",
                                      "-InputFormat", "None", "-ExecutionPolicy", "Bypass", "-File", str(wrapper)],
                                     env=environment))
