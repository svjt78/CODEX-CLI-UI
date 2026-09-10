"""Known, narrowly scoped export command for the opt-in browser test."""
from pathlib import Path
import os
import subprocess

root = Path(__file__).resolve().parent
scratch = root / "export-temp"
scratch.mkdir(exist_ok=True)
environment = os.environ.copy()
environment["TMPDIR"] = str(scratch)
subprocess.run([
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    "-env:UserInstallation=" + (scratch / "lo-profile").as_uri(),
    "--headless", "--convert-to", "pdf:writer_pdf_Export",
    "--outdir", str(root / "output"), str(root / "output/final.docx"),
], env=environment, check=True, timeout=90)
assert (root / "output/final.pdf").is_file()
